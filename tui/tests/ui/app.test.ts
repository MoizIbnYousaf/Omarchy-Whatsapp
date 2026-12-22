import { widthOf } from "tui"
import { createAgent } from "tui/agent"
import { DemoBackend } from "../../src/core/demo.ts"
import { BackendError, type Backend, type Reply } from "../../src/core/model.ts"
import { allowAgent } from "../../src/ui/agent-policy.ts"
import { REVIEW_SETTLE_MS } from "../../src/ui/dialogs.ts"
import { describe, expect, test } from "../expect.ts"
import { harness, NOW, type HarnessOptions } from "../harness.ts"

/** A demo backend that records every command it's given. */
function spy(options: { fail?: string; uncertain?: boolean; rich?: boolean } = {}) {
  const demo = new DemoBackend({ rich: options.rich ?? true, now: () => NOW })
  const calls: { command: string; payload: Record<string, unknown> }[] = []
  const backend: Backend = {
    call: async (command, payload = {}) => {
      calls.push({ command, payload })
      if (options.fail === command) throw new BackendError(options.uncertain ? "The helper exited before success could be confirmed." : "Synthetic failure.", options.uncertain === true)
      return demo.call(command, payload)
    },
  }
  return { backend, calls, writes: () => calls.filter((call) => !["chats", "messages", "settings", "status", "contacts-search", "members"].includes(call.command)) }
}

function fits(screen: string, columns: number) {
  for (const line of screen.split("\n")) expect(widthOf(line)).toBeLessThanOrEqual(columns)
}

describe("navigation", () => {
  test("opens the first chat in the composer, Escape walks back to the rail", async () => {
    const h = await harness()
    expect(h.client.state.selected?.name).toBe("Omarchy Lab")
    expect(h.app.focused()).toBe("composer/area")
    expect(h.screen()).toContain("Message Omarchy Lab")
    await h.press("escape")
    expect(h.app.focused()).toBe("timeline/area")
    await h.press("escape")
    expect(h.app.focused()).toBe("rail/area")
    // The focus shows where it is; no pill on the bottom line names it.
    expect(h.screen()).not.toContain(" CHATS ")
    expect(h.screen()).toContain("Search chats")
  })

  test("j and k move the rail cursor, Enter opens the chat under it", async () => {
    const h = await harness()
    await h.press("escape", "escape", "j", "enter")
    expect(h.client.state.selected?.name).toBe("Sam Rivera")
    expect(h.screen()).toContain("See you at 7")
    expect(h.app.focused()).toBe("composer/area")
    await h.press("escape", "escape", "k", "k", "enter")
    expect(h.client.state.selected?.name).toBe("Omarchy Lab")
  })

  test("Tab goes to the list, and from the list straight back to the composer", async () => {
    const h = await harness()
    await h.press("tab")
    expect(h.app.focused()).toBe("rail/area")
    // No mode pill: the focus mark is the accent bar beside the list.
    expect(h.screen()).not.toContain(" WRITE ")
    await h.press("tab")
    expect(h.client.state.focus).toBe("compose")
    expect(h.app.focused()).toBe("composer/area")
  })

  test("the timeline cursor moves by message and Home reaches the oldest", async () => {
    const h = await harness()
    await h.press("escape")
    const last = h.client.state.selectedMessage
    await h.press("k")
    expect(h.client.state.selectedMessage).toBe(last - 1)
    await h.press("home")
    expect(h.client.state.selectedMessage).toBe(0)
    expect(h.screen()).toContain("Morning! The new rail is in review.")
    await h.press("shift+g")
    expect(h.client.state.selectedMessage).toBe(last)
    await h.press("g", "g")
    expect(h.client.state.selectedMessage).toBe(0)
    await h.type("G")
    expect(h.client.state.selectedMessage).toBe(last)
  })

  test("{ and } switch the rail's views; Right opens the chat (panelNext)", async () => {
    const h = await harness()
    await h.press("escape", "escape")
    await h.type("}")
    expect(h.client.state.chatView).toBe("unread")
    expect(h.client.filteredChats().map((chat) => chat.name)).toEqual(["Omarchy Lab", "Design team", "Lab bench"])
    expect(h.screen()).toContain("Unread 3")
    await h.type("{")
    expect(h.client.state.chatView).toBe("all")
    await h.press("shift+right", "shift+left")
    expect(h.client.state.chatView).toBe("all")
    await h.press("right")
    expect(h.app.focused()).toBe("composer/area")
    await h.press("shift+tab")
    expect(h.client.state.focus).not.toBe("compose")
  })

  test("Alt+2 opens the second chat; ] u goes to the next unread one", async () => {
    const h = await harness()
    await h.press("alt+2")
    expect(h.client.state.selected?.name).toBe("Sam Rivera")
    await h.press("escape")
    await h.press("]", "u")
    expect(h.client.state.selected?.unread).toBeGreaterThan(0)
  })

  test("a click on a rail entry opens it", async () => {
    const h = await harness()
    const at = h.app.find("Sam Rivera")!
    h.app.click(at.x, at.y)
    await h.flush()
    expect(h.client.state.selected?.name).toBe("Sam Rivera")
  })
})

