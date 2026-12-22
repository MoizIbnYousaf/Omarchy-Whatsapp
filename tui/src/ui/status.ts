import { widthOf, type Rect } from "tui"
import { BOLD, formatLines, wrapRuns } from "../core/format.ts"
import { clip } from "../core/text.ts"
import { fill, put, type Ctx } from "./ctx.ts"
import { durationFor, move, tierOf } from "./look.ts"
import { onAct } from "./pointer.ts"
import { BOTTOM, roundsOn, TOP } from "./round.ts"
import { roundedRow } from "./shapes.ts"
import { BG, TONE } from "./tokens.ts"
import { hit, type Hit } from "./touch.ts"

// What happened floats as a toast: a glass capsule over the composer band's
// soft edge (or the foot of the list) that rises, says it in at most two
// lines and goes after four seconds; an error, or a write whose outcome is
// uncertain, stays until it is read or dismissed. There is no status line.

/** How long news stays up. */
const TOAST_MS = 4000

/** The widest a toast grows, in columns. */
const TOAST_WIDTH = 64

/** Whether the current notice stays until it is read: an error, or a write whose outcome is uncertain. */
function persists(ctx: Ctx) {
  const state = ctx.client.state
  return state.error || state.uncertain
}

/** What the toast says now: a key sequence waiting for its next key, or the fresh notice; "" for none. */
function toastText(ctx: Ctx) {
  const { ui, client, g } = ctx
  const state = client.state
  if (ui.chord.pending) {
    return `${ui.chord.pending}${g.ellipsis}`
  }
  if (!state.notice || ui.toast.hidden === state.noticeAt) {
    return ""
  }
  return persists(ctx) || ctx.now - state.noticeAt < TOAST_MS ? state.notice : ""
}

// The toast's lines, reused: at most two.
const lines: string[] = ["", ""]

/** Wraps `text` into at most two lines of `width`, the second cut with an ellipsis; returns how many. */
function wrapToast(ctx: Ctx, text: string, width: number) {
  const runs = wrapRuns(formatLines(text), Math.max(1, width))
  let count = 0
  for (let index = 0; index < runs.length && count < 2; index++) {
    let line = ""
    for (const run of runs[index]!) {
      line += run.text
    }
    if (count === 1 && runs.length > 2) {
      // What doesn't fit in two lines: cut, with the rest a tap away in the notice sheet.
      for (let rest = index + 1; rest < runs.length; rest++) {
        line += " "
        for (const run of runs[rest]!) {
          line += run.text
        }
      }
      line = clip(line, width)
    }
    lines[count++] = line
  }
  return count
}

// Where the toast was last measured: its left column and width.
let toastX = 0
let toastColumns = 0

/** Lays the toast out centred in `rect`: its lines, left column and width; 0 when there is none to show. */
function measureToast(ctx: Ctx, rect: Rect) {
  const text = toastText(ctx)
  if (!text || rect.columns < 12) {
    return 0
  }
  const closable = !ctx.ui.chord.pending
  const width = Math.min(TOAST_WIDTH, rect.columns)
  // Caps, the glyph and its space, a space before the close button and the button itself.
  const room = width - 2 - 2 - (closable ? 3 : 1)
  const count = wrapToast(ctx, text, room)
  let widest = 0
  for (let index = 0; index < count; index++) {
    widest = Math.max(widest, widthOf(lines[index]!))
  }
  toastColumns = Math.min(width, widest + 2 + 2 + (closable ? 3 : 1))
  toastX = rect.x + Math.floor((rect.columns - toastColumns) / 2)
  return count
}

/**
 * The toast: a glass capsule centred over `rect`'s row, its tone's glyph first, rising on a
 * spring and wrapping to at most two lines upward. A tap opens the notice whole in a sheet;
 * its × dismisses it. A pending key sequence shows the same way, with nothing to tap. `foot` is
 * what a second line's round corners lie on, where that differs from `on`.
 */
function drawToast(ctx: Ctx, rect: Rect, on: number = BG.app, foot = on) {
  const { s, ui, g, client } = ctx
  const state = client.state
  const toast = ui.toast
  const text = toastText(ctx)
  const pending = !!ui.chord.pending
  // Which toast this is: a pending sequence is its own, apart from every notice.
  const key = text ? (pending ? -1 : state.noticeAt) : 0
  if (key !== toast.at) {
    toast.at = key
    if (key) {
      const ms = durationFor(ui, 1, tierOf(ctx.layout.screen.columns))
      toast.rise.set(ms ? 0 : 1)
      move(ui, toast.rise, 1)
      if (!pending && !persists(ctx)) {
        // Gone after its four seconds: one redraw then, never a frame each.
        ui.timers.setTimeout(ctx.redraw, Math.max(1, state.noticeAt + TOAST_MS - ctx.now + 1))
      }
    }
  }
  if (!text) {
    return
  }
  const rise = toast.rise.update(ctx.frame)
  const tone = pending ? TONE.accent : state.error ? TONE.danger : state.uncertain ? TONE.warning : TONE.accent
  const glyph = pending ? g.noteInfo : state.error ? g.noteError : state.uncertain ? g.noteWarn : g.noteInfo
  const closable = !pending
  const count = measureToast(ctx, rect)
  const x = toastX
  const columns = toastColumns
  const bottom = rect.y + rect.rows - 1
  // Rising from below the screen's edge: rows under the edge aren't drawn.
  const drop = Math.round((1 - rise) * (count + 1))
  const top = bottom - count + 1 + drop
  const body = s.style(BG.toast, TONE.fg)
  const caps = s.gutters === "caps" && !ui.prefs.ascii
  const screen = ctx.layout.screen
  for (let row = 0; row < count; row++) {
    const y = top + row
    if (y < screen.y || y >= screen.y + screen.rows) {
      continue
    }
    const line = { x, y, columns, rows: 1 }
    fill(ctx, line, body)
    if (caps && roundsOn(ctx)) {
      const corners = (row === 0 ? TOP : 0) | (row === count - 1 ? BOTTOM : 0)
      roundedRow(ctx, x, y, columns, corners, corners, BG.toast, corners === BOTTOM ? foot : on, line)
    } else if (caps) {
      put(ctx, x, y, g.capLeft, s.cap(BG.toast, on), line)
      put(ctx, x + columns - 1, y, g.capRight, s.cap(BG.toast, on), line)
    }
    if (row === 0) {
      put(ctx, x + 1, y, glyph, s.style(BG.toast, tone, BOLD), line)
    }
    put(ctx, x + 3, y, lines[row]!, s.style(BG.toast, TONE.fg, row === 0 && state.error && !pending ? BOLD : 0), line)
  }
  if (!closable) {
    return
  }
  const visible = Math.max(0, Math.min(count, screen.y + screen.rows - top))
  if (!visible) {
    return
  }
  const cx = x + columns - 3
  put(ctx, cx, top, g.close, s.style(BG.toast, TONE.dim, BOLD), { x, y: top, columns, rows: 1 })
  hit(ui.touch, x, top, columns - 4, visible, "toast.open")
  hit(ui.touch, cx - 1, top, 3, visible, "toast.close")
}

onAct("toast.", (ctx: Ctx, item: Hit) => {
  const { client, ui } = ctx
  const state = client.state
  if (item.act === "toast.open") {
    if (state.notice) {
      client.openModal("notice")
    }
  } else if (item.act === "toast.close") {
    ui.toast.hidden = state.noticeAt
  }
  ctx.redraw()
})

export { drawToast, TOAST_MS }
