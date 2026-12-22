import { clusterAt, clusterEnd, clusterWidth, createTransition, widthOf, type Rect, type Spring } from "tui"
import { BOLD } from "../core/format.ts"
import { ends, fill, isPlaceholder, put, restyle, type Ctx } from "./ctx.ts"
import { durationFor, move, MOTION, onePane, quantize, spaceOf, tierOf } from "./look.ts"
import { BOTH, drawRound, drawRoundRgb, frostRound, LEFT, RIGHT, roundsOn } from "./round.ts"
import { BG, chipOver, TONE } from "./tokens.ts"
import { area, beginModal, hit, NOHOVER, NOPRESS, type Act } from "./touch.ts"

// The chrome that floats over content: sheets and popovers, the bands under
// the header and over the composer, and the one capsule every chip, button,
// badge and segment is drawn as. Content (bubbles, lists, cards) stays solid;
// only these are glass. A sheet frosts what is under it, carries a luminous
// top edge, rounded corners and a soft shadow, rises on a spring and veils
// the screen behind it.

/** Where a sheet sits: chosen by the screen, centred, along the bottom, the whole screen, by an anchor or at the right edge. */
type Placement = "auto" | "center" | "bottom" | "full" | "anchor" | "side"

interface SheetOptions {
  placement?: Placement
  /** What an anchored popover hangs from: above or below it, at its width. */
  anchor?: Rect
  /** The widest it may be, in columns. */
  width?: number
  /** What happens to the screen behind it: a soft veil, a darker one, or nothing. */
  scrim?: "veil" | "dark" | "none"
  /** A × in its top right corner; on by default. */
  close?: boolean
  /** A handle on a bottom sheet's edge, which a drag down closes; on by default for bottom sheets. */
  grabber?: boolean
  title?: string
}

/** Where a sheet was drawn this frame: its whole rect, the body inside its chrome, and how far it is shown, 0 to 1. */
interface SheetFrame {
  rect: Rect
  body: Rect
  reveal: number
}

/** How a capsule is drawn: its fill, its text's tone and flags, and the surface it sits on. */
interface CapsuleLook {
  fill: number
  tone: number
  flags?: number
  on: number
  /** Where its ends are round (see `ends`): the half of them a band's soft edge doesn't hide. */
  corners?: number
}

/** One button of a row: its words, what a tap does, and whether it is the primary or a destructive one. */
interface ButtonSpec {
  label: string
  act: Act
  arg?: number
  text?: string
  primary?: boolean
  danger?: boolean
  /** The key that does the same, shown after it in the tertiary tone where there is room (80 columns on). */
  key?: string
}

/** The rows a centred card's chrome takes around its body: its top edge, title row and bottom edge. */
const CHROME = 3

/** Rows a drag down the grabber must travel to close a bottom sheet. */
const PULL_CLOSE = 3

// The rects a sheet hands back, reused frame after frame: read them, never keep them.
const sheetRect: Rect = { x: 0, y: 0, columns: 0, rows: 0 }
const bodyRect: Rect = { x: 0, y: 0, columns: 0, rows: 0 }
const shown: SheetFrame = { rect: sheetRect, body: bodyRect, reveal: 1 }
const scratch: Rect = { x: 0, y: 0, columns: 0, rows: 0 }
const pillRect: Rect = { x: 0, y: 0, columns: 0, rows: 0 }
// The styles under the sheet before it was drawn, for frost: grown, never shrunk.
let under = new Int32Array(0)
const frosted: Rect = { x: 0, y: 0, columns: 0, rows: 0 }
let frostOn = false

function set(rect: Rect, x: number, y: number, columns: number, rows: number) {
  rect.x = x
  rect.y = y
  rect.columns = columns
  rect.rows = rows
  return rect
}

/** Which placement `auto` means here: a bottom sheet on one pane or a short screen, a card otherwise. */
function placementOf(ctx: Ctx, options: SheetOptions): Placement {
  const placement = options.placement ?? "auto"
  if (placement === "anchor" && !options.anchor) {
    return "auto"
  }
  if (placement !== "auto") {
    return placement
  }
  const screen = ctx.layout.screen
  return onePane(tierOf(screen.columns)) || screen.rows < 20 ? "bottom" : "center"
}