describe("sending in the demo", () => {
  test("Enter shows the review; only a second, lone Enter sends exactly once", async () => {
    const s = spy()
    const h = await harness({ backend: s.backend })
    await h.type("Synthetic hello 👋")
    await h.press("enter")
    expect(h.client.state.modal).toBe("confirm")
    const review = h.screen()
    expect(review).toContain("Review before sending")
    expect(review).toContain("Omarchy Lab · work")
    expect(review).toContain("Synthetic hello 👋")
    expect(s.writes()).toHaveLength(0)
    await h.wait(REVIEW_SETTLE_MS)
    await h.press("enter")
    const sends = s.writes().filter((call) => call.command === "send")
    expect(sends).toHaveLength(1)
    expect(sends[0]!.payload).toMatchObject({ account: "work", jid: "studio@g.us", text: "Synthetic hello 👋" })
    expect(h.client.state.draft.text).toBe("")
    const after = h.screen()
    expect(after).toContain("Synthetic hello 👋")
    expect(after).toContain("Message Omarchy Lab")
    expect(after).toContain("Sent · no automatic retries")
  })

  test("Escape in the review keeps the draft and sends nothing", async () => {
    const s = spy()
    const h = await harness({ backend: s.backend })
    await h.type("keep me")
    await h.press("enter", "escape")
    expect(h.client.state.modal).toBe(null)
    expect(h.client.state.draft.text).toBe("keep me")
    expect(s.writes()).toHaveLength(0)
  })

  test("a pasted newline is text: it never opens the review or sends", async () => {
    const s = spy()
    const h = await harness({ backend: s.backend })
    h.app.input("\x1b[200~line one\nline two\x1b[201~")
    await h.flush()
    expect(h.client.state.modal).toBe(null)
    expect(h.client.state.draft.text).toBe("line one\nline two")
    expect(s.writes()).toHaveLength(0)
    expect(h.screen()).toContain("line two")
  })

  test("an Enter in the same read as a paste never opens or confirms the review", async () => {
    const s = spy()
    const h = await harness({ backend: s.backend })
    // A paste that ends in Enters, all in one read: the Enters are pasted newlines.
    h.app.input("\x1b[200~hi\x1b[201~\r\r")
    await h.flush()
    expect(h.client.state.modal).toBe(null)
    expect(h.client.state.draft.text).toBe("hi\n\n")
    expect(s.writes()).toHaveLength(0)
  })

  test("the review takes no Enter until it has been on screen a moment", async () => {
    const s = spy()
    const h = await harness({ backend: s.backend })
    h.app.input("\x1b[200~hi\x1b[201~\r")
    await h.flush()
    expect(h.client.state.modal).toBe(null)
    // A lone Enter opens the review; one right after it, as fast as a paste could follow, does nothing.
    h.app.input("\r")
    await h.flush()
    expect(h.client.state.modal).toBe("confirm")
    h.app.input("\r")
    await h.flush()
    await h.wait(REVIEW_SETTLE_MS - 1)
    h.app.input("\r")
    await h.flush()
    expect(s.writes()).toHaveLength(0)
    expect(h.client.state.modal).toBe("confirm")
    await h.wait(1)
    h.app.input("\r")
    await h.flush()
    expect(s.writes().filter((call) => call.command === "send")).toHaveLength(1)
  })

  test("Shift+Enter and Ctrl+J add lines; the composer grows", async () => {
    const h = await harness()
    await h.type("one")
    await h.press("shift+enter")
    await h.type("two")
    await h.press("ctrl+j")
    await h.type("three")
    expect(h.client.state.draft.text).toBe("one\ntwo\nthree")
    const screen = h.screen()
    expect(screen).toContain("one")
    expect(screen).toContain("three")
  })

  test("Enter makes a newline when the shared setting says Enter doesn't send", async () => {
    const s = spy()
    const h = await harness({ backend: s.backend, start: false })
    await s.backend.call("settings", { settings: { enter_sends: false } })
    await h.client.start()
    await h.flush()
    await h.type("a")
    await h.press("enter")
    await h.type("b")
    expect(h.client.state.draft.text).toBe("a\nb")
    expect(h.client.state.modal).toBe(null)
    await h.press("ctrl+enter")
    expect(h.client.state.modal).toBe("confirm")
  })

  test("reply, then edit, use the shared guarded commands", async () => {
    const s = spy()
    const h = await harness({ backend: s.backend })
    await h.press("escape", "r")
    // The strip reads as a quote: the bar, who in their colour, the words under it.
    expect(h.screen()).toContain("Replying to Alex Kim")
    expect(h.screen()).toMatch(/▎ @You can you check/)
    await h.type("on it")
    await h.press("enter")
    await h.wait(REVIEW_SETTLE_MS)
    await h.press("enter")
    const send = s.writes().find((call) => call.command === "send")!
    expect(send.payload.reply_id).toBe("lab-21")
    await h.press("escape", "e")
    expect(h.client.state.draft.edit?.id).toBeTruthy()
  })

  test("a reaction names its message, and sends only on Enter", async () => {
    const s = spy()
    const h = await harness({ backend: s.backend })
    await h.press("escape")
    await h.type("+")
    expect(h.client.state.modal).toBe("react")
    expect(h.screen()).toContain("in Omarchy Lab")
    await h.press("right", "enter")
    const react = s.writes().find((call) => call.command === "react")!
    expect(react.payload).toMatchObject({ account: "work", jid: "studio@g.us", id: "lab-21", emoji: "❤️" })
  })

  test("a chat action goes through review and runs once", async () => {
    const s = spy()
    const h = await harness({ backend: s.backend })
    await h.press("f6")
    await h.type("mute chat")
    expect(h.screen()).toContain("Mute chat")
    await h.press("enter")
    expect(h.screen()).toContain("Review: this changes WhatsApp")
    expect(s.writes()).toHaveLength(0)
    await h.press("enter")
    expect(s.writes().filter((call) => call.command === "chat-action")).toEqual([{ command: "chat-action", payload: { account: "work", jid: "studio@g.us", action: "mute" } }])
  })

  test("forwarding picks same-account targets, reviews, then sends in order", async () => {
    const s = spy()
    const h = await harness({ backend: s.backend })
    await h.press("escape", "f")
    expect(h.client.state.modal).toBe("forward")
    const picker = h.screen().split("\n").filter((line) => line.includes("□")).map((line) => line.slice(line.indexOf("□")))
    expect(picker.some((line) => line.includes("Design team"))).toBe(true)
    expect(picker.some((line) => line.includes("Sam Rivera"))).toBe(false)
    await h.type("design")
    await h.press("enter", "enter")
    expect(h.screen()).toContain("Review forward")
    await h.wait(REVIEW_SETTLE_MS)
    await h.press("enter")
    expect(s.writes().map((call) => call.command)).toEqual(["forward"])
    expect(s.writes()[0]!.payload).toMatchObject({ account: "work", jid: "studio@g.us", id: "lab-21", to_jid: "design@g.us" })
  })

  test("the demo never touches the clipboard, the microphone or other apps", async () => {
    const h = await harness()
    await h.press("ctrl+v")
    expect(h.client.state.notice).toContain("never reads the system clipboard")
    await h.press("ctrl+shift+v")
    expect(h.client.state.recording).toBe(false)
    expect(h.client.state.notice).toContain("disabled in the synthetic demo")
    await h.press("escape", "y")
    expect(h.app.copied()).toEqual([])
  })
})

