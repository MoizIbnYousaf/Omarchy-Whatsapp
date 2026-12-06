// Motion: sheets rise behind a veil, toasts rise and go, a pressed control's
// tint fades after the finger lifts; everything is shorter on a phone over
// Rex and instant under reduced motion. Synthetic demo only.
import { durationFor, MOTION } from "../../src/ui/look.ts"
import { createUi, prefsFrom } from "../../src/ui/state.ts"
import { listHits } from "../../src/ui/touch.ts"
import { describe, expect, test } from "../expect.ts"
import { FakeTimers, harness, type Harness } from "../harness.ts"

const MOVING = { OMAWHATSAPP_REDUCE_MOTION: "0" }

const sgr = (code: number, x: number, y: number, end: "M" | "m") => `\x1b[<${code};${x + 1};${y + 1}${end}`

/** Lets `ms` pass, a frame at a time. */
async function frames(h: Harness, ms: number) {
  for (let at = 0; at < ms; at += 16) {
    h.timers.advance(16)
    h.app.advance(16)
    await h.flush()
  }
}

describe("motion", () => {
  test("NO_COLOR takes the colour away, not the motion", () => {
    expect(prefsFrom({ NO_COLOR: "1" }).reduceMotion).toBe(false)
    expect(prefsFrom({ OMAWHATSAPP_REDUCE_MOTION: "1" }).reduceMotion).toBe(true)
  })

  test("a transition is at most 120 ms on a phone over Rex, and nothing under reduced motion", () => {
    const rex = createUi(prefsFrom({ TERM_PROGRAM: "rex" }), new FakeTimers())
    expect(durationFor(rex, MOTION.veil, "mobile")).toBe(120)
    expect(durationFor(rex, MOTION.flash, "narrow")).toBe(120)
    expect(durationFor(rex, MOTION.veil, "wide")).toBe(MOTION.veil)
    const plain = createUi(prefsFrom({}), new FakeTimers())
    expect(durationFor(plain, MOTION.flash, "mobile")).toBe(MOTION.flash)
    const still = createUi(prefsFrom({ OMAWHATSAPP_REDUCE_MOTION: "1" }), new FakeTimers())
    expect(durationFor(still, MOTION.veil, "wide")).toBe(0)
  })

  test("a sheet's veil fades in and its card grows, then rests", async () => {
    const h = await harness({ columns: 120, rows: 36, env: MOVING })
    await h.press("ctrl+p")
    expect(h.ui.sheet.kind).toBe("commands")
    const veil = h.ui.sheet.veil.value
    expect(veil).toBeLessThan(1)
    await frames(h, 400)
    expect(h.ui.sheet.veil.value).toBe(1)
    await h.press("escape")
    expect(h.ui.sheet.kind).toBe("")
  })

  test("under reduced motion a sheet is there at once", async () => {
    const h = await harness({ columns: 120, rows: 36 })
    await h.press("ctrl+p")
    expect(h.ui.sheet.veil.value).toBe(1)
    expect(h.ui.sheet.rise.value).toBe(1)
  })

  test("a pressed control's tint fades after the finger lifts", async () => {
    const h = await harness({ columns: 120, rows: 36, env: MOVING })
    await frames(h, 400)
    // The chat list's "All" view, already on: a press that changes nothing else.
    const tab = listHits(h.ui.touch).find((item) => item.act === "rail.tab" && item.arg === 0)!
    const x = tab.x + 1
    const y = tab.y
    const plain = h.app.cell(x, y).bg
    h.app.input(sgr(0, x, y, "M"))
    await h.flush()
    expect(h.app.cell(x, y).bg).not.toBe(plain)
    h.app.input(sgr(0, x, y, "m"))
    await h.flush()
    // Just let go: still tinted, fading.
    expect(h.ui.released.on).toBe(true)
    await frames(h, MOTION.press + 50)
    expect(h.ui.released.on).toBe(false)
    expect(h.app.cell(x, y).bg).toBe(plain)
  })
})

describe("toasts", () => {
  test("news rises, then goes after four seconds", async () => {
    const h = await harness({ columns: 120, rows: 36, env: MOVING })
    await frames(h, 4200)
    h.client.notice("Synthetic news for the toast")
    await h.flush()
    // It starts below the screen's edge and rises into view.
    expect(h.ui.toast.rise.value).toBeLessThan(1)
    await frames(h, 300)
    expect(h.ui.toast.rise.value).toBeGreaterThan(0.95)
    expect(h.screen()).toContain("Synthetic news for the toast")
    await frames(h, 4000)
    expect(h.screen()).not.toContain("Synthetic news for the toast")
  })

  test("an error stays until it is dismissed with its ×", async () => {
    const h = await harness({ columns: 120, rows: 36 })
    h.client.notice("Synthetic failure", true)
    await h.flush()
    h.timers.advance(10_000)
    await h.flush()
    expect(h.screen()).toContain("✕ Synthetic failure")
    const close = listHits(h.ui.touch).find((item) => item.act === "toast.close")!
    h.app.click(close.x + 1, close.y)
    await h.flush()
    expect(h.screen()).not.toContain("Synthetic failure")
  })

  test("a tap on a toast opens its notice whole, in a sheet", async () => {
    const h = await harness({ columns: 60, rows: 24 })
    h.client.notice("A synthetic notice long enough that a toast on a narrow screen has to cut it short, so the rest is a tap away in the sheet")
    await h.flush()
    const open = listHits(h.ui.touch).find((item) => item.act === "toast.open")!
    h.app.click(open.x + 2, open.y)
    await h.flush()
    expect(h.client.state.modal).toBe("notice")
    expect(h.screen()).toContain("in the sheet")
  })

  test("a key sequence waiting for its next key shows as a toast", async () => {
    const h = await harness({ columns: 120, rows: 36 })
    await h.press("escape", "g")
    expect(h.ui.chord.pending).not.toBe("")
    expect(h.screen()).toContain(`${h.ui.chord.pending}…`)
  })
})