/** Starts a sheet's motion when it first shows: its veil fades in and it rises, or both are there at once. */
function opening(ctx: Ctx, id: string) {
  const { ui } = ctx
  const sheet = ui.sheet
  if (sheet.kind === id) {
    return
  }
  // One sheet giving way to another keeps the veil where it is and doesn't rise again.
  const switching = sheet.kind !== ""
  sheet.kind = id
  sheet.pull = 0
  const tier = tierOf(ctx.layout.screen.columns)
  const ms = durationFor(ui, MOTION.veil, tier)
  if (ms !== sheet.veilMs) {
    sheet.veil = createTransition(sheet.veil.value, { duration: Math.max(1, ms) })
    sheet.veilMs = ms
  }
  if (switching || ms === 0) {
    sheet.veil.set(1)
    sheet.rise.set(1)
    return
  }
  sheet.veil.set(0)
  sheet.veil.to(1)
  sheet.rise.set(0)
  move(ui, sheet.rise, 1)
}

/**
 * Draws a sheet over the screen for `wantRows` rows of content, and everything a sheet is: the
 * veil behind it, its shadow, its edges, title and close button, and the hit regions that keep
 * taps from reaching what it covers. It is sized to its content: a bottom sheet on one pane or a
 * short screen (its last row the screen's), a card at a third of the height elsewhere, the whole
 * screen, a popover by an anchor, or a sheet along the right edge. The caller draws its content
 * into `body`; `frostSheet` then lets what is under it show through.
 */
