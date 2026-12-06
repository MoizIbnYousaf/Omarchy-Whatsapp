// The design critique's fixes, each pinned by a test: colour tokens, find highlights, the
// dialog scrim, sender colours, input bursts, readline keys, the rail's type-to-search, the
// paging contract, the poll, the clipboard and the launch gate.
import { spawnSync } from "node:child_process"
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DemoBackend } from "../../src/core/demo.ts"
import { rank } from "../../src/core/fuzzy.ts"
import { Client, mergeNewest, prependOlder, type Backend, type Message } from "../../src/core/model.ts"
import { safe } from "../../src/core/safe.ts"
import { contrast, deriveTokens, fallback, lightness, luminance, parseTheme } from "../../src/core/theme.ts"
import { launchMode } from "../../src/launch.ts"
import { describe, expect, test } from "../expect.ts"
import { harness, NOW } from "../harness.ts"

const SOURCE = join(import.meta.dirname, "../..")

// A dark theme written with named keys, as Omarchy's colors.toml is.
const NAMED = `
background = "#0d1117"
foreground = "#c9d1d9"
accent = "#58a6ff"
selection_background = "#264f78"
black = "#484f58"
red = "#ff7b72"
green = "#3fb950"
yellow = "#d29922"
blue = "#58a6ff"
magenta = "#bc8cff"
cyan = "#39c5cf"
white = "#b1bac4"
bright_red = "#ffa198"
bright_green = "#56d364"
bright_yellow = "#e3b341"
bright_blue = "#79c0ff"
bright_magenta = "#d2a8ff"
bright_cyan = "#56d4dd"
`

describe("colour tokens", () => {
  for (const [name, palette] of [["fallback", fallback], ["named keys", parseTheme(NAMED)]] as const) {
    test(`${name}: the rail's selection reads apart from the raised rows`, () => {
      const tokens = deriveTokens(palette)
      expect(Math.abs(lightness(tokens.selection) - lightness(tokens.raised))).toBeGreaterThanOrEqual(0.04)
      expect(contrast(tokens.selection, tokens.surface)).toBeGreaterThanOrEqual(1.15)
    })

    test(`${name}: bubbles are visible fills, and yours differs from theirs`, () => {
      const tokens = deriveTokens(palette)
      expect(contrast(tokens.bubbleIn, tokens.bg)).toBeGreaterThanOrEqual(1.35)
      expect(contrast(tokens.bubbleOut, tokens.bg)).toBeGreaterThanOrEqual(1.35)
      expect(Math.abs(lightness(tokens.bubbleOut) - lightness(tokens.bubbleIn))).toBeGreaterThanOrEqual(0.03)
      expect(contrast(tokens.fg, tokens.bubbleOut)).toBeGreaterThanOrEqual(4.5)
    })
  }

  test("named theme keys give sender colours, each one once", () => {
    const tokens = deriveTokens(parseTheme(NAMED))
    expect(tokens.senders.length).toBeGreaterThanOrEqual(8)
    expect(new Set(tokens.senders).size).toBe(tokens.senders.length)
    for (const color of tokens.senders) expect(contrast(color, tokens.surface)).toBeGreaterThanOrEqual(3)
  })
})

describe("drawn styles", () => {
  test("a quoted sender is coloured as their own messages are", async () => {
    const h = await harness({ columns: 120, rows: 36 })
    await h.press("escape")
    const rows = h.app.screen()
    // Alex's own sender row, and Alex quoted in your reply.
    const own = rows.findIndex((row) => /[▐▗] Alex Kim\s+[▌▖]/.test(row))
    const quoted = rows.findIndex((row) => row.includes("▎ Alex Kim"))
    expect(own).toBeGreaterThanOrEqual(0)
    expect(quoted).toBeGreaterThanOrEqual(0)
    const ownX = rows[own]!.indexOf("Alex Kim")
    const quotedX = rows[quoted]!.indexOf("▎ Alex Kim") + 2
    expect(h.app.cell(quotedX, quoted).fg).toEqual(h.app.cell(ownX, own).fg)
  })

  test("find hits are highlighted where they are, not just jumped to", async () => {
    const h = await harness({ columns: 120, rows: 36 })
    await h.press("escape", "ctrl+f")
    await h.type("bench")
    const rows = h.app.screen()
    const y = rows.findIndex((row) => row.includes("after the bench run"))
    expect(y).toBeGreaterThanOrEqual(0)
    const x = rows[y]!.indexOf("bench")
    const hit = h.app.cell(x, y)
    const plain = h.app.cell(x - 4, y)
    expect(hit.bg).not.toEqual(plain.bg)
  })

  test("a dialog veils what's behind it and casts a shadow on two edges", async () => {
    const h = await harness({ columns: 120, rows: 36 })
    const before = h.app.cell(2, 34)
    await h.press("ctrl+p")
    // Behind the dialog: the same text, its background darker and its text sunk into it.
    expect(h.app.cell(2, 34).text).toBe(before.text)
    expect(luminance(String(h.app.cell(2, 34).bg))).toBeLessThan(luminance(String(before.bg)))
    const rows = h.app.screen()
    const top = rows.findIndex((row) => row.includes("╭"))
    const left = rows[top]!.indexOf("╭")
    const right = rows[top]!.indexOf("╮")
    const bottom = rows.findIndex((row, index) => index > top && row[left] === "╰")
    // The shadow: right column and bottom row, offset by one, apart from the veil (a breath
    // lighter on this near-black theme, where nothing is darker).
    expect(h.app.cell(right + 1, top + 2).bg).not.toEqual(h.app.cell(right + 3, top + 2).bg)
    expect(h.app.cell(left + 4, bottom + 1).bg).not.toEqual(h.app.cell(left + 4, bottom + 3).bg)
  })
})

