import { widthOf, type Rect } from "tui"
import type { Chat } from "../core/model.ts"
import { hash, initials } from "../core/text.ts"
import { fill, put, type Ctx } from "./ctx.ts"
import { drawAvatar } from "./images.ts"
import { BOTTOM, drawRound, drawRoundRgb, LEFT, RIGHT, roundsOn, SHORT, SMALL, TOP } from "./round.ts"
import { BG, TONE } from "./tokens.ts"
import { hit, type Act } from "./touch.ts"

// The shapes the chat list, the header, the bubbles and the composer share:
// a block with rounded half-block corners, a contact's avatar tile, and an
// icon button. Each draws straight into the frame and allocates nothing.

/** A chat's identity colour: the same everywhere it shows, from its account and address. */
function avatarTone(ctx: Ctx, chat: Chat) {
  return TONE.sender + (hash(chat.account + chat.jid) % Math.max(1, ctx.s.tokens.senders.length))
}

const isGroupChat = (chat: Chat) => chat.kind === "group" || chat.jid.endsWith("@g.us")

/**
 * A rect filled with `surface`, its corners rounded with quadrant blocks onto `on`: ▗ ▖ on the top
 * row, ▐ ▌ between, ▝ ▘ on the bottom row, and ▐ ▌ alone for a single row. `square` keeps the
 * bottom-left or bottom-right corner square, as a bubble's last in a run. The caps take the rect's
 * first and last columns; the fill is what's between them. Where corners are images the fill takes
 * those columns too, and its corners are truly round.
 */
function roundedBlock(ctx: Ctx, rect: Rect, surface: number, on: number, clip: Rect, square: "" | "left" | "right" = "", edge = -1) {
  const { s, g, ui } = ctx
  if (rect.columns < 2 || rect.rows < 1) {
    return
  }
  const inner = { x: rect.x + 1, y: rect.y, columns: rect.columns - 2, rows: rect.rows }
  clipFill(ctx, inner, clip, s.style(surface, TONE.fg))
  const right = rect.x + rect.columns - 1
  const last = rect.y + rect.rows - 1
  if (ui.prefs.ascii || s.gutters === "line") {
    for (let y = rect.y; y <= last; y++) {
      put(ctx, rect.x, y, g.gutter, s.style(on, edge >= 0 ? edge : TONE.hairline), clip)
    }
    return
  }
  if (s.gutters !== "caps") {
    // Sixteen colours: no shades for the caps; the fill reaches the rect's edges.
    for (let y = rect.y; y <= last; y++) {
      put(ctx, rect.x, y, " ", s.style(surface, TONE.fg), clip)
      put(ctx, right, y, " ", s.style(surface, TONE.fg), clip)
    }
    return
  }
  const cap = s.cap(surface, on)
  if (edge < 0 && roundsOn(ctx)) {
    for (let y = rect.y; y <= last; y++) {
      const top = y === rect.y ? TOP : 0
      const bottom = y === last ? BOTTOM : 0
      roundedRow(ctx, rect.x, y, rect.columns, top | (square === "left" ? 0 : bottom), top | (square === "right" ? 0 : bottom), surface, on, clip)
    }
    return
  }
  for (let y = rect.y; y <= last; y++) {
    let left = g.capLeft
    let end = g.capRight
    if (rect.rows > 1 && y === rect.y) {
      left = g.capTopLeft
      end = g.capTopRight
    } else if (rect.rows > 1 && y === last) {
      left = square === "left" ? g.capLeft : g.capBottomLeft
      end = square === "right" ? g.capRight : g.capBottomRight
    }
    put(ctx, rect.x, y, left, edge >= 0 && y !== rect.y && y !== last ? s.cap(edge, on) : cap, clip)
    put(ctx, right, y, end, cap, clip)
  }
}

/**
 * One row of a block's first and last columns where corners are images: filled whole, with the
 * `left` and `right` corners given (TOP, BOTTOM, both or none) round.
 */
function roundedRow(ctx: Ctx, x: number, y: number, columns: number, left: number, right: number, surface: number, on: number, clip: Rect) {
  const style = ctx.s.style(surface, TONE.fg)
  const last = x + columns - 1
  if (!left || !drawRound(ctx, x, y, LEFT | left, surface, on, clip)) {
    put(ctx, x, y, " ", style, clip)
  }
  if (!right || !drawRound(ctx, last, y, RIGHT | right, surface, on, clip)) {
    put(ctx, last, y, " ", style, clip)
  }
}

