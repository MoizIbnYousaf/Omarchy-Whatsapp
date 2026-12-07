import { widthOf } from "tui"
import { expect, test } from "../expect.ts"
import { clip, fit, initials, bytes, clipWords } from "../../src/core/text.ts"
import { contrast, deriveTokens, fallback, parseTheme } from "../../src/core/theme.ts"
import { fuzzy, parseQuery, rank } from "../../src/core/fuzzy.ts"
import { BOLD, CODE, DIM, formatLines, ITALIC, LINK, runsText, runsWidth, STRIKE, wrapRuns } from "../../src/core/format.ts"
import { allowed, isWrite } from "../../src/core/classify.ts"
import { createScheduler } from "../../src/core/scheduler.ts"
import { settle } from "../../src/core/bridge.ts"
import { readChats, readMembers, readMessage, readMessages, readPeople, readLinkToken, readVoiceDraft } from "../../src/core/validate.ts"
import { safe } from "../../src/core/safe.ts"
import { DemoBackend } from "../../src/core/demo.ts"
import { sendPlan } from "../../src/core/send-plan.ts"
import { emptyDraft, type Chat } from "../../src/core/model.ts"

test("labels truncate by display cells without breaking emoji or wide names", () => {
  for (const text of ["A long conversation name", "👩‍💻🙂 Project update", "中文测试 and a group"]) {
    const label = clip(text, 12)
    expect(widthOf(label)).toBeLessThanOrEqual(12)
    expect(label).not.toContain("�")
  }
  expect(clip("a\nnew\tline", 20)).toBe("a new line")
  expect(clip("Hello", 0)).toBe("")
  expect(widthOf(fit("中文", 7))).toBe(7)
  expect(initials("Sam Rivera")).toBe("SR")
  expect(initials("Omarchy Lab")).toBe("OL")
  expect(widthOf(initials("中文测试"))).toBeLessThanOrEqual(2)
  expect(bytes(2_400_000)).toBe("2.3 MB")
})

test("surfaces inherit the semantic Omarchy palette in dark and light themes", () => {
  const t = parseTheme('background = "#ffffff"\ndark_background = "#eeeeee"\nlighter_background = "#fafafa"\nforeground = "#111111"\nmuted = "#555555"\naccent = "#0055aa"\nselection = "#cceeff"')
  expect(t.bg).toBe("#ffffff")
  expect(t.surface).toBe("#fafafa")
  expect(t.mutedBg).toBe("#eeeeee")
  expect(t.accent).toBe("#0055aa")
  expect(t.panel).toBe("#cceeff")
  const light = deriveTokens(t)
  expect(light.light).toBe(true)
  expect(contrast(light.bubbleOutText, light.bubbleOut)).toBeGreaterThanOrEqual(4.5)
  const dark = deriveTokens(fallback)
  expect(dark.light).toBe(false)
  expect(dark.senders.length).toBeGreaterThan(0)
  for (const sender of dark.senders) expect(contrast(sender, dark.surface)).toBeGreaterThanOrEqual(3)
})

test("fuzzy ranks word starts and prefixes, with smart case and query tokens", () => {
  const ranked = rank(["Omarchy Lab", "Lab bench", "Design team"], "lab", (x) => x)
  expect(ranked.map((r) => r.item)).toEqual(["Lab bench", "Omarchy Lab"])
  expect(fuzzy("OL", "omarchy lab")).toBe(null)
  expect(fuzzy("ol", "Omarchy Lab")?.positions).toEqual([0, 8])
  expect(parseQuery("@work #groups ! 'exact rest")).toEqual({ text: "exact rest", account: "work", view: "groups", unread: true, exact: true })
  const items = Array.from({ length: 2000 }, (_, i) => `Synthetic conversation ${i} with a long name`)
  const start = performance.now()
  for (let round = 0; round < 10; round++) rank(items, "syn 19", (x) => x)
  expect((performance.now() - start) / 10).toBeLessThan(15)
})

test("WhatsApp formatting comes from the shared FormatModel, links are marked", () => {
  const lines = formatLines("*bold* _it_ ~st~ `code` https://example.invalid/x\n> quoted")
  const flat = lines[0]!
  expect(flat.find((r) => r.text === "bold")!.flags & BOLD).toBe(BOLD)
  expect(flat.find((r) => r.text === "it")!.flags & ITALIC).toBe(ITALIC)
  expect(flat.find((r) => r.text === "st")!.flags & STRIKE).toBe(STRIKE)
  expect(flat.find((r) => r.text === "code")!.flags & CODE).toBe(CODE)
  expect(flat.find((r) => r.link)!.flags & LINK).toBe(LINK)
  expect(lines[1]!.every((r) => (r.flags & DIM) === DIM)).toBe(true)
  expect(runsText(formatLines("a < b & c")[0]!)).toBe("a < b & c")
})