describe("input bursts", () => {
  test("text typed fast with Enter at its end opens the review", async () => {
    const h = await harness()
    await h.type("hi")
    h.app.input("x\x7f\r")
    await h.flush()
    expect(h.client.state.modal).toBe("confirm")
    expect(h.client.state.draft.text).toBe("hi")
  })

  test("an Enter with more text after it in the same read is a newline", async () => {
    const h = await harness()
    h.app.input("one\rtwo")
    await h.flush()
    expect(h.client.state.modal).toBe(null)
    expect(h.client.state.draft.text).toBe("one\ntwo")
  })

  test("j and Enter in one read open the next chat", async () => {
    const h = await harness()
    await h.press("escape", "escape")
    h.app.input("j\r")
    await h.flush()
    expect(h.client.state.selected?.name).toBe("Sam Rivera")
  })
})

describe("keys", () => {
  test("Esc leaves an action opened straight from a key, not into the list", async () => {
    const h = await harness()
    await h.press("escape")
    await h.type("dd")
    expect(h.client.state.modal).toBe("features")
    expect(h.ui.panels.feature.feature?.id).toBe("delete-me")
    await h.press("escape")
    expect(h.client.state.modal).toBe(null)
  })

  test("Esc after choosing from F6 goes back to the list", async () => {
    const h = await harness()
    await h.press("f6")
    await h.type("mute chat")
    await h.press("enter", "escape")
    expect(h.client.state.modal).toBe("features")
    expect(h.ui.panels.feature.feature).toBe(null)
  })

  test("readline keys in the composer; Ctrl+K finds a chat when nothing is typed", async () => {
    const h = await harness()
    await h.type("hello brave world")
    await h.press("ctrl+a")
    await h.type(">")
    expect(h.client.state.draft.text).toBe(">hello brave world")
    await h.press("ctrl+e", "ctrl+u")
    expect(h.client.state.draft.text).toBe("")
    await h.press("ctrl+k")
    expect(h.client.state.modal).toBe("finder")
  })

  test("in the chat list, letters search; only j, k, g and G move", async () => {
    const h = await harness()
    await h.press("escape", "escape")
    await h.type("u")
    expect(h.client.state.focus).toBe("search")
    expect(h.client.state.query).toBe("u")
    await h.press("escape")
    await h.type("j")
    expect(h.client.state.focus).toBe("chats")
    expect(h.client.state.query).toBe("")
  })

  test("Left in the chat list does nothing; views stop at the ends; Ctrl+U toggles unread", async () => {
    const h = await harness()
    await h.press("escape", "escape", "left")
    expect(h.app.focused()).toBe("rail/area")
    expect(h.client.state.chatView).toBe("all")
    await h.press("shift+left")
    expect(h.client.state.chatView).toBe("all")
    await h.press("ctrl+u")
    expect(h.client.state.chatView).toBe("unread")
    await h.press("ctrl+u")
    expect(h.client.state.chatView).toBe("all")
    // Esc with nothing to clear stays put.
    await h.press("escape")
    expect(h.app.focused()).toBe("rail/area")
  })

  test("n and N keep stepping through find hits after the bar closes", async () => {
    const h = await harness({ columns: 120, rows: 36 })
    await h.press("escape", "ctrl+f")
    await h.type("ship")
    await h.press("escape")
    expect(h.ui.find.open).toBe(false)
    expect(h.ui.find.hits).toHaveLength(2)
    const at = h.client.state.selectedMessage
    await h.type("n")
    expect(h.client.state.selectedMessage).not.toBe(at)
    // Esc in the conversation clears them.
    await h.press("escape")
    expect(h.ui.find.hits).toHaveLength(0)
  })

  test("i and a write, x selects, F2 opens message actions", async () => {
    const h = await harness()
    await h.press("escape")
    await h.type("x")
    expect(h.client.state.selectedIds).toHaveLength(1)
    await h.press("escape", "f2")
    expect(h.client.state.modal).toBe("actions")
    await h.press("escape")
    await h.type("i")
    expect(h.client.state.focus).toBe("compose")
  })
})

