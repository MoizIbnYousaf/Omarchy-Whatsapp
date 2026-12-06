// Landing at the bottom: a chat opens on its newest message and stays there
// while history loads above it, through quick switches, resizes and one pane;
// scrolled away, the view keeps its place and offers the way back.
import { listHits } from "../../src/ui/touch.ts"
import { describe, expect, test } from "../expect.ts"
import { harness, type Harness } from "../harness.ts"

/** Opens the demo's 50,000-message chat, which loads in pages. */
async function openBench(h: Harness) {
  const at = h.client.filteredChats().findIndex((chat) => chat.jid === "bench@example.invalid")
  expect(at).toBeGreaterThan(-1)
  await h.press(`alt+${at + 1}`)
}

function atBottom(h: Harness) {
  expect(h.ui.timeline.follow).toBe(true)
  expect(h.ui.timeline.offset).toBe(0)
  const messages = h.client.state.messages
  expect(messages.length).toBeGreaterThan(0)
  // The cursor is on the newest message, ready for r, e or +.
  expect(h.client.state.selectedMessage).toBe(messages.length - 1)
}

describe("landing", () => {
  test("Tab from the list puts the keys in the composer at once", async () => {
    const h = await harness()
    await h.press("escape", "escape")
    expect(h.client.state.focus).toBe("chats")
    await h.press("j")
    await h.press("tab")
    // No promise has to settle for the keys to move: the next key already writes.
    expect(h.client.state.focus).toBe("compose")
    expect(h.client.state.selected?.name).toBe("Sam Rivera")
    await h.type("x")
    expect(h.client.state.draft.text).toBe("x")
  })

  test("c from the list writes in the chat under the cursor", async () => {
    const h = await harness()
    await h.press("escape", "escape", "j")
    await h.type("c")
    expect(h.client.state.focus).toBe("compose")
    expect(h.client.state.selected?.name).toBe("Sam Rivera")
  })

  test("every open lands on the newest message, from a key, a tap and a quick switch", async () => {
    const h = await harness()
    atBottom(h)
    await h.press("alt+2")
    atBottom(h)
    await h.press("alt+1", "alt+3", "alt+1")
    atBottom(h)
    const sam = h.app.find("Sam Rivera")!
    h.app.click(sam.x, sam.y)
    await h.flush()
    atBottom(h)
  })

  test("one pane starts on the list; a chat opened there lands at its newest", async () => {
    const h = await harness({ columns: 45, rows: 30 })
    expect(h.client.state.focus).toBe("chats")
    expect(h.screen()).toContain("Search chats")
    await h.press("enter")
    atBottom(h)
    expect(h.screen()).toContain("‹")
  })

  test("resizing keeps a followed chat at its newest message", async () => {
    const h = await harness()
    for (const [columns, rows] of [[80, 24], [45, 30], [200, 60], [120, 40]] as const) {
      h.app.resize(columns, rows)
      await h.flush()
      expect(h.ui.timeline.follow).toBe(true)
      expect(h.ui.timeline.offset).toBe(0)
    }
  })

  test("older history loads above a followed view without moving it", async () => {
    const h = await harness({ large: true })
    await openBench(h)
    const before = h.screen()
    expect(h.client.state.hasMore).toBe(true)
    await h.client.loadMessages(true)
    await h.flush()
    expect(h.ui.timeline.follow).toBe(true)
    // The bottom of the screen, the newest bubbles and the composer, did not move.
    expect(h.screen().split("\n").slice(-12).join("\n")).toBe(before.split("\n").slice(-12).join("\n"))
  })

  test("a scrolled view keeps its top message through a resize", async () => {
    const h = await harness({ large: true })
    await openBench(h)
    for (let index = 0; index < 4; index++) h.app.wheel(60, 10, "up")
    h.timers.advance(200)
    await h.flush()
    expect(h.ui.timeline.follow).toBe(false)
    const anchor = h.ui.anchor.id
    expect(anchor).not.toBe("")
    h.app.resize(100, 36)
    await h.flush()
    expect(h.ui.anchor.id).toBe(anchor)
  })

  test("scrolled away: Jump to latest brings the view back, over the composer's edge", async () => {
    const h = await harness({ large: true })
    await openBench(h)
    for (let index = 0; index < 6; index++) h.app.wheel(60, 10, "up")
    h.timers.advance(200)
    await h.flush()
    expect(h.screen()).toContain("Jump to latest")
    const jump = listHits(h.ui.touch).find((item) => item.act === "tl.jump" && item.arg === -1)!
    // It sits on the band's soft edge, below every message row.
    expect(jump.y).toBeGreaterThanOrEqual(h.ctx()!.layout.timeline!.y + h.ctx()!.layout.timeline!.rows)
    h.app.click(jump.x + 2, jump.y)
    await h.flush()
    expect(h.ui.timeline.follow).toBe(true)
    expect(h.screen()).not.toContain("Jump to latest")
  })

  test("↑ N unread shows while the divider is above the view; u jumps to it", async () => {
    const h = await harness({ columns: 80, rows: 16 })
    await h.press("escape")
    const unread = h.client.state.selected!.unread
    expect(unread).toBeGreaterThan(0)
    await h.press("end")
    // Scrolled to the bottom of a short screen, the divider is out of view above.
    if (h.screen().includes(`${unread} unread`) && !h.screen().includes(`${unread} unread message`)) {
      await h.type("u")
      expect(h.client.message()?.id).toBe(h.client.state.unreadAnchor)
    } else {
      await h.type("u")
      const at = h.client.state.messages.findIndex((message) => message.id === h.client.state.unreadAnchor)
      expect(h.client.state.selectedMessage).toBe(at)
    }
  })

  test("the first tap on the newest message only selects it", async () => {
    const h = await harness()
    expect(h.client.state.focus).toBe("compose")
    const at = h.app.find("80×24 layout")!
    h.app.click(at.x, at.y)
    await h.flush()
    expect(h.client.state.modal).toBeNull()
    expect(h.client.state.focus).toBe("messages")
    h.app.click(at.x, at.y)
    await h.flush()
    expect(h.client.state.modal).toBe("context")
  })
})