test("wrapping keeps rows within width, splitting only words longer than a row", () => {
  const long = formatLines("👩‍💻 Long messages wrap at spaces and an unbroken URL https://example.invalid/aaaaaaaaaaaaaaaaaaaaaaaaaaaa wraps inside")
  for (const width of [8, 13, 30]) {
    const rows = wrapRuns(long, width)
    for (const row of rows) expect(runsWidth(row)).toBeLessThanOrEqual(width)
    expect(rows.map((row) => runsText(row)).join("").replace(/\s/g, "")).toBe(runsText(long[0]!).replace(/\s/g, ""))
  }
  expect(wrapRuns(formatLines("中文中文"), 3).map(runsText)).toEqual(["中", "文", "中", "文"])
})

test("command classification refuses unknown commands and knows reads from writes", () => {
  expect(allowed("send")).toBe(true)
  expect(allowed("raw-shell")).toBe(false)
  expect(isWrite("send")).toBe(true)
  expect(isWrite("messages")).toBe(false)
  expect(isWrite("settings", {})).toBe(false)
  expect(isWrite("settings", { settings: { a: 1 } })).toBe(true)
  expect(isWrite("group-action", { action: "invite-get" })).toBe(false)
  expect(isWrite("group-action", { action: "leave" })).toBe(true)
})

test("the read scheduler runs two at a time, foreground first, and frees a slot on abort", async () => {
  const scheduler = createScheduler(2)
  const started: string[] = []
  const gates = new Map<string, () => void>()
  const work = (name: string) => () => new Promise<{ ok: boolean }>((resolve) => { started.push(name); gates.set(name, () => resolve({ ok: true })) })
  const a = scheduler.run("prefetch", work("a"))
  const b = scheduler.run("search", work("b"))
  const abort = new AbortController()
  const c = scheduler.run("search", work("c"), abort.signal)
  const e = scheduler.run("search", work("e"))
  const d = scheduler.run("foreground", work("d"))
  expect(scheduler.running).toBe(2)
  expect(scheduler.waiting).toBe(3)
  abort.abort()
  await expect(c).rejects.toThrow("cancelled")
  gates.get("a")!()
  await a
  await new Promise((r) => setTimeout(r, 0))
  expect(started).toEqual(["a", "b", "d"])
  gates.get("b")!()
  await b
  await new Promise((r) => setTimeout(r, 0))
  gates.get("d")!()
  gates.get("e")!()
  await Promise.all([d, e])
  expect(started).toEqual(["a", "b", "d", "e"])
  expect(scheduler.peak).toBe(2)
})

test("settled helper replies: writes are uncertain, reads plain errors", () => {
  expect(settle("send", true, "nope", 0)[0]?.uncertain).toBe(true)
  expect(settle("messages", false, "nope", 0)[0]?.uncertain).toBe(false)
  expect(settle("send", true, { ok: false, error: "Refused" }, 1)[0]?.message).toContain("Refused")
  expect(settle("send", true, { ok: true }, 1)[0]?.message).toContain("exited before success")
  expect(settle("status", false, { ok: true, authenticated: true }, 0)[0]).toBe(null)
})

test("validators are total: hostile shapes become safe values", () => {
  const { chats } = readChats({ ok: true, chats: [{ jid: "a@x", account: "w", name: "\u001b[31mEvil‮", unread: "9", preview: 5 }, null, 7] })
  expect(chats).toHaveLength(1)
  // The whole escape sequence goes, not just ESC: no "[31m" left in a name.
  expect(chats[0]!.name).toBe("Evil")
  expect(chats[0]!.unread).toBe(0)
  const { messages } = readMessages({ ok: true, messages: [{ id: "m", text: "x", timestamp: 1, waveform: [2, -1, "a"] }] })
  expect(messages[0]!.waveform).toEqual([1, 0])
  expect(readLinkToken({ ok: true, token: "short" })).toBe("")
  expect(readVoiceDraft({ ok: true, path: "relative.ogg" })).toBe("")
  expect(safe("a\u0007b⁦c")).toBe("abc")
})

test("send plans go to the exact chat with filtered mentions", () => {
  const chat: Chat = { jid: "studio@g.us", account: "work", name: "S", preview: "", unread: 0 }
  const plan = sendPlan(chat, { ...emptyDraft(), text: "hi @Sam", mentions: [{ jid: "sam@x", name: "Sam" }, { jid: "riya@x", name: "Riya" }] }, "hi @Sam")
  expect(plan.command).toBe("send")
  expect(plan.payload).toMatchObject({ account: "work", jid: "studio@g.us", text: "hi @Sam", mentions: ["sam@x"] })
  expect(sendPlan({ ...chat, new_contact: true }, { ...emptyDraft(), text: "hello" }, "hello").payload).toEqual({ account: "work", target: { jid: "studio@g.us" }, text: "hello" })
})