describe("search", () => {
  test("typing in the rail filters chats; Enter opens the match", async () => {
    const h = await harness()
    await h.press("escape", "escape", "/")
    await h.type("sam")
    const screen = h.screen()
    expect(screen).toContain("Sam Rivera")
    expect(screen).not.toContain("Design team")
    await h.press("enter")
    expect(h.client.state.selected?.name).toBe("Sam Rivera")
  })

  test("Ctrl+K finds chats by fuzzy name and known people", async () => {
    const h = await harness()
    await h.press("ctrl+k")
    await h.type("lab")
    const screen = h.screen()
    expect(screen).toContain("Find a chat")
    expect(screen).toContain("Lab bench")
    await h.press("down", "enter")
    expect(h.client.state.modal).toBe(null)
    expect(h.client.state.selected?.name).toMatch(/Lab/)
  })

  test("Ctrl+N lists known contacts, including people with no chat yet", async () => {
    const h = await harness()
    await h.press("ctrl+n")
    await h.type("ops")
    expect(h.screen()).toContain("new chat")
  })

  test("Ctrl+F finds text in the conversation and jumps to it", async () => {
    const h = await harness()
    await h.press("ctrl+f")
    expect(h.app.focused()).toBe("find/area")
    await h.type("theme")
    // Newest first: the newest hit is 1, and Enter steps to an older one.
    expect(h.client.message()?.id).toBe("lab-17")
    expect(h.screen()).toContain("1/2")
    await h.press("enter")
    expect(h.client.message()?.id).toBe("lab-4")
    expect(h.screen()).toContain("2/2")
    await h.press("escape")
    expect(h.app.focused()).toBe("timeline/area")
  })

  test("search everything reads each chat and opens a hit", async () => {
    const s = spy()
    const h = await harness({ backend: s.backend })
    await h.press("ctrl+shift+f")
    await h.type("coffee")
    await h.press("enter")
    await h.flush()
    const screen = h.screen()
    expect(screen).toContain("Coffee after work?")
    expect(screen).toContain("Done")
    expect(s.writes()).toHaveLength(0)
    await h.press("enter")
    expect(h.client.state.selected?.name).toBe("Sam Rivera")
    expect(h.client.message()?.id).toBe("sam-1")
  })

  test("the palette runs commands by fuzzy title", async () => {
    const h = await harness()
    await h.press("ctrl+p")
    await h.type("view archived")
    await h.press("enter")
    expect(h.client.state.chatView).toBe("archived")
    expect(h.screen()).toContain("Old project")
  })
})