function drawSheet(ctx: Ctx, id: string, wantRows: number, options: SheetOptions = {}): SheetFrame {
  const { s, ui, g, frame } = ctx
  const screen = ctx.layout.screen
  const space = spaceOf(screen.columns, screen.rows, ui.prefs.density)
  const placement = placementOf(ctx, options)
  const titled = !!options.title || options.close !== false
  const ascii = ui.prefs.ascii
  opening(ctx, id)
  const veil = ui.sheet.veil.update(frame)
  const rise = ui.sheet.rise.update(frame)
  const touch = ui.touch
  const want = Math.max(1, Math.floor(wantRows))
  // The sheet's final rect, then where its motion has it this frame.
  let x = 0
  let y = 0
  let columns = screen.columns
  let rows = screen.rows
  let top = 1
  let bottom = 0
  let side = 0
  if (placement === "bottom") {
    rows = Math.max(3, Math.min(want + 1 + (titled ? 1 : 0), screen.rows - 2))
    y = screen.rows - rows
    side = space.inset
  } else if (placement === "full") {
    top = 0
    side = space.inset
  } else if (placement === "side") {
    columns = Math.max(16, Math.min(options.width ?? 36, screen.columns - 10))
    x = screen.columns - columns
    side = 2
  } else if (placement === "anchor") {
    const anchor = options.anchor!
    columns = Math.max(16, Math.min(options.width ?? anchor.columns, screen.columns - 2))
    x = Math.max(0, Math.min(anchor.x, screen.columns - columns - 1))
    rows = Math.max(3, want + 2 + (titled ? 1 : 0))
    const above = anchor.y
    const below = screen.rows - anchor.y - anchor.rows
    if (above >= rows || above >= below) {
      rows = Math.min(rows, above)
      y = anchor.y - rows
    } else {
      rows = Math.min(rows, below)
      y = anchor.y + anchor.rows
    }
    bottom = 1
    side = 2
  } else {
    columns = Math.max(10, Math.min(options.width ?? 60, screen.columns - 4))
    rows = Math.max(4, Math.min(want + CHROME - (titled ? 0 : 1), screen.rows - 4))
    x = screen.x + Math.floor((screen.columns - columns) / 2)
    y = screen.y + Math.max(1, Math.floor((screen.rows - rows) / 3))
    bottom = 1
    side = 2
  }
  ui.sheet.rows = rows
  // Motion: a bottom or full sheet rises from below, a side sheet slides in, a card grows from
  // seven tenths of its height with the veil; a finger on the grabber pulls a bottom sheet down.
  let drawnY = y
  let drawnX = x
  let drawnRows = rows
  if (placement === "bottom" || placement === "full") {
    drawnY = y + Math.round((1 - rise) * rows) + pull(ctx, placement, y)
  } else if (placement === "side") {
    drawnX = x + Math.round((1 - rise) * columns)
  } else if (veil < 1) {
    drawnRows = Math.max(Math.min(rows, 3), Math.round(rows * (0.7 + 0.3 * veil)))
    drawnY = y + Math.floor((rows - drawnRows) / 2)
  }
  const rect = set(sheetRect, drawnX, drawnY, columns, Math.max(0, Math.min(drawnRows, screen.rows - drawnY)))
  ui.dialogBox = rect
  const scrim = options.scrim ?? "veil"
  if (scrim !== "none") {
    restyle(ctx, screen, s.scrim, quantize(veil))
  }
  // Under the sheet, for frost: the veiled screen's styles before the sheet is drawn.
  frostOn = s.depth === "truecolor" && ui.prefs.glass && !ascii && placement !== "full"
  if (frostOn) {
    snapshot(ctx, rect)
  }
  const shadowed = placement === "center" || placement === "anchor"
  if (shadowed) {
    restyle(ctx, set(scratch, rect.x + rect.columns, rect.y + 1, 1, rect.rows), s.shadow)
    restyle(ctx, set(scratch, rect.x + 1, rect.y + rect.rows, rect.columns, 1), s.shadow)
  } else if (placement === "side") {
    restyle(ctx, set(scratch, rect.x - 1, rect.y, 1, rect.rows), s.shadow)
  }
  // Over everything behind it: the scrim, a tap on which closes the sheet where Esc safely
  // would; then the sheet, whose empty cells do nothing; then its own controls on top.
  beginModal(touch)
  hit(touch, 0, 0, screen.columns, screen.rows, "dialog.scrim", 0, "", NOHOVER | NOPRESS)
  hit(touch, rect.x, rect.y, rect.columns + (shadowed ? 1 : 0), rect.rows + (shadowed ? 1 : 0), "none", 0, "", NOHOVER | NOPRESS)
  area(touch, rect, "dialog", false)
  const sheet = s.style(BG.sheet, TONE.fg)
  fill(ctx, rect, sheet)
  edges(ctx, rect, placement, top, bottom)
  const grabber = placement === "bottom" && options.grabber !== false
  if (grabber && rect.rows > 0) {
    // The handle: a drag down from it closes the sheet.
    const label = g.grabber
    const gx = rect.x + Math.floor((rect.columns - widthOf(label)) / 2)
    put(ctx, gx, rect.y, label, s.style(BG.sheet, TONE.edge, BOLD), rect)
    area(touch, set(scratch, rect.x, rect.y, rect.columns, Math.min(rect.rows, 2)), "sheet", true)
  }
  // The title row: the title in bold at the left, the close capsule at the right.
  const inner = side
  let bodyY = rect.y + top
  if (titled && rect.rows > top) {
    const ty = rect.y + top
    const closeWidth = options.close !== false ? 3 : 0
    const title = options.title ?? ""
    const room = set(scratch, rect.x + inner, ty, Math.max(0, rect.columns - inner * 2 - closeWidth - 1), 1)
    if (title) {
      put(ctx, room.x, ty, title, s.style(BG.sheet, TONE.fg, BOLD), room)
    }
    if (closeWidth) {
      const cx = rect.x + rect.columns - inner - closeWidth + (inner > 1 ? 1 : 0)
      capsule(ctx, cx, ty, g.close, { fill: BG.chip, tone: TONE.fg, flags: BOLD, on: BG.sheet }, rect)
      // As tall as a finger where an air row is free under it.
      hit(touch, cx, ty, closeWidth, space.touchRows, "dialog.close")
    }
    bodyY = ty + 1
  }
  const bodyBottom = rect.y + rect.rows - bottom
  set(bodyRect, rect.x + inner, bodyY, Math.max(1, rect.columns - inner * 2), Math.max(0, bodyBottom - bodyY))
  shown.reveal = Math.min(veil, rise)
  set(frosted, rect.x, rect.y, rect.columns, rect.rows)
  return shown
}

/** The body's width of a sheet placed by the screen and at most `width` wide: what its text wraps to. */
function sheetBody(ctx: Ctx, width = 60, options: SheetOptions = {}) {
  const screen = ctx.layout.screen
  const placement = placementOf(ctx, options)
  if (placement === "bottom" || placement === "full") {
    return Math.max(1, screen.columns - 2 * spaceOf(screen.columns, screen.rows, ctx.ui.prefs.density).inset)
  }
  if (placement === "side") {
    return Math.max(1, Math.max(16, Math.min(width, screen.columns - 10)) - 4)
  }
  return Math.max(1, Math.max(10, Math.min(width, screen.columns - 4)) - 4)
}

