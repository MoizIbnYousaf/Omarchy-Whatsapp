// Hostile input against the new chrome: escape sequences and control bytes in
// notices, names and pastes; text far too long for a toast, a review or a
// find; wide, joined and right-to-left characters; terminal replies that are
// not colours; a screen shrunk under an open sheet. Nothing may draw outside
// its cell, leak a sequence to the terminal, or throw. Synthetic data only.
import { widthOf } from "tui"
import { listHits } from "../../src/ui/touch.ts"
import { describe, expect, test } from "../expect.ts"
import { harness, type Harness } from "../harness.ts"

const SIZES = [[45, 30], [80, 24], [151, 56]] as const

function fits(h: Harness, columns: number) {
  for (const line of h.app.screen()) expect(widthOf(line)).toBeLessThanOrEqual(columns)
  // Nothing the terminal would read as a command reaches the screen.
  expect(h.screen()).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f\x9b]/)
}

const ATTACK = "\x1b]52;c;cGF5bG9hZA==\x07\x1b[2J\x1b]8;;https://example.invalid\x07link\x1b]8;;\x07\x9b31m\x07\x08"

describe("hostile input", () => {
  for (const [columns, rows] of SIZES) {
    test(`a notice with sequences and control bytes becomes plain text in its toast, at ${columns}x${rows}`, async () => {
      const h = await harness({ columns, rows })
      h.client.notice(`Synthetic ${ATTACK} done`, true)
      await h.flush()
      fits(h, columns)
      expect(h.screen()).toContain("Synthetic")
      const open = listHits(h.ui.touch).find((item) => item.act === "toast.open")!
      h.app.click(open.x + 1, open.y)
      await h.flush()
      expect(h.client.state.modal).toBe("notice")
      fits(h, columns)
    })

    test(`a notice far too long stays two lines in its toast and scrolls in its sheet, at ${columns}x${rows}`, async () => {
      const h = await harness({ columns, rows })
      h.client.notice(Array.from({ length: 120 }, (_, index) => `word${index}`).join(" "))
      await h.flush()
      fits(h, columns)
      const open = listHits(h.ui.touch).find((item) => item.act === "toast.open")!
      expect(open.rows).toBeLessThanOrEqual(2)
      h.app.click(open.x + 1, open.y)
      await h.flush()
      // Notices are capped; the sheet scrolls to the end of what was kept.
      const last = h.client.state.notice.split(" ").pop()!
      await h.press("pagedown", "pagedown", "pagedown")
      expect(h.screen()).toContain(last)
      fits(h, columns)
    })

    test(`a review of a huge draft in mixed scripts keeps to its sheet, at ${columns}x${rows}`, async () => {
      const h = await harness({ columns, rows })
      if (columns < 80) await h.press("enter")
      const draft = `${"שלום עולם مرحبا 👩‍💻 中文 ".repeat(200)}end`
      h.app.input(`\x1b[200~${draft}\x1b[201~`)
      await h.flush()
      await h.press("enter")
      expect(h.client.state.modal).toBe("confirm")
      fits(h, columns)
      const box = h.ui.dialogBox!
      expect(box.y + box.rows).toBeLessThanOrEqual(rows)
      // Longer than the sheet can show: it says how much more there is.
      expect(h.screen()).toContain("more line")
      // Send stays reachable however long the message is.
      expect(listHits(h.ui.touch).some((item) => item.act === "dialog.key" && item.text === "enter")).toBe(true)
    })
  }

  test("a chat name with sequences and joined emoji is shown plain in the review", async () => {
    const h = await harness({ columns: 80, rows: 24 })
    const chat = h.client.state.selected!
    h.client.set({ selected: { ...chat, name: `Lab${ATTACK} 👩‍👩‍👧‍👦 ${"x".repeat(200)}` } })
    await h.type("Synthetic hello")
    await h.press("enter")
    fits(h, 80)
  })

  test("pasting control bytes into the palette's field leaves no control byte in it", async () => {
    const h = await harness({ columns: 100, rows: 30 })
    await h.press("ctrl+p")
    h.app.input(`\x1b[200~quit${ATTACK}\x1b[201~`)
    await h.flush()
    expect(h.ui.field.value).not.toMatch(/[\x00-\x1f\x7f\x9b]/)
    fits(h, 100)
  })

  test("find takes a long query of combining marks and emoji without stalling or drawing outside the bar", async () => {
    const h = await harness({ columns: 80, rows: 24 })
    await h.press("ctrl+f")
    await h.type(`${"é".normalize("NFD").repeat(60)}👩‍💻${"ﷺ".repeat(20)}`)
    expect(h.screen()).toContain("no match")
    fits(h, 80)
  })

  test("terminal replies that aren't colours are consumed and change nothing", async () => {
    const h = await harness({ columns: 80, rows: 24 })
    const before = h.screen()
    for (const reply of ["\x1b]11;rgb:zzzz/0000/0000\x07", `\x1b]11;${"f".repeat(300)}\x07`, "\x1b]52;c;aGVsbG8=\x07", "\x1b]4;99;#ffffff\x1b\\", "\x1b]10;?\x07"]) {
      h.app.input(reply)
      await h.flush()
    }
    expect(h.screen()).toBe(before)
    expect(h.client.state.modal).toBe(null)
  })

  test("a screen shrunk under an open sheet says so, and the sheet comes back when it grows", async () => {
    const h = await harness({ columns: 120, rows: 36 })
    await h.press("ctrl+p")
    for (const [columns, rows] of [[30, 10], [12, 4], [45, 30], [200, 60]] as const) {
      h.app.resize(columns, rows)
      await h.flush()
      fits(h, columns)
    }
    expect(h.client.state.modal).toBe("commands")
    expect(h.screen()).toContain("Commands")
  })
})
