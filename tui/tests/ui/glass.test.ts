// Glass: every dialog is a sheet sized to what it shows, placed by the screen
// (a frosted card on a wide one, a bottom sheet with a grabber on a phone),
// with buttons that say what they do and a scrim that closes it where Esc
// safely would. Synthetic demo only; nothing reaches WhatsApp.
import { createStyles } from "tui"
import { fallback } from "../../src/core/theme.ts"
import { buttons, capsule } from "../../src/ui/glass.ts"
import { BG, createStyleSet, TONE } from "../../src/ui/tokens.ts"
import { listHits } from "../../src/ui/touch.ts"
import { describe, expect, test } from "../expect.ts"
import { harness, type Harness } from "../harness.ts"

const sgr = (code: number, x: number, y: number, end: "M" | "m") => `\x1b[<${code};${x + 1};${y + 1}${end}`

function hits(h: Harness, act: string) {
  return listHits(h.ui.touch).filter((item) => item.act === act)
}

describe("sheets", () => {
  test("a wide screen gets a card: rounded corners, a shadow, a third of the way down", async () => {
    const h = await harness({ columns: 151, rows: 56 })
    await h.press("ctrl+p")
    const box = h.ui.dialogBox!
    const lines = h.app.screen()
    expect(lines[box.y]![box.x]).toBe("╭")
    expect(lines[box.y]![box.x + box.columns - 1]).toBe("╮")
    expect(lines[box.y + box.rows - 1]![box.x]).toBe("╰")
    expect(box.x).toBeGreaterThan(0)
    expect(box.y).toBeLessThan(56 / 2)
    // The shadow: the column right of the card is darker than the screen there was.
    expect(h.app.cell(box.x + box.columns, box.y + 2).bg).not.toBe(h.app.cell(box.x - 2, box.y + 2).bg)
  })

  test("a phone gets a bottom sheet with a grabber; a scrim tap closes it", async () => {
    const h = await harness({ columns: 45, rows: 30 })
    await h.press("ctrl+p")
    const box = h.ui.dialogBox!
    expect(box.y + box.rows).toBe(30)
    expect(box.columns).toBe(45)
    expect(h.app.screen()[box.y]).toContain("──")
    expect(h.ui.touch.areas.slice(0, h.ui.touch.areaCount ?? h.ui.touch.areas.length).some((area) => area.kind === "sheet")).toBe(true)
    h.app.click(5, 1)
    await h.flush()
    expect(h.client.state.modal).toBe(null)
  })

  test("the review is a bottom sheet on a phone too, and never shows a chat's identity", async () => {
    for (const [columns, rows] of [[45, 30], [151, 56]] as const) {
      const h = await harness({ columns, rows })
      // One pane starts on the chat list: Enter opens the chat, ready to write.
      if (columns < 80) await h.press("enter")
      await h.type("Synthetic hello")
      await h.press("enter")
      expect(h.client.state.modal).toBe("confirm")
      const screen = h.screen()
      expect(screen).toContain("Omarchy Lab")
      expect(screen).not.toContain("@g.us")
      expect(screen).not.toContain("@s.whatsapp.net")
      if (columns < 80) expect(h.ui.dialogBox!.y + h.ui.dialogBox!.rows).toBe(rows)
    }
  })

  test("a drag down the grabber closes a bottom sheet", async () => {
    const h = await harness({ columns: 45, rows: 30 })
    await h.press("ctrl+p")
    const box = h.ui.dialogBox!
    const x = box.x + Math.floor(box.columns / 2)
    h.app.input(sgr(0, x, box.y, "M"))
    for (let step = 1; step <= 4; step++) {
      h.app.input(sgr(32, x, box.y + step, "M"))
      h.timers.advance(20)
    }
    h.app.input(sgr(0, x, box.y + 4, "m"))
    h.timers.advance(20)
    await h.flush()
    expect(h.client.state.modal).toBe(null)
  })

  test("a sheet sizes to its content: one palette result is a short sheet", async () => {
    const h = await harness({ columns: 120, rows: 40 })
    await h.press("ctrl+p")
    const tall = h.ui.dialogBox!.rows
    await h.type("quit")
    h.timers.advance(500)
    h.app.advance(500)
    await h.flush()
    const short = h.ui.dialogBox!.rows
    expect(short).toBeLessThan(tall)
    // The title, the field, the scopes and a row or two, with the edges.
    expect(short).toBeLessThanOrEqual(9)
  })
})