/** How far a finger has pulled a bottom sheet down by its grabber; a pull of three rows closes it on release. */
function pull(ctx: Ctx, placement: Placement, y: number) {
  const { ui } = ctx
  const touch = ui.touch
  const sheet = ui.sheet
  if (placement !== "bottom") {
    return 0
  }
  if (touch.down && touch.dragging && touch.area === "sheet" && touch.y0 >= y) {
    sheet.pull = Math.max(0, touch.lastY - touch.y0)
    return sheet.pull
  }
  if (sheet.pull >= PULL_CLOSE && !touch.down) {
    // Let go far enough down: the sheet closes, as Esc or a tap on the scrim would.
    sheet.pull = 0
    const kind = sheet.kind
    ui.timers.setTimeout(() => {
      if (ui.sheet.kind === kind) {
        closeSheet(ctx)
      }
    }, 0)
    return PULL_CLOSE
  }
  sheet.pull = 0
  return 0
}

/** What a pull on the grabber does once let go: the open dialog's tap on its scrim. */
let closeSheet: (ctx: Ctx) => void = () => {}

/** Sets what closing a sheet by its grabber does: dialogs.ts gives the scrim's action. */
function onSheetClose(close: (ctx: Ctx) => void) {
  closeSheet = close
}

/** A sheet's edges: the luminous top with rounded corners, hairline sides and bottom. */
function edges(ctx: Ctx, rect: Rect, placement: Placement, top: number, bottom: number) {
  const { s, ui } = ctx
  if (rect.rows <= 0 || rect.columns < 2) {
    return
  }
  const ascii = ui.prefs.ascii
  const edge = s.style(BG.sheet, TONE.edge)
  const hair = s.style(BG.sheet, TONE.hairline)
  const right = rect.x + rect.columns - 1
  if (placement === "full") {
    return
  }
  if (placement === "bottom") {
    // Only the top corners: the sheet runs off the bottom of the screen.
    if (top) {
      corner(ctx, rect.x, rect.y, ascii ? "+" : "╭", edge)
      corner(ctx, right, rect.y, ascii ? "+" : "╮", edge)
    }
    return
  }
  if (placement === "side") {
    put(ctx, rect.x, rect.y, ascii ? "+" : "╭", edge, rect)
    for (let x = rect.x + 1; x <= right; x++) {
      put(ctx, x, rect.y, ascii ? "-" : "─", edge, rect)
    }
    for (let y = rect.y + 1; y < rect.y + rect.rows; y++) {
      put(ctx, rect.x, y, ascii ? "|" : "│", hair, rect)
    }
    return
  }
  // A card or a popover: the luminous top edge, hairline sides and bottom, all four corners round.
  corner(ctx, rect.x, rect.y, ascii ? "+" : "╭", edge)
  for (let x = rect.x + 1; x < right; x++) {
    put(ctx, x, rect.y, ascii ? "-" : "─", edge, rect)
  }
  corner(ctx, right, rect.y, ascii ? "+" : "╮", edge)
  const last = rect.y + rect.rows - 1
  for (let y = rect.y + 1; y < last + (bottom ? 0 : 1); y++) {
    put(ctx, rect.x, y, ascii ? "|" : "│", hair, rect)
    put(ctx, right, y, ascii ? "|" : "│", hair, rect)
  }
  if (bottom && rect.rows > 1) {
    corner(ctx, rect.x, last, ascii ? "+" : "╰", hair)
    for (let x = rect.x + 1; x < right; x++) {
      put(ctx, x, last, ascii ? "-" : "─", hair, rect)
    }
    corner(ctx, right, last, ascii ? "+" : "╯", hair)
  }
}

/**
 * A rounded corner: its curve on whatever the cell had under the sheet, so the sheet's fill
 * doesn't square it off.
 */
function corner(ctx: Ctx, x: number, y: number, glyph: string, style: number) {
  const cells = ctx.frame.cells
  if (x < 0 || y < 0 || x >= cells.columns || y >= cells.rows) {
    return
  }
  const at = y * cells.columns + x
  const beneath = frostOn ? under[(y - frosted.y) * frosted.columns + (x - frosted.x)] ?? -1 : -1
  put(ctx, x, y, glyph, style, ctx.layout.screen)
  if (beneath >= 0 && ctx.s.depth === "truecolor") {
    cells.styles[at] = cornerStyle(ctx, style, beneath)
  }
}

// A corner's style: the edge's text colour on the background under the sheet.
const corners = new Map<number, number>()
let cornersFor: unknown = null
function cornerStyle(ctx: Ctx, edge: number, beneath: number) {
  const styles = ctx.frame.styles
  if (cornersFor !== ctx.s) {
    corners.clear()
    cornersFor = ctx.s
  }
  if (beneath >= styles.foregrounds.length) {
    return edge
  }
  const key = edge * 65536 + beneath
  let id = corners.get(key)
  if (id === undefined) {
    const bg = styles.backgrounds[beneath] ?? -1
    const fg = styles.foregrounds[edge] ?? -1
    const hex = (value: number) => (value < 0 ? "default" : value < 256 ? value : (("#" + (value & 0xffffff).toString(16).padStart(6, "0")) as `#${string}`))
    id = styles.style({ fg: hex(fg), bg: hex(bg) })
    if (corners.size > 1024) {
      corners.clear()
    }
    corners.set(key, id)
  }
  return id
}