describe("sizes", () => {
  test("80×24 shows the rail, the chat and the composer without overflow", async () => {
    const h = await harness({ columns: 80, rows: 24 })
    const screen = h.screen()
    fits(screen, 80)
    expect(screen.split("\n")).toHaveLength(24)
    expect(screen).toContain("Omarchy Lab")
    expect(screen).toContain("Message Omarchy Lab")
    expect(screen).toContain("DEMO")
    expect(screen).not.toContain(" WRITE ")
  })

  test("200×60 opens the details beside the chat by themselves; F4 closes them for good", async () => {
    const h = await harness({ columns: 200, rows: 60 })
    const screen = h.screen()
    fits(screen, 200)
    expect(screen).toContain("Media, links and docs")
    expect(screen).toContain("Show identity")
    expect(screen).toContain("Message Omarchy Lab")
    await h.press("escape", "f4")
    expect(h.screen()).not.toContain("Media, links and docs")
    h.app.resize(120, 36)
    h.app.resize(200, 60)
    expect(h.screen()).not.toContain("Media, links and docs")
  })

  test("resizing redraws at once, down to one pane and to the minimum", async () => {
    const h = await harness({ columns: 120, rows: 36 })
    h.app.resize(80, 24)
    fits(h.screen(), 80)
    h.app.resize(200, 60)
    fits(h.screen(), 200)
    expect(h.screen()).not.toContain("F6")
    h.app.resize(60, 20)
    // Once the opening notice's toast has gone: on one pane it floats over the composer.
    h.timers.advance(4100)
    await h.flush()
    const narrow = h.screen()
    fits(narrow, 60)
    expect(narrow).toContain("Message Omarchy Lab")
    expect(narrow).not.toContain("Search chats")
    await h.press("escape", "escape")
    expect(h.screen()).toContain("Search chats")
    h.app.resize(30, 10)
    expect(h.screen()).toContain("Make the terminal larger")
    // The size it reports is the whole screen's, and no status line is drawn under it.
    expect(h.screen()).toContain("30×10")
    expect(h.screen()).not.toContain("WRITE")
  })
})

