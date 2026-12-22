import { clusterAt, clusterEnd, clusterWidth, paint, text, truncate, widthOf, type Frame, type Rect } from "tui"
import type { Client } from "../core/model.ts"
import { LINK } from "../core/format.ts"
import type { Glyphs } from "./glyphs.ts"
import type { Layout } from "./layout.ts"
import { BOTH, drawRound, isSide, LEFT, restyleRound, restyleSide, RIGHT, roundsOn } from "./round.ts"
import type { Ui } from "./state.ts"
import { BG, chipOver, TONE, type StyleSet } from "./tokens.ts"
import type { Seg } from "./cards.ts"

/** What every drawing and key function is given for one frame. */
export interface Ctx {
  client: Client
  ui: Ui
  frame: Frame
  s: StyleSet
  g: Glyphs
  layout: Layout
  /** Wall-clock milliseconds, from the Client's clock: what timestamps are compared with. */
  now: number
  redraw: () => void
  /** Quits the app, from Ctrl+Q or the quit dialog. */
  quit: () => void
}

// What a terminal that can't draw them gets instead: each symbol is one cell, as its stand-in.
const ASCII_STAND_INS: Record<string, string> = {
  "·": "-", "…": ".", "×": "x", "↑": "^", "↓": "v", "←": "<", "→": ">", "▕": "|", "─": "-", "━": "=", "│": "|", "✕": "x", "✓": "v",
  "•": "*", "∙": ".", "▎": "|", "▍": "|", "▌": "|", "▐": "|", "▗": " ", "▖": " ", "⌕": "/", "▾": "v", "›": ">", "‹": "<", "↪": ">",
  "↩": "<", "✎": "*", "★": "*", "⚲": "^", "⊘": "~", "●": "*", "○": "o", "█": "#", "░": ".", "▶": ">", "♪": "~", "◷": ".", "“": '"', "”": '"',
  "‘": "'", "’": "'", "–": "-", "—": "-", "⌖": "@", "☺": "@", "▤": "#", "◫": "#", "◈": "#", "≡": "=", "☑": "x", "☐": " ", "➤": ">", "■": "#", "⋯": ".", "►": ">", "▣": "x", "□": " ", "◎": "@", "⤷": ">", "⛭": "*", "«": "<", "⋮": ":", "☻": "@", "⊕": "+", "⊖": "-", "⤓": "v", "▦": "#", "▝": " ", "▘": " ", "╭": "+", "╮": "+", "╰": "+", "╯": "+", "▀": " ", "▄": " ", "▲": "!",
}
const ASCII_PATTERN = new RegExp(`[${Object.keys(ASCII_STAND_INS).join("").replace(/[\]\\^-]/g, "\\$&")}]`, "g")

/**
 * Joined emoji (ZWJ sequences) as their first emoji, for terminals that draw each part on its own:
 * the same width the layout measured, never a sequence spilling two cells past a bubble.
 */
export function splitEmoji(value: string) {
  return value.replace(/(\p{Extended_Pictographic}[\u{FE0F}\u{1F3FB}-\u{1F3FF}]?)(?:\u200D\p{Extended_Pictographic}[\u{FE0F}\u{1F3FB}-\u{1F3FF}]?)+/gu, "$1")
}

/** Text as this terminal can draw it: plain ASCII stand-ins, or joined emoji split. */
export function drawable(ctx: Pick<Ctx, "ui">, value: string) {
  let out = value
  if (ctx.ui.prefs.emoji === "split" && out.includes("\u200D")) out = splitEmoji(out)
  if (ctx.ui.prefs.ascii && /[^\x20-\x7e]/.test(out)) out = out.replace(ASCII_PATTERN, (char) => ASCII_STAND_INS[char] ?? char)
  return out
}

/** Writes text at a point, clipped to a rect's right edge; returns the column after it. */
export function put(ctx: Ctx, x: number, y: number, value: string, style: number, clip: Rect) {
  if (y < clip.y || y >= clip.y + clip.rows || x >= clip.x + clip.columns) return x
  return text(ctx.frame, x, y, drawable(ctx, value), style, clip)
}

/**
 * The two ends of a one-row capsule `columns` wide, in `surface` on `on`: round where corners are
 * images, half blocks elsewhere. `corners` keeps only the top or bottom ones round, for a capsule
 * on a band's soft edge, which its other half runs into.
 */
export function ends(ctx: Ctx, x: number, y: number, columns: number, surface: number, on: number, clip: Rect, corners = BOTH) {
  const { s, g } = ctx
  const right = x + columns - 1
  if (!drawRound(ctx, x, y, LEFT | corners, surface, on, clip)) put(ctx, x, y, g.capLeft, s.cap(surface, on), clip)
  if (!drawRound(ctx, right, y, RIGHT | corners, surface, on, clip)) put(ctx, right, y, g.capRight, s.cap(surface, on), clip)
}

// Fitted text, by the text itself: a row that needs an ellipsis builds it once, not every frame.
const fitted = new Map<string, { columns: number; ellipsis: string; out: string }>()

/** `value` in at most `columns` cells, ending in `ellipsis` when cut; kept for the next frame. */
export function fitText(value: string, columns: number, ellipsis = "…") {
  if (columns <= 0) return ""
  if (widthOf(value) <= columns) return value
  const known = fitted.get(value)
  if (known && known.columns === columns && known.ellipsis === ellipsis) return known.out
  if (fitted.size >= 1024) fitted.clear()
  const out = truncate(value, columns, ellipsis)
  fitted.set(value, { columns, ellipsis, out })
  return out
}