/** Keeps the styles of the cells a sheet is about to cover. */
function snapshot(ctx: Ctx, rect: Rect) {
  const cells = ctx.frame.cells
  const size = rect.columns * rect.rows
  if (under.length < size) {
    under = new Int32Array(Math.max(size, under.length * 2))
  }
  set(frosted, rect.x, rect.y, rect.columns, rect.rows)
  for (let row = 0; row < rect.rows; row++) {
    const y = rect.y + row
    for (let column = 0; column < rect.columns; column++) {
      const x = rect.x + column
      under[row * rect.columns + column] = x >= 0 && y >= 0 && x < cells.columns && y < cells.rows ? cells.styles[y * cells.columns + x]! : -1
    }
  }
}

/**
 * Frosts the sheet drawn this frame, once its content is in. Glass blurs what is behind it, so the
 * sheet takes one tint from the average of the veiled screen under it, never the shape of a
 * bubble or an avatar, and a soft glow lights its first rows under the luminous edge. Only cells
 * on the sheet's own fill change; true colour only; never on images.
 */
function frostSheet(ctx: Ctx) {
  if (!frostOn) {
    return
  }
  frostOn = false
  const cells = ctx.frame.cells
  const table = ctx.frame.styles.foregrounds.length
  const s = ctx.s
  const size = frosted.columns * frosted.rows
  let red = 0
  let green = 0
  let blue = 0
  let count = 0
  for (let at = 0; at < size; at++) {
    const color = s.rgbOf(under[at]!)
    if (color < 0) {
      continue
    }
    red += (color >> 16) & 255
    green += (color >> 8) & 255
    blue += color & 255
    count++
  }
  if (!count) {
    return
  }
  // Cut to sixteen levels a channel: a sheet over a slowly changing screen keeps its styles.
  const cut = (sum: number) => Math.min(255, Math.round(sum / count / 16) * 16)
  const tint = (cut(red) << 16) | (cut(green) << 8) | cut(blue)
  const glowRows = Math.min(3, frosted.rows)
  const round = roundsOn(ctx)
  const settled = shown.reveal > 0.995
  const sheet = s.rgbOf(s.style(BG.sheet, TONE.fg))
  for (let row = 0; row < frosted.rows; row++) {
    const y = frosted.y + row
    if (y < 0 || y >= cells.rows) {
      continue
    }
    const glow = row < glowRows ? Math.round(((glowRows - row) / glowRows) * 8) : 0
    for (let column = 0; column < frosted.columns; column++) {
      const x = frosted.x + column
      if (x < 0 || x >= cells.columns) {
        continue
      }
      const at = y * cells.columns + x
      const id = cells.styles[at]!
      if (id >= table) {
        continue
      }
      if (round && isPlaceholder(cells, at)) {
        // While the sheet moves its tint does too: its corners take it once it has settled.
        if (settled) {
          frostRound(ctx, at, sheet, tint, glow)
        }
        continue
      }
      cells.styles[at] = s.frost(id, tint, glow)
    }
  }
}

/**
 * A glass band: the header's or the composer's, a breath lighter than the app. With an edge, the
 * band's last row (`"bottom"`) or first row (`"top"`) is a soft half-block edge onto the app.
 */
function glassBand(ctx: Ctx, rect: Rect, edge: "top" | "bottom" | "none") {
  const { s, ui } = ctx
  if (rect.columns <= 0 || rect.rows <= 0) {
    return
  }
  fill(ctx, rect, s.style(BG.glass, TONE.fg))
  if (edge === "none" || rect.rows < 2) {
    return
  }
  const y = edge === "bottom" ? rect.y + rect.rows - 1 : rect.y
  const row = set(scratch, rect.x, y, rect.columns, 1)
  if (ui.prefs.ascii || s.gutters !== "caps") {
    fill(ctx, row, s.style(BG.app, TONE.fg))
    return
  }
  const glyph = edge === "bottom" ? "▀" : "▄"
  const style = s.cap(BG.glass, BG.app)
  for (let x = rect.x; x < rect.x + rect.columns; x++) {
    put(ctx, x, y, glyph, style, row)
  }
}