describe("slash commands", () => {
  test("a lone / lists commands; Enter completes a partial one and runs a whole one", async () => {
    const h = await harness({ columns: 80, rows: 24 })
    await h.type("/v")
    expect(h.screen()).toContain("/view")
    expect(h.screen()).toContain("Chat view")
    await h.press("enter")
    expect(h.client.state.draft.text).toBe("/view ")
    expect(h.screen()).not.toContain("Chat view")
    await h.press("ctrl+u")
    await h.type("/hel")
    await h.press("escape")
    // Esc hides the list for this text and leaves the draft alone.
    expect(h.client.state.draft.text).toBe("/hel")
    expect(h.screen()).not.toContain("Keys  ")
  })
})

describe("the demo backend", () => {
  test("a chat action changes the demo and says what it did", async () => {
    const h = await harness()
    await h.press("f6")
    await h.type("mute chat")
    await h.press("enter", "enter")
    expect(h.client.state.chats.find((chat) => chat.name === "Omarchy Lab")?.muted).toBe(true)
    expect(h.screen()).toContain("Omarchy Lab muted (demo).")
  })

  test("starring marks the message; your reaction replaces only your own", async () => {
    const demo = new DemoBackend({ rich: true, now: () => NOW })
    await demo.call("star", { account: "work", jid: "studio@g.us", id: "lab-21", starred: true })
    await demo.call("react", { account: "work", jid: "studio@g.us", id: "lab-21", emoji: "👍" })
    await demo.call("react", { account: "work", jid: "studio@g.us", id: "lab-21", emoji: "❤️" })
    const reply = await demo.call("messages", { account: "work", jid: "studio@g.us" })
    const message = (reply.messages as Message[]).find((item) => item.id === "lab-21")!
    expect(message.starred).toBe(true)
    expect(message.reactions?.filter((reaction) => reaction.from_me)).toEqual([{ emoji: "❤️", from_me: true }])
  })
})

describe("fuzzy ranking", () => {
  test("words beat scattered letters, and initials still match", () => {
    const titles = ["Pending join requests", "Pin chat", "Unpin chat", "Find chat"]
    expect(rank(titles, "pin", (title) => title).map((entry) => entry.item)).toEqual(["Pin chat", "Unpin chat"])
    expect(rank(titles, "fc", (title) => title)[0]!.item).toBe("Find chat")
  })
})