function clipFill(ctx: Ctx, rect: Rect, clip: Rect, style: number) {
  const x0 = Math.max(rect.x, clip.x)
  const y0 = Math.max(rect.y, clip.y)
  const x1 = Math.min(rect.x + rect.columns, clip.x + clip.columns)
  const y1 = Math.min(rect.y + rect.rows, clip.y + clip.rows)
  if (x1 > x0 && y1 > y0) {
    fill(ctx, { x: x0, y: y0, columns: x1 - x0, rows: y1 - y0 }, style)
  }
}

// Initials by chat, kept: a frame draws the same avatars again and again.
const lettersOf = new WeakMap<Chat, { name: string; letters: string }>()

function lettersFor(chat: Chat) {
  const known = lettersOf.get(chat)
  if (known && known.name === chat.name) {
    return known.letters
  }
  const letters = initials(chat.name || chat.jid)
  lettersOf.set(chat, { name: chat.name, letters })
  return letters
}

/**
 * A chat's avatar: its picture where one draws, else its initials on its identity colour. Two
 * rows tall it is a tile, the initials on top and a half-block row under them, rounded for a
 * person and square for a group; one row tall it is a chip. Four columns either way.
 */
const tileRect: Rect = { x: 0, y: 0, columns: 4, rows: 1 }

function avatarTile(ctx: Ctx, x: number, y: number, rows: number, chat: Chat, surface: number, clip: Rect) {
  const { s, ui } = ctx
  const tall = rows >= 2 ? 2 : 1
  tileRect.x = x
  tileRect.y = y
  tileRect.rows = tall
  if (drawAvatar(ctx, tileRect, chat, surface)) {
    return
  }
  const tone = avatarTone(ctx, chat)
  const letters = lettersFor(chat)
  const group = isGroupChat(chat)
  if (ui.prefs.ascii || s.gutters !== "caps") {
    put(ctx, x, y, group ? "[" : "(", s.style(surface, tone, 1), clip)
    put(ctx, x + 1, y, letters, s.pill(tone), clip)
    put(ctx, x + 3, y, group ? "]" : ")", s.style(surface, tone, 1), clip)
    return
  }
  const edge = s.style(surface, tone)
  if (group) {
    put(ctx, x, y, " ", s.pill(tone), clip)
    put(ctx, x + 1, y, letters, s.pill(tone), clip)
    put(ctx, x + 3, y, " ", s.pill(tone), clip)
  } else {
    put(ctx, x, y, "▐", edge, clip)
    put(ctx, x + 1, y, letters, s.pill(tone), clip)
    put(ctx, x + 3, y, "▌", edge, clip)
  }
  if (tall === 2) {
    put(ctx, x, y + 1, group ? "▀▀▀▀" : "▝▀▀▘", edge, clip)
  }
  roundTile(ctx, x, y, tall, tone, surface, group, clip)
}

/**
 * Rounds an initials tile four columns wide and drawn already, where corners are images: a
 * person's as round as its letters leave room for, a group's half as much.
 */
function roundTile(ctx: Ctx, x: number, y: number, rows: number, tone: number, surface: number, group: boolean, clip: Rect) {
  if (!roundsOn(ctx)) {
    return
  }
  const { s } = ctx
  const color = s.rgbOf(s.pill(tone))
  const under = s.rgbOf(s.style(surface, TONE.fg))
  const size = group ? SMALL : 0
  const first = rows >= 2 ? TOP : TOP | BOTTOM
  drawRoundRgb(ctx, x, y, LEFT | first | size, color, under, clip)
  drawRoundRgb(ctx, x + 3, y, RIGHT | first | size, color, under, clip)
  if (rows >= 2) {
    drawRoundRgb(ctx, x, y + 1, LEFT | BOTTOM | SHORT | size, color, under, clip)
    drawRoundRgb(ctx, x + 3, y + 1, RIGHT | BOTTOM | SHORT | size, color, under, clip)
  }
}

/**
 * A one-cell icon as a button three cells wide, `rows` tall: the icon in the middle, a cell of
 * air each side. Returns the column before it, for the next button to its left.
 */
function iconButton(ctx: Ctx, right: number, y: number, rows: number, icon: string, tone: number, surface: number, act: Act, clip: Rect, arg = 0, text = "", flags = 0) {
  const { s } = ctx
  const width = Math.max(3, widthOf(icon) + 2)
  const x = right - width
  put(ctx, x + 1, y, icon, s.style(surface, tone), clip)
  hit(ctx.ui.touch, x, y, width, rows, act, arg, text, flags)
  return x
}

/** The row's surface under a rail entry's selection capsule: the selected fill, or the rail. */
const selectedOn = (on: boolean) => (on ? BG.selected : BG.rail)

export { avatarTile, avatarTone, clipFill, iconButton, isGroupChat, lettersFor, roundedBlock, roundedRow, selectedOn }