/** Columns a capsule of `label` takes, its caps included. */
function capsuleWidth(label: string) {
  return widthOf(label) + 2
}

/**
 * A capsule: `label` on its fill between rounded half-block caps, on the surface under it. In
 * ASCII, and without colour, it is `[label]`; in sixteen colours, the caps are plain cells of the fill.
 */
function capsule(ctx: Ctx, x: number, y: number, label: string, look: CapsuleLook, clip: Rect) {
  const { s, g, ui } = ctx
  const flags = look.flags ?? 0
  if (ui.prefs.ascii || s.gutters === "line") {
    return put(ctx, x, y, `[${label}]`, s.style(look.fill === BG.accentFill ? BG.accentFill : look.on, look.tone === TONE.onAccent ? TONE.fg : look.tone, flags), clip)
  }
  // A chip always stands off what it is on: a field on glass, a lighter button on a sheet or a bubble.
  const fill = look.fill === BG.chip ? chipOver(look.on) : look.fill
  const inside = s.style(fill, look.tone, flags)
  if (s.gutters !== "caps") {
    let at = put(ctx, x, y, " ", inside, clip)
    at = put(ctx, at, y, label, inside, clip)
    return put(ctx, at, y, " ", inside, clip)
  }
  const cap = s.cap(fill, look.on)
  const corners = look.corners ?? BOTH
  let at = put(ctx, x, y, g.capLeft, cap, clip)
  drawRound(ctx, x, y, LEFT | corners, fill, look.on, clip)
  at = put(ctx, at, y, label, inside, clip)
  return drawRound(ctx, at, y, RIGHT | corners, fill, look.on, clip) ? at + 1 : put(ctx, at, y, g.capRight, cap, clip)
}

/** Columns a row of buttons takes, with its key suffixes when `keys`. */
function buttonsWidth(specs: readonly ButtonSpec[], keys: boolean) {
  let total = 0
  for (const spec of specs) {
    total += capsuleWidth(spec.label) + (keys && spec.key ? widthOf(spec.key) + 1 : 0)
  }
  return total + 2 * Math.max(0, specs.length - 1)
}

/**
 * A row of buttons in `rect`, each a capsule at least two cells from the next, its hit as tall
 * as the rect. The primary is an accent fill; a destructive one, the danger colour. Aligned
 * left, right, or spread from edge to edge. Key names follow in the tertiary tone only at 80
 * columns or more, and only while they fit.
 */
function buttons(ctx: Ctx, rect: Rect, specs: readonly ButtonSpec[], align: "left" | "right" | "spread", under: number = BG.sheet) {
  const { s, ui } = ctx
  if (!specs.length || rect.columns <= 0 || rect.rows <= 0) {
    return
  }
  const gap = 2
  const keys = ctx.layout.screen.columns >= 80 && buttonsWidth(specs, true) <= rect.columns
  const total = buttonsWidth(specs, keys)
  const free = Math.max(0, rect.columns - total)
  const between = align === "spread" && specs.length > 1 ? gap + Math.floor(free / (specs.length - 1)) : gap
  let x = align === "right" ? rect.x + free : rect.x
  // On the rect's lower row when it is two tall: the row above is the air a finger reaches into.
  const y = rect.y + Math.ceil((rect.rows - 1) / 2)
  for (let index = 0; index < specs.length; index++) {
    const spec = specs[index]!
    const fillSurface = spec.primary ? BG.accentFill : spec.danger ? BG.danger : BG.chip
    const tone = spec.primary || spec.danger ? TONE.onAccent : TONE.fg
    const start = x
    let end = capsule(ctx, x, y, spec.label, { fill: fillSurface, tone, flags: spec.primary || spec.danger ? BOLD : 0, on: under }, rect)
    hit(ui.touch, start, rect.y, Math.max(3, end - start), rect.rows, spec.act, spec.arg ?? 0, spec.text ?? "")
    if (keys && spec.key) {
      end = put(ctx, end + 1, y, spec.key, s.style(under, TONE.tertiary), rect)
    }
    x = end + between
  }
}

// Each segmented control's scroll, by the spring that glides its pill.
const scrolls = new WeakMap<Spring, number>()

/**
 * A segmented control: a track of items, the active one a lighter pill that glides to it. Each
 * item is a tap target whose argument is its index; counts show in the accent. Too wide for its
 * rect, it scrolls sideways to keep the active item in view, with ‹ and › at the cut ends.
 */