describe("the palette", () => {
  test("its counter counts only rows you can choose, never headers", async () => {
    const h = await harness({ columns: 120, rows: 40 })
    await h.press("ctrl+p")
    const items = h.client.state.modal === "commands" ? h.app.screen().join("\n") : ""
    const match = /(\d+)\/(\d+)/.exec(items)!
    expect(match[1]).toBe("1")
    // The highlight starts on the first command, past the GO header.
    expect(h.ui.list.index).toBe(1)
    await h.press("up")
    expect(h.ui.list.index).toBe(1)
  })

  test("scopes: Tab steps All, Chat, Message, Keys; a tap picks one; F1 opens Keys", async () => {
    const h = await harness({ columns: 120, rows: 40 })
    await h.press("ctrl+p")
    expect(h.ui.palette.view).toBe("all")
    await h.press("tab")
    expect(h.ui.palette.view).toBe("chat")
    await h.press("tab", "tab")
    expect(h.ui.palette.view).toBe("keys")
    expect(h.screen()).toContain("Keys")
    const scope = hits(h, "sheet.scope").find((item) => item.arg === 2)!
    h.app.click(scope.x + 1, scope.y)
    await h.flush()
    expect(h.ui.palette.view).toBe("message")
    await h.press("escape", "f1")
    expect(h.client.state.modal).toBe("help")
    expect(h.ui.palette.view).toBe("keys")
  })

  test("key names show beside commands only on screens 80 columns or wider", async () => {
    const wide = await harness({ columns: 120, rows: 40 })
    await wide.press("ctrl+p")
    expect(wide.screen()).toContain("Ctrl+K")
    const narrow = await harness({ columns: 60, rows: 30 })
    await narrow.press("ctrl+p")
    expect(narrow.screen()).toContain("Find a chat")
    expect(narrow.screen()).not.toContain("Ctrl+K")
  })

  test("on a phone with room, rows are two tall and each is a finger's target", async () => {
    const h = await harness({ columns: 45, rows: 30 })
    await h.press("ctrl+p")
    const rows = hits(h, "dialog.row")
    expect(rows.length).toBeGreaterThan(2)
    for (const row of rows) expect(row.rows).toBe(2)
  })
})

describe("buttons", () => {
  test("footers are words; the primary is right of the rest, at least two cells apart, each hit at least three wide", async () => {
    const h = await harness({ columns: 100, rows: 30 })
    await h.type("Synthetic hello")
    await h.press("enter")
    const keys = hits(h, "dialog.key")
    const edit = keys.find((item) => item.text === "escape")!
    const send = keys.find((item) => item.text === "enter")!
    expect(send.x).toBeGreaterThanOrEqual(edit.x + edit.columns + 2)
    for (const item of keys) expect(item.columns).toBeGreaterThanOrEqual(3)
    expect(h.screen()).toContain("Edit")
    expect(h.screen()).toContain("Send")
    // 100 columns: the key names follow, quietly.
    expect(h.screen()).toContain("Enter")
  })

  test("in ASCII and without colour, a capsule is [label]", async () => {
    const h = await harness({ columns: 100, rows: 30, env: { OMAWHATSAPP_ASCII: "1" } })
    await h.type("Synthetic hello")
    await h.press("enter")
    expect(h.screen()).toContain("[Send]")
    // The sheet's chrome is printable ASCII; messages keep the characters they were written in.
    const box = h.ui.dialogBox!
    const lines = h.app.screen().slice(box.y, box.y + box.rows).map((line) => line.slice(box.x, box.x + box.columns))
    for (const line of lines) expect(line).toMatch(/^[\x20-\x7e]*$/)
  })

  test("a row of buttons on a two-row rect sits on its lower row, its hits both rows tall", async () => {
    const h = await harness({ columns: 100, rows: 30 })
    const ctx = h.ctx()!
    const before = h.ui.touch.count
    buttons(ctx, { x: 2, y: 10, columns: 40, rows: 2 }, [{ label: "One", act: "ui.one" }, { label: "Two", act: "ui.two", primary: true }], "spread")
    const added = h.ui.touch.hits.slice(before, h.ui.touch.count)
    expect(added.map((item) => item.rows)).toEqual([2, 2])
    expect(ctx.frame.cells.chars[11 * ctx.frame.cells.columns + 3]).toBe("O".charCodeAt(0))
    // The capsule returns the column after it.
    expect(capsule(ctx, 0, 0, "Hi", { fill: BG.chip, tone: TONE.fg, on: BG.app }, { x: 0, y: 0, columns: 10, rows: 1 })).toBe(4)
  })
})

describe("frost", () => {
  test("in true colour a card lets what is under it through; in 256 colours it is solid", async () => {
    const styles = createStyles()
    const s = createStyleSet(styles, fallback, "truecolor")
    const sheet = s.style(BG.sheet, TONE.fg)
    const one = s.frost(sheet, s.style(BG.app, TONE.fg))
    const two = s.frost(sheet, s.style(BG.accentFill, TONE.fg))
    expect(styles.backgrounds[one]).not.toBe(styles.backgrounds[two])
    const h = await harness({ columns: 120, rows: 36, colors: "256" })
    await h.press("ctrl+p")
    const box = h.ui.dialogBox!
    const inside = new Set<unknown>()
    for (let y = box.y + 4; y < box.y + box.rows - 1; y++) inside.add(h.app.cell(box.x + box.columns - 2, y).bg)
    expect(inside.size).toBe(1)
  })
})
