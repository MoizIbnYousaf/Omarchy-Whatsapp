// The native app's words, verbatim, where the terminal shows the same thing:
// the rail, the header, the composer, the strip, the timeline and the empty
// states. Each string here is the QML's own (App.qml, OnboardingView.qml).
import { describe, expect, test } from "../expect.ts"
import { harness } from "../harness.ts"
import { listHits } from "../../src/ui/touch.ts"
import { SECTIONS } from "../../src/ui/settings.ts"

describe("parity with the native app's copy", () => {
  test("the rail: Chats, Search chats, its views", async () => {
    const h = await harness({ columns: 60, rows: 24 })
    const screen = h.screen()
    expect(screen).toContain("Chats")
    expect(screen).toContain("Search chats")
    expect(screen).toContain("All")
    expect(screen).toContain("Unread")
    expect(screen).toContain("To reply")
    expect(screen).toContain("Groups")
  })

  test("the header and the composer: Search messages, Message <chat>", async () => {
    const h = await harness({ columns: 120, rows: 36 })
    expect(h.screen()).toContain("Search messages")
    expect(h.screen()).toContain("Message Omarchy Lab")
    expect(h.screen()).toContain("Enter to review · Shift+Enter adds a line · Esc goes back")
  })

  test("the strip: Replying to, Editing message", async () => {
    const h = await harness({ columns: 120, rows: 36 })
    await h.press("escape", "r")
    expect(h.screen()).toContain("Replying to Alex Kim")
    await h.press("escape", "escape")
    const own = h.client.state.messages.findLastIndex((message) => message.from_me && !message.media_type)
    h.client.set({ selectedMessage: own, focus: "messages" })
    await h.flush()
    await h.press("e")
    expect(h.screen()).toContain("Editing message")
  })

  test("the timeline: N unread messages, Jump to latest, where history starts", async () => {
    const h = await harness({ columns: 120, rows: 36 })
    expect(h.screen()).toContain("3 unread messages")
    await h.press("escape", "home")
    expect(h.screen()).toContain("Local history · nothing here sends a read receipt")
    expect(h.screen()).toContain("Jump to latest")
  })

  test("the empty states: Choose a chat, No local messages in this chat, onboarding", async () => {
    const home = await harness({ columns: 120, rows: 36 })
    home.client.set({ selected: undefined, messages: [] })
    await home.flush()
    expect(home.screen()).toContain("Choose a chat")
    for (const label of ["Find a chat", "New chat", "Commands", "Settings"]) {
      expect(listHits(home.ui.touch).some((item) => item.act === "home" && home.screen().includes(label))).toBe(true)
    }
    const quiet = await harness({ columns: 120, rows: 36 })
    quiet.client.set({ messages: [] })
    await quiet.flush()
    expect(quiet.screen()).toContain("No local messages in this chat")
    const fresh = await harness({ columns: 120, rows: 36 })
    fresh.client.set({ selected: undefined, messages: [], chats: [] })
    await fresh.flush()
    for (const text of ["Link your WhatsApp", "WhatsApp on your Omarchy desktop, kept on this computer.", "WHAT STAYS ON THIS COMPUTER", "Messages go only to WhatsApp itself: there is no OmaWhatsApp server or account."]) {
      expect(fresh.screen().replace(/\s*\n\s*/g, " ")).toContain(text)
    }
  })

  test("settings use the native sections", async () => {
    const h = await harness({ columns: 120, rows: 40 })
    const settings = listHits(h.ui.touch).find((item) => item.act === "ui.settings")!
    h.app.click(settings.x + 1, settings.y)
    await h.flush()
    expect(h.client.state.modal).toBe("settings")
    for (const section of ["Reading", "Notifications", "Chats", "Media", "Accounts", "Shortcuts", "Terminal", "About"]) expect(h.screen()).toContain(section)
    // In the native order, opening on Reading.
    expect(SECTIONS.map((section) => section.title)).toEqual(["Reading", "Notifications", "Chats", "Media", "Accounts", "Shortcuts", "Terminal", "About"])
    expect(h.screen()).toContain("Mark chats read when you open them")
    expect(h.screen()).toContain("Change in OmaWhatsApp")
    const chats = listHits(h.ui.touch).find((item) => item.act === "settings.section" && item.arg === SECTIONS.findIndex((section) => section.title === "Chats"))!
    h.app.click(chats.x + 2, chats.y)
    await h.flush()
    expect(h.screen()).toContain("Enter sends messages")
  })
})