function segmented(ctx: Ctx, rect: Rect, items: readonly { label: string; count?: number }[], active: number, act: Act, glide: Spring) {
  const { s, ui, g } = ctx
  if (!items.length || rect.columns <= 0 || rect.rows <= 0) {
    return
  }
  const y = rect.y + Math.floor((rect.rows - 1) / 2)
  // Item positions on an unscrolled track: each item padded one cell either side.
  let width = 0
  let start = 0
  let end = 0
  for (let index = 0; index < items.length; index++) {
    const w = itemWidth(items[index]!) + 2
    if (index === active) {
      start = width
      end = width + w
    }
    width += w
  }
  const overflow = width > rect.columns
  const room = overflow ? rect.columns - 2 : rect.columns
  let scroll = scrolls.get(glide) ?? 0
  if (overflow) {
    if (start < scroll) {
      scroll = start
    }
    if (end > scroll + room) {
      scroll = end - room
    }
    scroll = Math.max(0, Math.min(scroll, width - room))
  } else {
    scroll = 0
  }
  scrolls.set(glide, scroll)
  const origin = rect.x + (overflow ? 1 : 0) - scroll
  const clip = set(scratch, rect.x + (overflow ? 1 : 0), y, room, 1)
  if (glide.target !== origin + start) {
    if (Math.abs(glide.value - (origin + start)) > rect.columns) {
      glide.set(origin + start)
    } else {
      move(ui, glide, origin + start)
    }
  }
  const pillX = Math.round(glide.update(ctx.frame))
  const beneath = trackBeneath(ctx, rect.x, y)
  fill(ctx, clip, s.style(BG.track, TONE.fg))
  const activeItem = items[active]
  if (activeItem) {
    const x0 = Math.max(clip.x, pillX)
    fill(ctx, set(pillRect, x0, y, Math.min(clip.x + clip.columns, pillX + itemWidth(activeItem) + 2) - x0, 1), s.style(BG.chipOn, TONE.fg))
    drawRound(ctx, pillX, y, LEFT | BOTH, BG.chipOn, BG.track, clip)
    drawRound(ctx, pillX + itemWidth(activeItem) + 1, y, RIGHT | BOTH, BG.chipOn, BG.track, clip)
  }
  let x = origin
  for (let index = 0; index < items.length; index++) {
    const item = items[index]!
    const w = itemWidth(item) + 2
    const on = index === active
    const surface = on && Math.abs(pillX - x) <= 0 ? BG.chipOn : BG.track
    let at = put(ctx, x + 1, y, item.label, s.style(surface, on ? TONE.accent : TONE.dim, on ? BOLD : 0), clip)
    if (item.count) {
      at = put(ctx, at, y, " ", s.style(surface, TONE.fg), clip)
      put(ctx, at, y, String(item.count), s.style(surface, TONE.accent, BOLD), clip)
    }
    const x0 = Math.max(clip.x, x)
    const x1 = Math.min(clip.x + clip.columns, x + w)
    if (x1 > x0) {
      hit(ui.touch, x0, rect.y, x1 - x0, rect.rows, act, index)
    }
    x += w
  }
  if (overflow) {
    // The cut ends: a step to the previous or next item.
    const left = scroll > 0
    const right = scroll + room < width
    put(ctx, rect.x, y, left ? g.prev : " ", s.style(BG.track, TONE.dim), rect)
    put(ctx, rect.x + rect.columns - 1, y, right ? g.next : " ", s.style(BG.track, TONE.dim), rect)
    if (left) {
      hit(ui.touch, rect.x, rect.y, 1, rect.rows, act, Math.max(0, active - 1))
    }
    if (right) {
      hit(ui.touch, rect.x + rect.columns - 1, rect.y, 1, rect.rows, act, Math.min(items.length - 1, active + 1))
    }
  }
  if (beneath >= 0) {
    // The track's own round ends, but for a cut one; the active pill's where it lies against one.
    const track = s.rgbOf(s.style(BG.track, TONE.fg))
    const pill = s.rgbOf(s.style(BG.chipOn, TONE.fg))
    const last = rect.x + rect.columns - 1
    if (!overflow || scroll <= 0) {
      drawRoundRgb(ctx, rect.x, y, LEFT | BOTH, activeItem && pillX === rect.x ? pill : track, beneath, rect)
    }
    if (!overflow || scroll + room >= width) {
      drawRoundRgb(ctx, last, y, RIGHT | BOTH, activeItem && pillX + itemWidth(activeItem) + 1 === last ? pill : track, beneath, rect)
    }
  }
}