describe("paging and polling", () => {
  test("older pages are asked for by the oldest message's time and id", async () => {
    const seen: Record<string, unknown>[] = []
    const demo = new DemoBackend({ rich: true, large: true, now: () => NOW })
    const backend: Backend = { call: (command, payload = {}) => (command === "messages" && seen.push(payload), demo.call(command, payload)) }
    const client = new Client(backend, true)
    client.now = () => NOW * 1000
    await client.start()
    await client.choose(client.state.chats.find((chat) => chat.jid === "bench@example.invalid")!)
    const oldest = client.state.messages[0]!
    await client.loadMessages(true)
    expect(seen.at(-1)!.before).toEqual({ ts: oldest.timestamp, id: oldest.id })
    expect(client.state.messages).toHaveLength(320)
    const ids = client.state.messages.map((message) => message.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(client.state.messages.every((message, index, all) => index === 0 || all[index - 1]!.timestamp <= message.timestamp)).toBe(true)
  })

  test("the poll merges the newest page and keeps older pages loaded", async () => {
    const demo = new DemoBackend({ rich: true, large: true, now: () => NOW })
    const client = new Client(demo, true)
    client.now = () => NOW * 1000
    await client.start()
    await client.choose(client.state.chats.find((chat) => chat.jid === "bench@example.invalid")!)
    await client.loadMessages(true)
    await client.loadMessages(true)
    expect(client.state.messages).toHaveLength(480)
    const before = client.state.messages
    await client.refresh()
    expect(client.state.messages).toHaveLength(480)
    expect(client.state.messages).toBe(before)
  })

  test("the poll waits during a write, a recording or a dialog, and backs off after failures", async () => {
    let fail = false
    const demo = new DemoBackend({ rich: true, now: () => NOW })
    const client = new Client({ call: (command, payload) => (fail && command === "chats" ? Promise.reject(new Error("offline")) : demo.call(command, payload)) }, true)
    let now = NOW * 1000
    client.now = () => now
    await client.start()
    expect(client.pollDue()).toBe(true)
    client.set({ modal: "help" })
    expect(client.pollDue()).toBe(false)
    client.set({ modal: null, busy: true })
    expect(client.pollDue()).toBe(false)
    client.set({ busy: false })
    fail = true
    await client.refresh()
    expect(client.pollDue()).toBe(false)
    now += 60_000
    expect(client.pollDue()).toBe(true)
  })

  test("merging keeps order and identity", () => {
    const at = (id: string, timestamp: number, text = id): Message => ({ id, timestamp, text, sender: "A", from_me: false })
    const loaded = [at("a", 1), at("b", 2), at("c", 3)]
    expect(mergeNewest(loaded, [at("b", 2), at("c", 3)])).toBe(loaded)
    expect(mergeNewest(loaded, [at("c", 3), at("d", 4)]).map((message) => message.id)).toEqual(["a", "b", "c", "d"])
    expect(mergeNewest(loaded, [at("c", 3, "edited")])[2]!.text).toBe("edited")
    expect(prependOlder(loaded, [at("z", 0), at("a", 1)]).map((message) => message.id)).toEqual(["z", "a", "b", "c"])
  })
})

describe("the clipboard", () => {
  test("a failing wl-copy is a notice, never a crash", async () => {
    const bin = mkdtempSync(join(tmpdir(), "omaw-wl-"))
    writeFileSync(join(bin, "wl-copy"), "#!/bin/sh\ncat >/dev/null\nexit 1\n")
    chmodSync(join(bin, "wl-copy"), 0o755)
    const path = process.env.PATH
    // A wl-copy earlier on PATH is never the one that runs: the stand-in is named outright.
    process.env.PATH = `${bin}:${path}`
    try {
      const client = new Client(new DemoBackend({ rich: true, now: () => NOW }), false)
      expect(client.clipboard).toBe("/usr/bin/wl-copy")
      client.clipboard = join(bin, "wl-copy")
      await client.start()
      expect(await client.copySelection("synthetic")).toBe(false)
      expect(client.state.error).toBe(true)
      expect(client.state.notice).toContain("Clipboard copy failed")
      client.close()
    } finally {
      process.env.PATH = path
    }
  })
})

describe("terminal safety", () => {
  test("whole escape sequences are removed, not just their first byte", () => {
    expect(safe("a\x1b[1;31mred\x1b[0m b")).toBe("ared b")
    expect(safe("x\x1b]52;c;cHJpdmF0ZQ==\x07y")).toBe("xy")
    expect(safe("x\x1b]8;;https://example.invalid\x1b\\link\x1b]8;;\x1b\\y")).toBe("xlinky")
    expect(safe("p\x1bP1$r0m\x1b\\q")).toBe("pq")
    expect(safe("c1\x9b2Jd")).toBe("c1d")
  })
})

describe("launch gate", () => {
  test("mcp takes no flags; --agent needs --demo", () => {
    expect(launchMode(["mcp"])).toEqual({ mode: "mcp", error: "" })
    expect(launchMode(["--demo", "mcp"]).error).toBeTruthy()
    expect(launchMode(["mcp", "--agent"]).error).toBeTruthy()
    expect(launchMode(["--demo-large", "mcp"]).error).toBeTruthy()
    expect(launchMode(["--agent"]).error).toBeTruthy()
    expect(launchMode(["--demo", "--agent"])).toEqual({ mode: "agent", error: "" })
    expect(launchMode(["--demo"])).toEqual({ mode: "app", error: "" })
  })

  for (const args of [["--demo-large", "mcp"], ["--demo", "mcp"], ["mcp", "--agent"], ["--agent"]]) {
    test(`\`tui ${args.join(" ")}\` exits 2 before taking the terminal`, () => {
      const result = spawnSync(process.execPath, [join(SOURCE, "src/main.ts"), ...args], { encoding: "utf8", timeout: 20000, env: { ...process.env, OMAW_TUI_HELPER: "" } })
      expect(result.status).toBe(2)
      expect(result.stdout).toBe("")
    })
  }
})