describe("unicode and long messages", () => {
  test("emoji, ZWJ sequences and CJK keep bubbles square", async () => {
    const h = await harness({ columns: 120, rows: 36 })
    const lines = h.screen().split("\n")
    const row = lines.findIndex((line) => line.includes("👩‍💻"))
    expect(row).toBeGreaterThan(0)
    // The right cap of every row of that bubble sits in the same column.
    const capColumn = (line: string) => widthOf(line.slice(0, line.lastIndexOf("▌")))
    expect(capColumn(lines[row]!)).toBe(capColumn(lines[row + 1]!))
    fits(h.screen(), 120)
  })

  test("typing emoji and CJK moves the cursor by grapheme", async () => {
    const h = await harness()
    await h.type("a👩‍💻中")
    await h.press("left", "backspace")
    expect(h.client.state.draft.text).toBe("a中")
  })

  test("a long message wraps inside its bubble and the composer caps at 4096", async () => {
    const s = spy()
    const h = await harness({ backend: s.backend, columns: 100, rows: 30 })
    const long = "Synthetic long message " + "word ".repeat(120) + "https://example.invalid/" + "x".repeat(150)
    h.app.input(`\x1b[200~${long}\x1b[201~`)
    await h.flush()
    await h.press("enter")
    await h.wait(REVIEW_SETTLE_MS)
    await h.press("enter")
    const screen = h.screen()
    fits(screen, 100)
    expect(screen).toContain("Synthetic long message")
    h.app.input(`\x1b[200~${"é".repeat(5000)}\x1b[201~`)
    await h.flush()
    expect(Array.from(h.client.state.draft.text).length).toBe(4096)
    expect(h.screen()).toContain("4096/4096")
  })
})

