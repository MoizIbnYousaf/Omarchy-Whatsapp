// Find in the conversation, on tui's filter: newest first, accents folded,
// a few milliseconds a frame on a long history, and stepping by one hit at a
// time without searching the messages again. Synthetic messages only.
import type { Message } from "../../src/core/model.ts"
import { fold, scanFind, stepFind } from "../../src/ui/find.ts"
import { describe, expect, test } from "../expect.ts"
import { harness, type Harness } from "../harness.ts"

function messages(count: number, text: (index: number) => string): Message[] {
  const out: Message[] = []
  for (let index = 0; index < count; index++) out.push({ id: `m${index}`, text: text(index), sender: "Sam", timestamp: 1_800_000_000 + index, from_me: false })
  return out
}

async function withMessages(list: Message[]): Promise<Harness> {
  const h = await harness()
  h.client.set({ messages: list, selectedMessage: list.length - 1 })
  await h.flush()
  return h
}

function query(h: Harness, value: string) {
  h.ui.find = { open: true, value, hits: [], at: 0, submitted: false, timer: null }
}

describe("find", () => {
  test("folds accents and compatibility forms, and ignores case without a capital", async () => {
    expect(fold("Café crème")).toBe("Cafe creme")
    expect(fold("ﬁle")).toBe("file")
    const h = await withMessages(messages(4, (index) => ["Café at noon", "no match here", "CAFE closed", "cafe again"][index]!))
    query(h, "cafe")
    scanFind(h.ctx()!, 50)
    // Newest first: the newest hit is the first.
    expect(h.ui.find.hits).toEqual(["m3", "m2", "m0"])
    // A capital matches case exactly.
    query(h, "CAFE")
    scanFind(h.ctx()!, 50)
    expect(h.ui.find.hits).toEqual(["m2"])
  })

  test("typing jumps to the newest hit; n and N step one at a time and wrap", async () => {
    const h = await withMessages(messages(10, (index) => (index % 3 === 0 ? `needle ${index}` : `hay ${index}`)))
    query(h, "needle")
    scanFind(h.ctx()!, 50)
    expect(h.ui.find.hits).toEqual(["m9", "m6", "m3", "m0"])
    expect(h.client.message()?.id).toBe("m9")
    stepFind(h.ctx()!, -1)
    expect(h.client.message()?.id).toBe("m6")
    expect(h.ui.find.at).toBe(1)
    stepFind(h.ctx()!, 1)
    stepFind(h.ctx()!, 1)
    // Past the newest: around to the oldest.
    expect(h.client.message()?.id).toBe("m0")
    expect(h.ui.find.at).toBe(3)
  })

  test("a long history is matched a few milliseconds a frame, and frames are asked for only while it scans", async () => {
    const h = await withMessages(messages(50_000, (index) => (index % 1000 === 7 ? `the needle in message ${index}` : `plain synthetic text number ${index} with some words`)))
    query(h, "needle")
    // No budget at all: one batch, then it stops for the frame.
    const more = scanFind(h.ctx()!, 0)
    expect(more).toBe(true)
    expect(h.ui.find.hits.length).toBeLessThan(50)
    let frames = 0
    while (scanFind(h.ctx()!, 3) && frames < 1000) frames++
    expect(h.ui.find.hits.length).toBe(50)
    expect(h.ui.find.hits[0]).toBe("m49007")
    // Done: the next frame asks for nothing more.
    expect(scanFind(h.ctx()!, 3)).toBe(false)
  })

  test("older history loaded keeps the scan, adding only its own messages", async () => {
    const recent = messages(20, (index) => `recent ${index}${index === 15 ? " needle" : ""}`)
    const h = await withMessages(recent)
    query(h, "needle")
    scanFind(h.ctx()!, 50)
    expect(h.ui.find.hits).toEqual(["m15"])
    const older = messages(5, (index) => `older ${index} needle`).map((message) => ({ ...message, id: `o${message.id}` }))
    h.client.set({ messages: [...older, ...recent] })
    scanFind(h.ctx()!, 50)
    expect(h.ui.find.hits).toEqual(["m15", "om4", "om3", "om2", "om1", "om0"])
  })

  test("the bar's count says no match in the danger tone, and its capsules are taps", async () => {
    const h = await harness({ columns: 80, rows: 24 })
    await h.press("ctrl+f")
    await h.type("zzzz")
    expect(h.screen()).toContain("no match")
    await h.press("backspace", "backspace", "backspace", "backspace")
    await h.type("theme")
    expect(h.screen()).toMatch(/1\/2/)
    const acts = h.ui.touch.hits.slice(0, h.ui.touch.count).map((item) => item.act)
    for (const act of ["find.field", "find.prev", "find.next", "find.close"]) expect(acts).toContain(act)
  })
})

/** A word of one of the oldest loaded messages, so its hit is far up the history. */
function oldWord(h: Harness) {
  for (const message of h.client.state.messages) {
    const word = (message.text ?? "").split(/\s+/).find((part) => /^[a-z]{5,}$/i.test(part))
    if (word) return word.toLowerCase()
  }
  throw new Error("no word")
}

describe("a closed find leaves the view alone", () => {
  for (const how of ["arrives", "is sent"] as const) {
    test(`a message that ${how} after Esc stays on screen at the bottom`, async () => {
      const h = await harness({ columns: 120, rows: 36 })
      const word = oldWord(h)
      await h.press("ctrl+f")
      await h.type(word)
      expect(h.ui.find.hits.length).toBeGreaterThan(0)
      await h.press("escape", "end", "tab")
      expect(h.ui.timeline.follow).toBe(true)
      const last = h.client.state.messages[h.client.state.messages.length - 1]!
      if (how === "arrives") {
        h.client.set({ messages: [...h.client.state.messages, { ...last, id: "incoming-1", text: "brand new incoming message", from_me: false, sender: "Sam Rivera", timestamp: last.timestamp + 5 }] })
      } else {
        await h.type("my brand new reply")
        await h.press("enter")
        if (h.client.state.modal === "confirm") await h.press("enter")
      }
      await h.flush()
      await h.flush()
      expect(h.ui.timeline.follow).toBe(true)
      // Never pulled back up to the old hit.
      expect(h.client.state.selectedMessage).toBeGreaterThanOrEqual(h.client.state.messages.length - 2)
      expect(h.screen()).toContain(how === "arrives" ? "brand new incoming message" : "my brand new reply")
      // n still steps through the kept hits.
      await h.press("escape")
      h.client.set({ focus: "messages" })
      await h.press("n")
      expect(h.ui.find.hits.length).toBeGreaterThan(0)
    })
  }
  test("opened again on the same query, find jumps again", async () => {
    const h = await harness({ columns: 120, rows: 36 })
    const word = oldWord(h)
    await h.press("ctrl+f")
    await h.type(word)
    const hit = h.client.state.selectedMessage
    await h.press("escape", "end")
    expect(h.client.state.selectedMessage).not.toBe(hit)
    await h.press("ctrl+f")
    await h.type(word)
    expect(h.client.state.selectedMessage).toBe(hit)
  })
})