/** Puts `value` from `x` to at most `end` (exclusive), with an ellipsis when it doesn't fit. */
export function putFit(ctx: Ctx, x: number, y: number, value: string, style: number, clip: Rect, end = clip.x + clip.columns) {
  if (!value || x >= end) return x
  const room = end - x
  // One cell holds nothing but the ellipsis: better left empty.
  if (room < 2 && widthOf(value) > room) return x
  return put(ctx, x, y, fitText(value, room, ctx.g.ellipsis), style, clip)
}

/** The code point a kitty image placeholder cell starts with. */
const PLACEHOLDER = 0x10eeee
const CLUSTER = 0x80000000

/** Whether a cell is a kitty image placeholder: its colour is the image's id, never restyled. */
export function isPlaceholder(cells: Frame["cells"], at: number) {
  const value = cells.chars[at]!
  if (value === PLACEHOLDER) return true
  return value >= CLUSTER && cells.clusters[value - CLUSTER]?.codePointAt(0) === PLACEHOLDER
}

/**
 * Changes the style of every cell in a rect, keeping its text: a scrim, a shadow, a press. Image
 * placeholders and shader-packed cells keep theirs: their colours carry the picture. Where corners
 * are images they change with the cells beside them, as a bubble's half-block sides do.
 */
export function restyle(ctx: Ctx, rect: Rect, change: (id: number, amount?: number) => number, amount = 1) {
  const cells = ctx.frame.cells
  const table = ctx.frame.styles.foregrounds.length
  const round = roundsOn(ctx)
  const x0 = Math.max(0, rect.x)
  const y0 = Math.max(0, rect.y)
  const x1 = Math.min(cells.columns, rect.x + rect.columns)
  const y1 = Math.min(cells.rows, rect.y + rect.rows)
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const at = y * cells.columns + x
      const id = cells.styles[at]!
      if (id >= table) continue
      if (isPlaceholder(cells, at)) {
        if (round) restyleRound(ctx, at, change, amount)
        continue
      }
      cells.styles[at] = round && isSide(cells.chars[at]!) ? restyleSide(ctx, id, change, amount) : change(id, amount)
    }
  }
}

export function fill(ctx: Ctx, rect: Rect, style: number) {
  if (rect.columns > 0 && rect.rows > 0) paint(ctx.frame, rect, style)
}

/** Text drawn ending at `right`, exclusive; returns where it starts. */
export function putRight(ctx: Ctx, right: number, y: number, value: string, style: number, clip: Rect) {
  const width = widthOf(value)
  const x = Math.max(clip.x, right - width)
  put(ctx, x, y, value, style, { x: clip.x, y: clip.y, columns: right - clip.x, rows: clip.rows })
  return x
}

/** Styled segments on one row over a surface; links become OSC 8 links. Returns the column after. */
export function putSegs(ctx: Ctx, x: number, y: number, segs: readonly Seg[], surface: number, clip: Rect, extraFlags = 0) {
  let at = x
  const round = roundsOn(ctx)
  for (let index = 0; index < segs.length; index++) {
    const seg = segs[index]!
    if (!seg.text) continue
    const flags = seg.flags | extraFlags
    const on = seg.bg === undefined ? surface : seg.bg === BG.chip ? chipOver(surface) : seg.bg
    const style = seg.link ? ctx.s.link(on, flags & LINK ? TONE.info : seg.tone, flags & ~LINK, seg.link) : ctx.s.style(on, seg.tone, flags & ~LINK)
    const start = at
    at = put(ctx, at, y, seg.text, style, clip)
    if (round && seg.bg === BG.chip) {
      // A chip's padding is its round ends, but where a find hit or a cut splits it.
      if (seg.text.startsWith(" ") && segs[index - 1]?.bg === undefined) drawRound(ctx, start, y, LEFT | BOTH, on, surface, clip)
      if (seg.text.endsWith(" ") && at - start > 1 && segs[index + 1]?.bg === undefined) drawRound(ctx, at - 1, y, RIGHT | BOTH, on, surface, clip)
    }
    if (at >= clip.x + clip.columns) break
  }
  return at
}

export function segsWidth(segs: readonly Seg[]) {
  let width = 0
  for (const seg of segs) width += widthOf(seg.text)
  return width
}

/** Cuts segments to `width` columns, with an ellipsis when cut. */
export function cutSegs(segs: readonly Seg[], width: number, ellipsis = "…"): Seg[] {
  if (segsWidth(segs) <= width) return segs.slice()
  const out: Seg[] = []
  let room = Math.max(0, width - widthOf(ellipsis))
  for (const seg of segs) {
    if (room <= 0) break
    let index = 0
    let taken = ""
    while (index < seg.text.length) {
      const packed = clusterAt(seg.text, index)
      const cells = clusterWidth(packed)
      if (cells > room) {
        room = 0
        break
      }
      room -= cells
      taken += seg.text.slice(index, clusterEnd(packed))
      index = clusterEnd(packed)
    }
    if (taken) out.push({ ...seg, text: taken })
  }
  const last = out[out.length - 1]
  out.push({ text: ellipsis, tone: last?.tone ?? 1, flags: 0 })
  return out
}

/** Centre column for text of `width` in a rect. */
export const centred = (rect: Rect, width: number) => rect.x + Math.max(0, Math.floor((rect.columns - width) / 2))