describe("empty states and errors", () => {
  test("no local chats says how to get some", async () => {
    const backend: Backend = { call: async (command) => (command === "chats" ? { ok: true, chats: [], accounts: [] } : command === "settings" ? { ok: true } : { ok: true }) as Reply }
    const h = await harness({ backend })
    const screen = h.screen()
    expect(screen).toContain("Link your WhatsApp")
    expect(screen).toContain("WHAT STAYS ON THIS COMPUTER")
    expect(screen).toContain("Linked devices")
  })

  test("a chat with no messages and a search with no match say so", async () => {
    const backend: Backend = {
      call: async (command) => (command === "chats" ? { ok: true, chats: [{ jid: "quiet@example.invalid", account: "work", name: "Quiet", preview: "", unread: 0 }] } : command === "messages" ? { ok: true, messages: [] } : { ok: true }) as Reply,
    }
    const h = await harness({ backend })
    await h.press("escape", "escape", "enter")
    expect(h.screen()).toContain("No local messages in this chat")
    await h.press("escape", "escape", "/")
    await h.type("zzz")
    expect(h.screen()).toContain("No chats match")
  })

  test("a failed read shows an error and keeps the app usable", async () => {
    const s = spy({ fail: "chats" })
    const h = await harness({ backend: s.backend })
    expect(h.screen()).toContain("✕ Synthetic failure.")
    await h.press("ctrl+k")
    expect(h.client.state.modal).toBe("finder")
  })

  test("an uncertain send locks the chat and is never retried", async () => {
    const s = spy({ fail: "send", uncertain: true })
    const h = await harness({ backend: s.backend })
    await h.type("maybe")
    await h.press("enter")
    await h.wait(REVIEW_SETTLE_MS)
    await h.press("enter")
    expect(s.calls.filter((call) => call.command === "send")).toHaveLength(1)
    expect(h.client.state.uncertain).toBe(true)
    const screen = h.screen()
    expect(screen).toContain("Check last send")
    await h.press("enter")
    expect(h.client.state.modal).toBe(null)
    expect(s.calls.filter((call) => call.command === "send")).toHaveLength(1)
    expect(h.client.state.notice).toContain("/reviewed")
  })

  test("hostile names from the helper never reach the terminal as control sequences", async () => {
    const backend: Backend = {
      call: async (command) => (command === "chats" ? { ok: true, chats: [{ jid: "x@example.invalid", account: "work", name: "\u001b]52;c;ZXZpbA==\u0007Evil‮ name", preview: "\u001b[2J", unread: 0 }] } : command === "messages" ? { ok: true, messages: [{ id: "m", text: "hi \u001b[31mred", timestamp: NOW, sender: "\u001b[1mX" }] } : { ok: true }) as Reply,
    }
    const h = await harness({ backend })
    const screen = h.screen()
    expect(screen).not.toContain("\u001b")
    expect(screen).not.toContain("‮")
    expect(screen).toContain("Evil name")
  })
})