/** The colour a segmented control's track is about to cover at (x, y), for its round ends; -1 where it has none. */
function trackBeneath(ctx: Ctx, x: number, y: number) {
  const cells = ctx.frame.cells
  if (!roundsOn(ctx) || x < 0 || y < 0 || x >= cells.columns || y >= cells.rows) {
    return -1
  }
  return ctx.s.rgbOf(cells.styles[y * cells.columns + x]!)
}

function itemWidth(item: { label: string; count?: number }) {
  return widthOf(item.label) + (item.count ? 1 + String(item.count).length : 0)
}

/** A switch as a capsule: ▐●━▌ when on, ▐━○▌ when off. A tap on it runs `act` with `arg`. Returns the column after it. */
function toggle(ctx: Ctx, x: number, y: number, on: boolean, act: Act, arg = 0, under: number = BG.sheet) {
  const { g } = ctx
  const end = capsule(ctx, x, y, on ? g.switchOn : g.switchOff, { fill: on ? BG.chipOn : BG.track, tone: on ? TONE.accent : TONE.dim, flags: on ? BOLD : 0, on: under }, set(scratch, x, y, ctx.layout.screen.columns - x, 1))
  hit(ctx.ui.touch, x, y, Math.max(3, end - x), 1, act, arg)
  return end
}

/**
 * A one-line text field as a capsule: an icon, then the value scrolled sideways by display
 * columns so the cursor stays in view, never splitting a wide character and keeping its
 * whitespace. Its hit carries where the text starts in `arg` and the scroll in `arg2`, for a tap
 * to place the cursor.
 */
function field(ctx: Ctx, rect: Rect, value: string, cursor: number, placeholder: string, icon: string, focused: boolean, act: Act, under: number = BG.sheet) {
  const { s, g, ui } = ctx
  if (rect.columns < 4 || rect.rows <= 0) {
    return
  }
  const y = rect.y + Math.floor((rect.rows - 1) / 2)
  const row = { x: rect.x, y, columns: rect.columns, rows: 1 }
  const caps = !ui.prefs.ascii && s.gutters === "caps"
  // A field stands a clear step off the surface it is on.
  const surface = chipOver(under)
  const inside = s.style(surface, TONE.fg)
  fill(ctx, row, inside)
  if (caps) {
    ends(ctx, rect.x, y, rect.columns, surface, under, row)
  } else if (ui.prefs.ascii || s.gutters === "line") {
    put(ctx, rect.x, y, "[", s.style(under, TONE.dim), row)
    put(ctx, rect.x + rect.columns - 1, y, "]", s.style(under, TONE.dim), row)
  }
  let x = rect.x + 1
  if (icon) {
    x = put(ctx, x, y, icon, s.style(surface, focused ? TONE.accent : TONE.dim), row) + 1
  }
  const room = Math.max(1, rect.x + rect.columns - 1 - x)
  const textRect = { x, y, columns: room, rows: 1 }
  // The cursor's display column, and the scroll that keeps it inside the room.
  let column = 0
  for (let at = 0; at < value.length && at < cursor; ) {
    const packed = clusterAt(value, at)
    column += clusterWidth(packed)
    at = clusterEnd(packed)
  }
  const scroll = Math.max(0, column - room + 1)
  hit(ui.touch, rect.x, rect.y, rect.columns, rect.rows, act, x, "", NOHOVER | NOPRESS, scroll)
  if (!value) {
    if (placeholder) {
      put(ctx, x, y, placeholder, s.style(surface, TONE.tertiary), textRect)
    }
    if (focused) {
      ctx.frame.cursor = { x, y }
    }
    return
  }
  let used = 0
  for (let at = 0; at < value.length; ) {
    const packed = clusterAt(value, at)
    const end = clusterEnd(packed)
    const width = clusterWidth(packed)
    // A wide character cut by the scroll's edge, or past the room, isn't drawn in part.
    if (used >= scroll && used + width - scroll <= room && width > 0) {
      put(ctx, x + used - scroll, y, value.slice(at, end), inside, textRect)
    }
    used += width
    at = end
    if (used - scroll >= room) {
      break
    }
  }
  if (focused) {
    ctx.frame.cursor = { x: Math.min(x + column - scroll, x + room - 1), y }
  }
}

export { buttons, buttonsWidth, capsule, capsuleWidth, CHROME, drawSheet, field, frostSheet, glassBand, onSheetClose, segmented, sheetBody, toggle }
export type { ButtonSpec, CapsuleLook, Placement, SheetFrame, SheetOptions }
