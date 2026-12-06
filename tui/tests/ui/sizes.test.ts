// Every size from the smallest the app draws to a wide desktop: nothing
// overflows, one pane below 80 columns, no key names and no full-height
// divider anywhere, and the too-small screen says what is needed.
import { widthOf } from "tui"
import { openSettings } from "../../src/ui/settings.ts"
import { describe, expect, test } from "../expect.ts"
import { harness, type Harness } from "../harness.ts"

const SIZES: [number, number][] = [[40, 12], [45, 30], [50, 30], [59, 20], [60, 20], [79, 24], [80, 24], [111, 30], [112, 30], [120, 40], [159, 40], [160, 40], [200, 60], [240, 70]]

function fits(h: Harness, columns: number, rows: number) {
  const lines = h.screen().split("\n")
  expect(lines).toHaveLength(rows)
  for (const line of lines) expect(widthOf(line)).toBeLessThanOrEqual(columns)
}

/** What a screen must never show: key names below 80 columns, or a pane divider. */
function clean(h: Harness, columns: number) {
  const screen = h.screen()
  // A sheet has its own frame; the screen behind it has no pane divider.
  if (!h.client.state.modal) expect(screen).not.toContain("│")
  if (columns < 80) expect(screen).not.toMatch(/\b(F\d{1,2}|Ctrl\+[A-Z])\b/)
}

describe("sizes", () => {
  for (const [columns, rows] of SIZES) {
    test(`${columns}×${rows}: the chat, its menus and settings fit`, async () => {
      const h = await harness({ columns, rows })
      const one = columns < 80
      fits(h, columns, rows)
      clean(h, columns)
      if (one) {
        // One pane: the list first, the chat after Enter, with the way back.
        expect(h.screen()).toContain("Search chats")
        await h.press("enter")
        expect(h.screen()).toContain("‹")
        expect(h.screen()).not.toContain("Search chats")
      } else {
        expect(h.screen()).toContain("Search chats")
        expect(h.screen()).toContain("Message Omarchy Lab")
      }
      fits(h, columns, rows)
      clean(h, columns)
      await h.press("f4")
      fits(h, columns, rows)
      await h.press("escape", "escape")
      openSettings(h.ctx()!)
      await h.flush()
      expect(h.client.state.modal).toBe("settings")
      fits(h, columns, rows)
      clean(h, columns)
    })
  }

  test("below 40×12 the screen asks to be larger, and says by how much", async () => {
    for (const [columns, rows] of [[39, 12], [40, 11], [30, 10]] as const) {
      const h = await harness({ columns, rows })
      expect(h.screen()).toContain("Make the terminal larger")
      expect(h.screen()).toContain(`${columns}×${rows}`)
      expect(h.screen()).toContain("needs 40×12")
      fits(h, columns, rows)
    }
  })

  test("the reading column stays at most 120 wide and centred", async () => {
    const h = await harness({ columns: 240, rows: 70 })
    const layout = h.ctx()!.layout
    expect(layout.timeline!.columns).toBe(120)
    expect(layout.composer!.columns).toBe(120)
    const left = layout.timeline!.x - layout.conversation!.x
    const right = layout.conversation!.x + layout.conversation!.columns - (layout.timeline!.x + layout.timeline!.columns)
    expect(Math.abs(left - right)).toBeLessThanOrEqual(1)
  })

  test("the details open beside the chat from 160 columns, by themselves", async () => {
    const wide = await harness({ columns: 160, rows: 40 })
    expect(wide.ctx()!.layout.detailsMode).toBe("beside")
    const desktop = await harness({ columns: 159, rows: 40 })
    expect(desktop.ctx()!.layout.detailsMode).toBe("")
    await desktop.press("f4")
    expect(desktop.ctx()!.layout.detailsMode).toBe("side")
    // A tap on the veil beside the side sheet closes it.
    desktop.app.click(2, 20)
    await desktop.flush()
    expect(desktop.ui.drawer.open).toBe(false)
  })
})