describe("dialogs, keys and quitting", () => {
  test("Ctrl+C in a dialog never quits; Ctrl+Z passes through to suspend", async () => {
    const h = await harness()
    await h.press("ctrl+p")
    await h.press("ctrl+c")
    expect(h.quits).toHaveLength(0)
    expect(h.client.state.modal).toBe("commands")
    await h.press("escape")
    expect(h.client.state.modal).toBe(null)
  })

  test("quitting with a draft asks first; without one it quits", async () => {
    const h = await harness()
    await h.type("unsent")
    await h.press("ctrl+q")
    expect(h.client.state.modal).toBe("quit")
    expect(h.screen()).toContain("Unsent drafts")
    await h.press("escape")
    expect(h.quits).toHaveLength(0)
    await h.press("ctrl+q", "enter")
    expect(h.quits).toHaveLength(1)
    const clean = await harness()
    await clean.press("ctrl+q")
    expect(clean.quits).toHaveLength(1)
  })

  test("the Keys dialog lists the shared catalog and changes a shortcut", async () => {
    const h = await harness()
    await h.press("f1")
    await h.type("find a")
    const screen = h.screen()
    expect(screen).toContain("Keys")
    await h.press("enter")
    expect(h.client.state.modal).toBe("shortcutEdit")
    await h.press("a", "f3", "enter")
    expect(h.client.state.shortcuts.find).toContain("F3")
    await h.press("escape", "f3")
    expect(h.app.focused()).toBe("find/area")
  })

  test("a reserved key can't be captured", async () => {
    const h = await harness()
    await h.press("f1")
    await h.type("find a")
    await h.press("enter", "a", "ctrl+c")
    expect(h.screen()).toContain("reserved")
  })

  test("the Keys sheet keeps hints in one column, cut only between words", async () => {
    for (const columns of [80, 120, 50]) {
      const h = await harness({ columns, rows: 40 })
      await h.press("f1")
      const lines = h.screen().split("\n")
      const starts = ["Terminal microphone", "Position in the current", "Terminal · moves"]
        .map((hint) => lines.find((line) => line.includes(hint)))
        .filter((line): line is string => line !== undefined)
        .map((line) => widthOf(line.slice(0, line.search(/Terminal microphone|Position in the current|Terminal · moves/))))
      // Wide enough for hints, they all start in the same column.
      if (columns >= 80) expect(starts.length).toBe(3)
      expect(new Set(starts).size).toBeLessThanOrEqual(1)
      // Never a word cut in half: an ellipsis only follows a whole word.
      for (const fragment of ["reco…", "includin…", "cha…", "fields …", "Arrow keys inside fields …"]) {
        expect(lines.some((line) => line.includes(fragment))).toBe(false)
      }
      if (columns >= 80) expect(lines.some((line) => line.includes("Open chat 1–9") && line.includes("Alt+1…9"))).toBe(true)
    }
  })

  test("the drawer opens with F4 and g i", async () => {
    const h = await harness({ columns: 140 })
    await h.press("escape", "f4")
    expect(h.ui.drawer.open).toBe(true)
    await h.press("g", "i")
    expect(h.ui.drawer.open).toBe(false)
  })
})

describe("agents", () => {
  test("an agent can look and open chats in the demo, but never write", async () => {
    const s = spy()
    const h = await harness({ backend: s.backend })
    const agent = createAgent(h.app, { allow: (action) => allowAgent(action, h.client) })
    const snapshot = agent.snapshot()
    const composer = snapshot.components.find((component) => component.ref === "composer")
    expect(composer).toBeTruthy()
    expect(agent.act({ steps: [{ ref: "composer", action: "type", args: ["hello"] }] }).ok).toBe(false)
    expect(agent.act({ steps: [{ ref: "composer", action: "press", args: ["enter"] }] }).ok).toBe(false)
    const rail = snapshot.components.find((component) => component.ref === "rail")!
    const sam = rail.items.find((item) => item.label.startsWith("Sam Rivera"))!
    expect(agent.act({ steps: [{ ref: "rail", action: "open", args: [sam.value] }] }).ok).toBe(true)
    await h.flush()
    expect(h.client.state.selected?.name).toBe("Sam Rivera")
    h.client.set({ focus: "messages" })
    await h.flush()
    h.client.action("react")
    await h.flush()
    expect(agent.act({ steps: [{ ref: "react", action: "press", args: ["enter"] }] }).ok).toBe(false)
    expect(agent.act({ steps: [{ ref: "", action: "press", args: ["enter"] }] }).ok).toBe(false)
    expect(s.writes()).toHaveLength(0)
  })

  test("an agent cannot run palette commands through Keys (F1), nor change a setting", async () => {
    const h = await harness({ columns: 120, rows: 36 })
    await h.type("the user's unsent draft")
    const agent = createAgent(h.app, { allow: (action) => allowAgent(action, h.client) })
    const act = async (ref: string, action: string, args: string[] = []) => {
      const result = agent.act({ steps: [{ ref, action, args }] })
      await h.flush()
      return result.ok
    }
    for (const command of ["Discard this draft", "Quit"]) {
      await act("rail", "focus")
      expect(await act("rail", "press", ["f1"])).toBe(true)
      expect(h.client.state.modal).toBe("help")
      expect(await act("", "press", ["tab"])).toBe(false)
      expect(await act("", "type", [command])).toBe(false)
      expect(await act("", "press", ["enter"])).toBe(false)
      expect(await act("", "press", ["escape"])).toBe(true)
    }
    expect(h.client.state.draft.text).toBe("the user's unsent draft")
    expect(h.quits).toHaveLength(0)
    const gear = h.app.find("⛭")!
    h.app.click(gear.x, gear.y)
    await h.flush()
    expect(h.client.state.modal).toBe("settings")
    const density = h.ui.prefs.density
    for (const key of ["right", "down", "down", "down", "right", "left"]) expect(await act("", "press", [key])).toBe(false)
    expect(h.ui.prefs.density).toBe(density)
  })
})