test("the rich demo covers every card, and the large chat pages lazily", async () => {
  const now = 1_800_000_000
  const demo = new DemoBackend({ rich: true, large: true, now: () => now })
  const { chats } = readChats(await demo.call("chats"))
  expect(chats.length).toBeGreaterThanOrEqual(8)
  const lab = readMessages(await demo.call("messages", { account: "work", jid: "studio@g.us" })).messages
  for (const probe of [(m: (typeof lab)[0]) => !!m.poll, (m: (typeof lab)[0]) => !!m.album_id, (m: (typeof lab)[0]) => m.revoked === true, (m: (typeof lab)[0]) => !!m.waveform, (m: (typeof lab)[0]) => m.latitude !== undefined, (m: (typeof lab)[0]) => !!m.contacts?.length]) expect(lab.some(probe)).toBe(true)
  const page = readMessages(await demo.call("messages", { account: "work", jid: "bench@example.invalid" }))
  expect(page.messages).toHaveLength(160)
  expect(page.hasMore).toBe(true)
  // The paging contract is the helper's: before is the oldest loaded message's { ts, id }.
  const first = page.messages[0]!
  const older = readMessages(await demo.call("messages", { account: "work", jid: "bench@example.invalid", before: { ts: first.timestamp, id: first.id } }))
  expect(older.messages).toHaveLength(160)
  expect(older.messages.at(-1)!.timestamp).toBeLessThan(first.timestamp)
  expect(older.messages.some((message) => message.id === first.id)).toBe(false)
  // A bare number is the old shape: refused, never guessed at.
  expect((await demo.call("messages", { account: "work", jid: "bench@example.invalid", before: first.timestamp })).ok).toBe(false)
})

test("write targets are taken exactly or dropped, never cleaned into another id", () => {
  // "m5\x01" would clean to "m5": a react, forward or delete would then hit a different message.
  // Newest first, as the helper answers; readMessages turns the page oldest first.
  const { messages } = readMessages({ ok: true, messages: [
    { id: 42, text: "numeric", timestamp: 6, quoted_id: "q\u0007", sender_jid: "sam@x\u202e" },
    { id: "x".repeat(129), text: "", timestamp: 5 }, { id: "m 7", text: "", timestamp: 4 }, { id: "m\u200e6", text: "", timestamp: 3 },
    { id: "m5", text: "real", timestamp: 2 }, { id: "m5\u0001", text: "crafted", timestamp: 1 },
  ] })
  expect(messages.map((message) => message.id)).toEqual(["m5", "42"])
  expect(messages[1]!.quoted_id).toBeUndefined()
  expect(messages[1]!.sender_jid).toBeUndefined()
  const { chats } = readChats({ ok: true, chats: [{ jid: "a@x\u0001", name: "A" }, { jid: "a@x", name: "B", last_message_id: "z\u0000" }, { jid: "b@x ", name: "C" }] })
  expect(chats.map((chat) => chat.jid)).toEqual(["a@x"])
  expect(chats[0]!.last_message_id).toBeUndefined()
  expect(readPeople({ people: [{ jid: "p@x\u0007", name: "P" }, { jid: "q@x", name: "Q" }] }).map((person) => person.jid)).toEqual(["q@x"])
  expect(readMembers({ members: [{ jid: "m@x\u2066", name: "M" }, { jid: "n@x", name: "N" }] }).map((member) => member.jid)).toEqual(["n@x"])
})

test("a message's file path is judged as sent, never cleaned into another path", () => {
  const base = { id: "m", text: "", timestamp: 1, media_type: "image" }
  expect(readMessage({ ...base, local_path: "/media/a.jpg" })!.local_path).toBe("/media/a.jpg")
  // A control character would be stripped to "/media/a.jpg" by the line cleaner: refused instead.
  expect(readMessage({ ...base, local_path: "/media/a\u0007.jpg" })!.local_path).toBeUndefined()
  expect(readMessage({ ...base, local_path: "/media/\u001b[2Ja.jpg" })!.local_path).toBeUndefined()
  expect(readMessage({ ...base, local_path: "/media/../etc/passwd" })!.local_path).toBeUndefined()
  expect(readMessage({ ...base, local_path: "media/a.jpg" })!.local_path).toBeUndefined()
  expect(readMessage({ ...base, local_path: 7 })!.local_path).toBeUndefined()
  expect(readMessage({ ...base, local_path: "/" + "a".repeat(9000) })!.local_path).toBeUndefined()
})

test("clipWords cuts between words, never inside one, and gives up rather than leave a fragment", () => {
  expect(clipWords("Terminal microphone recording", 40)).toBe("Terminal microphone recording")
  expect(clipWords("Terminal microphone recording", 22)).toBe("Terminal microphone…")
  expect(clipWords("When you are not typing. Arrow keys", 26)).toBe("When you are not typing…")
  expect(clipWords("Terminal · moves focus", 12)).toBe("Terminal…")
  expect(clipWords("Unbreakable", 6)).toBe("")
  expect(clipWords("a b c", 4, "...")).toBe("a...")
  expect(clipWords("one two three", 9, "...")).toBe("one...")
})

test("a helper page newest first becomes oldest first, so the newest message is last and shown", () => {
  // The helper answers `ORDER BY ts DESC`; the desktop reads index 0 as newest, bottom to top.
  const { messages } = readMessages({ ok: true, messages: [
    { id: "new", text: "today", timestamp: 300 }, { id: "mid", text: "", timestamp: 200 }, { id: "old", text: "days ago", timestamp: 100 },
  ] })
  expect(messages.map((message) => message.id)).toEqual(["old", "mid", "new"])
})