describe("looks", () => {
  test("ASCII mode draws dialogs and ticks without box-drawing characters", async () => {
    const h = await harness({ env: { OMAWHATSAPP_ASCII: "1" } })
    await h.press("ctrl+p")
    const screen = h.screen()
    expect(screen).toContain("+---")
    expect(screen).not.toContain("╭")
  })

  test("each poll option has its own thin bar, filled and empty told apart without colour", async () => {
    const modes: HarnessOptions[] = [
      { graphics: true, env: { OMAWHATSAPP_IMAGES: "kitty" } },
      { env: { OMAWHATSAPP_IMAGES: "blocks" } },
      {},
      { colors: "256" },
      { colors: "16" },
      { colors: "none" },
      { env: { OMAWHATSAPP_GLYPHS: "nerd" } },
    ]
    for (const options of modes) {
      const screen = (await harness({ columns: 120, rows: 36, ...options })).screen()
      expect(screen).toContain("Aurora " + "━".repeat(13) + "─".repeat(7) + "  67%")
      expect(screen).toContain("Basalt " + "━".repeat(7) + "─".repeat(13) + "  33%")
    }
    const ascii = (await harness({ columns: 120, rows: 36, env: { OMAWHATSAPP_ASCII: "1" } })).screen()
    expect(ascii).toContain("#".repeat(13) + ".".repeat(7))
  })

  test("with no colour, the selected rail entry is still marked", async () => {
    const h = await harness({ colors: "none" })
    await h.press("escape", "escape")
    const y = h.screen().split("\n").findIndex((line) => line.includes("[OL] Omarchy Lab") && line.includes("17:55"))
    expect(y).toBeGreaterThan(0)
    expect(h.app.cell(8, y).inverse).toBe(true)
  })

  test("the open bubble, links and sender names carry their styles", async () => {
    const h = await harness({ columns: 160, rows: 60 })
    await h.press("escape", "home")
    const link = h.app.find("https://example.invalid/notes")!
    expect(h.app.cell(link.x, link.y).link).toBe("https://example.invalid/notes")
    const name = h.app.find("Alex Kim")!
    expect(h.app.cell(name.x, name.y).bold).toBe(true)
  })
})

describe("details over the chat", () => {
  for (const [columns, rows] of [[45, 30], [100, 30]] as [number, number][]) {
    test(`at ${columns}x${rows} typing never reaches the hidden composer; Esc closes them`, async () => {
      const h = await harness({ columns, rows })
      await h.press("alt+1")
      const draft = h.client.state.draft.text
      await h.press("f4")
      expect(h.ui.drawer.open).toBe(true)
      expect(h.ctx()!.layout.sheet).toBe(true)
      await h.type("secret")
      await h.press("enter")
      expect(h.client.state.draft.text).toBe(draft)
      expect(h.client.state.modal).toBeNull()
      await h.press("escape")
      expect(h.ui.drawer.open).toBe(false)
      await h.type("hi")
      expect(h.client.state.draft.text).toBe(`${draft}hi`)
    })
  }
})
