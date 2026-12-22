import { createImage, drawImage, type Image, type Rect } from "tui"
import type { Ctx } from "./ctx.ts"
import type { Ui } from "./state.ts"

// Truly round corners, where the terminal draws kitty images: a bubble's
// corners, the ends of a capsule and the bars of a poll. Each is an image of
// a cell or two, its curve smoothed from the shape's fill into the
// surface under it, sent once for each shape and pair of colours and placed
// wherever that pair meets, so a screen of bubbles needs a few dozen of them.
// Everywhere else, and whenever a corner can't be an image, the block glyphs
// draw as before: `drawRound` says no and its caller puts the glyph.

/** The side of a shape a corner is on. */
const LEFT = 0
const RIGHT = 1
/** Which of its corners are round: a single row has both. */
const TOP = 2
const BOTTOM = 4
const BOTH = TOP | BOTTOM
/**
 * A bubble's side: its edge is in the middle of the first cell, where the half block of the rows
 * between draws it, and the curve runs on into the cell of padding beside it. Two cells wide.
 */
const BUBBLE = 8
/** Colours a hover or a veil never changes: text cells beside it with packed colours keep theirs too. */
const FIXED = 16
/**
 * One cell of a thin bar, its track included. How far the filled part reaches into the cell is in
 * the bits from REACH up, in eighths of its width. A bar's cells but its ends and the one or two
 * its filled part stops in are all alike, so a bar of any length and share needs a few images.
 */
const BAR = 32
const REACH = 8
/** The filled part runs on past the cell. */
const FULL = 255
/** The cell a bar's round start or end is in. */
const START = 2
const FINISH = 4
/** How much of the fill's colour the track has: as much as the light line it stands for. */
const TRACK = 0.25
/** A whole circle, as large as contact pictures are drawn in the details. */
const DISC = 64

const DISC_COLUMNS = 12
const DISC_ROWS = 5

const columnsOf = (shape: number) => (shape === DISC ? DISC_COLUMNS : shape & BUBBLE ? 2 : 1)
const rowsOf = (shape: number) => (shape === DISC ? DISC_ROWS : 1)

/** The most images there are at once. Past it, a corner that has none draws as its glyph. */
const MAX_ROUND = 320
/** The most bytes of pixels they take: what bounds them where a cell is very large. */
const ROUND_BUDGET = 8 * 1024 * 1024
/** Pixels a cell's height is drawn at, at least: a small cell is drawn larger and scaled down smooth. */
const SHARP = 32

/** One image: a shape in one fill over one surface, both 0xrrggbb. */
interface Round {
  shape: number
  fill: number
  under: number
  columns: number
  rows: number
  image: Image
  /**
   * Its cells' styles, with a background for a terminal that fits an image a little inside its
   * cells: the surface at the shape's edge, the fill in a bubble's padding.
   */
  edge: number
  padding: number
  lastFrame: number
}

interface Rounds {
  /** Whether this run's pictures are kitty images. */
  on: boolean
  /** The images by shape, then fill, then surface: a look-up that makes nothing. */
  shapes: Map<number, Map<number, Map<number, Round>>>
  /** The same images, by the id their cells carry. */
  byId: Map<number, Round>
  bytes: number
  /** What they were made for: another theme or cell size starts afresh. */
  styles: unknown
  width: number
  height: number
  /** Each surface's colour, by its index; -1 until asked. */
  surfaces: Int32Array
}

const stores = new WeakMap<Ui, Rounds>()

/** Says whether a run's pictures draw as kitty images: only then are corners images too. */
function useRounds(ui: Ui, on: boolean) {
  const store = stores.get(ui)
  if (store) {
    store.on = on
    return
  }
  stores.set(ui, { on, shapes: new Map(), byId: new Map(), bytes: 0, styles: null, width: 0, height: 0, surfaces: new Int32Array(64).fill(-1) })
}

/** The run's images, or null where corners are glyphs. */
function roundsOf(ctx: Ctx) {
  const store = stores.get(ctx.ui)
  return store && store.on && ctx.frame.graphics && ctx.s.gutters === "caps" && !ctx.ui.prefs.ascii ? store : null
}

/** Whether corners are images in this frame. */
function roundsOn(ctx: Ctx) {
  return roundsOf(ctx) !== null
}

/** Forgets every image, adding those the terminal holds to `deletes`. */
function clearRounds(ui: Ui, deletes: number[]) {
  const store = stores.get(ui)
  if (!store) {
    return
  }
  for (const round of store.byId.values()) {
    drop(store, round, deletes)
  }
  store.surfaces.fill(-1)
}

function drop(store: Rounds, round: Round, deletes: number[]) {
  store.byId.delete(round.image.id)
  const fills = store.shapes.get(round.shape)
  const unders = fills?.get(round.fill)
  if (fills && unders) {
    unders.delete(round.under)
    if (!unders.size) {
      fills.delete(round.fill)
    }
  }
  store.bytes -= round.image.pixels.length
  if (round.image.sent) {
    deletes.push(round.image.id)
  }
}

/**
 * Before a frame draws: forgets the images of another theme or cell size, and when there are as
 * many as there may be, those the last frame had no use for. Never while drawing, so no cell is
 * left with an image that is gone.
 */
function tidyRounds(ctx: Ctx, deletes: number[]) {
  const store = stores.get(ctx.ui)
  if (!store) {
    return
  }
  // The terminal's own word for its cell, where it is one a screen can have.
  const said = ctx.frame.cellSize
  const sane = said !== null && said.width >= 2 && said.width <= 128 && said.height >= 4 && said.height <= 256
  const width = Math.round(sane ? said.width : ctx.ui.prefs.cell.w)
  const height = Math.round(sane ? said.height : ctx.ui.prefs.cell.h)
  if (store.styles !== ctx.s || store.width !== width || store.height !== height) {
    clearRounds(ctx.ui, deletes)
    store.styles = ctx.s
    store.width = width
    store.height = height
  }
  if (store.byId.size >= MAX_ROUND || store.bytes >= ROUND_BUDGET) {
    for (const round of store.byId.values()) {
      if (round.lastFrame < ctx.frame.generation - 1) {
        drop(store, round, deletes)
      }
    }
  }
}

/** The image of a shape in two colours, made on first ask; null when there is no room for another. */
function roundFor(ctx: Ctx, store: Rounds, shape: number, fill: number, under: number) {
  let round = store.shapes.get(shape)?.get(fill)?.get(under)
  if (!round) {
    if (store.byId.size >= MAX_ROUND || store.bytes >= ROUND_BUDGET) {
      return null
    }
    const columns = columnsOf(shape)
    const rows = rowsOf(shape)
    const image = render(shape, columns, rows, store.width, store.height, fill, under)
    const styles = ctx.frame.styles
    round = { shape, fill, under, columns, rows, image, edge: styles.colors(image.id, under), padding: styles.colors(image.id, fill), lastFrame: -1 }
    let fills = store.shapes.get(shape)
    if (!fills) {
      fills = new Map<number, Map<number, Round>>()
      store.shapes.set(shape, fills)
    }
    let unders = fills.get(fill)
    if (!unders) {
      unders = new Map<number, Round>()
      fills.set(fill, unders)
    }
    unders.set(under, round)
    store.byId.set(round.image.id, round)
    store.bytes += round.image.pixels.length
  }
  round.lastFrame = ctx.frame.generation
  return round
}

/** How much of a pixel a shape covers whose edge is `away` cell pixels from its centre: inside is negative. */
const covered = (away: number, scale: number) => Math.max(0, Math.min(1, 0.5 - away * scale))

/** Half a bar's height: about a sixth of the cell's, on whole pixels so it has sharp edges and is centred. */
const barRadius = (h: number) => (h - 2 * Math.round(h / 3)) / 2

/** How much of the fill's colour a pixel of a bar's cell has: the filled part over the fainter track. */
function barCover(shape: number, px: number, py: number, w: number, h: number, scale: number) {
  const radius = barRadius(h)
  const reach = shape >> REACH
  // Where the middles of the round ends are, or past the cell where it has none.
  const from = shape & START ? radius : -w
  const to = shape & FINISH ? w - radius : 2 * w
  const tip = reach === FULL ? to : Math.min(to, (reach * w) / 8 - radius)
  const track = covered(Math.hypot(px - Math.max(from, Math.min(to, px)), py - h / 2) - radius, scale)
  const filled = reach ? covered(Math.hypot(px - Math.max(from, Math.min(tip, px)), py - h / 2) - radius, scale) : 0
  return 1 - (1 - TRACK * track) * (1 - filled)
}

/** A shape's pixels: how much of each the fill covers, blended into the surface under it. */
function render(shape: number, columns: number, rows: number, w: number, h: number, fill: number, under: number) {
  // Whole pixels for each of the cell's, so its straight edges stay sharp.
  const scale = Math.max(1, Math.ceil(SHARP / h))
  const width = columns * w * scale
  const height = rows * h * scale
  const out = new Uint8Array(width * height * 4)
  // The straight edges, as if on the left: a half block's own, where the rows between draw one.
  const edge = shape & BUBBLE ? w - Math.round(w / 2) : 0
  const radius = Math.min(h / 2, columns * w - edge)
  for (let y = 0; y < height; y++) {
    const py = (y + 0.5) / scale
    for (let x = 0; x < width; x++) {
      const px = ((shape & RIGHT ? width - 1 - x : x) + 0.5) / scale
      let cover: number
      if (shape & BAR) {
        cover = barCover(shape, px, py, w, h, scale)
      } else if (shape === DISC) {
        cover = covered(Math.hypot(px - (columns * w) / 2, py - (rows * h) / 2) - Math.min(columns * w, rows * h) / 2, scale)
      } else if (shape & TOP && px < edge + radius && py < radius) {
        cover = covered(Math.hypot(px - edge - radius, py - radius) - radius, scale)
      } else if (shape & BOTTOM && px < edge + radius && py > h - radius) {
        cover = covered(Math.hypot(px - edge - radius, py - h + radius) - radius, scale)
      } else {
        cover = covered(Math.max(edge - px, py - h), scale)
      }
      const at = (y * width + x) * 4
      for (let channel = 0; channel < 3; channel++) {
        const shift = 16 - channel * 8
        const low = (under >> shift) & 255
        out[at + channel] = Math.round(low + (((fill >> shift) & 255) - low) * cover)
      }
      out[at + 3] = 255
    }
  }
  return createImage(out, width, height)
}

const spot: Rect = { x: 0, y: 0, columns: 0, rows: 0 }

function place(ctx: Ctx, round: Round, x: number, y: number) {
  spot.x = x
  spot.y = y
  spot.columns = round.columns
  spot.rows = round.rows
  drawImage(ctx.frame, spot, round.image)
}

/**
 * Draws a shape's image with its first cell at (x, y), in `fill` over `under`, both 0xrrggbb.
 * False when it draws as glyphs instead: not a kitty terminal, one flat colour, cut by `clip`, or
 * no room for another image.
 */
function drawRoundRgb(ctx: Ctx, x: number, y: number, shape: number, fill: number, under: number, clip: Rect) {
  const store = roundsOf(ctx)
  if (!store || fill === under || fill < 0 || under < 0) {
    return false
  }
  const columns = columnsOf(shape)
  const rows = rowsOf(shape)
  if (x < clip.x || y < clip.y || x + columns > clip.x + clip.columns || y + rows > clip.y + clip.rows) {
    return false
  }
  const round = roundFor(ctx, store, shape, fill, under)
  if (!round) {
    return false
  }
  place(ctx, round, x, y)
  const cells = ctx.frame.cells
  // A bubble's cell of padding: the second, or on the right the first.
  const padding = shape & BUBBLE ? (shape & RIGHT ? x : x + 1) : -1
  for (let row = Math.max(0, y); row < Math.min(cells.rows, y + rows); row++) {
    for (let column = Math.max(0, x); column < Math.min(cells.columns, x + columns); column++) {
      cells.styles[row * cells.columns + column] = column === padding ? round.padding : round.edge
    }
  }
  return true
}

/** A channel of a packed colour, 5 bits, as the 8 the terminal is sent. */
const wide = (level: number) => (level << 3) | (level >> 2)
const unpacked = (value: number) => (wide((value >> 10) & 31) << 16) | (wide((value >> 5) & 31) << 8) | wide(value & 31)

/**
 * Draws a shape beside cells in packed colours: `style` is the glyph's, from `styles.rgb(fill,
 * under)`, and its two colours are taken as the terminal gets them.
 */
function drawRoundPacked(ctx: Ctx, x: number, y: number, shape: number, style: number, clip: Rect) {
  return drawRoundRgb(ctx, x, y, shape | FIXED, unpacked(style >>> 15), unpacked(style), clip)
}

/** Draws a shape in one surface over another, by their indexes: see `drawRoundRgb`. */
function drawRound(ctx: Ctx, x: number, y: number, shape: number, surface: number, on: number, clip: Rect) {
  const store = roundsOf(ctx)
  return !!store && drawRoundRgb(ctx, x, y, shape, surfaceRgb(ctx, store, surface), surfaceRgb(ctx, store, on), clip)
}

/**
 * Draws a thin bar with round ends, `columns` cells long and centred in its row, `share` of it
 * filled over a quiet track. The filled part stops at the nearest eighth of a cell, and one that is
 * not empty is a dot at least. Its cells are drawn already: one with no image keeps its glyph.
 */
function drawBar(ctx: Ctx, x: number, y: number, columns: number, share: number, fill: number, under: number, clip: Rect) {
  const store = roundsOf(ctx)
  if (!store) {
    return
  }
  // The filled part's round end in eighths of a cell: it takes a dot's half, and can begin in the cell before.
  const tip = Math.ceil((barRadius(store.height) * 8) / store.width)
  const filled = share > 0 ? Math.max(2 * tip, Math.round(Math.min(1, share) * columns * 8)) : 0
  for (let at = 0; at < columns; at++) {
    const into = filled - at * 8
    const reach = into <= 0 ? 0 : into >= 8 + tip ? FULL : into
    drawRoundRgb(ctx, x + at, y, BAR | (at === 0 ? START : 0) | (at === columns - 1 ? FINISH : 0) | (reach << REACH), fill, under, clip)
  }
}

function surfaceRgb(ctx: Ctx, store: Rounds, surface: number) {
  let known = store.surfaces[surface]!
  if (known < 0) {
    known = parseInt(ctx.s.bgOf(surface).slice(1), 16)
    store.surfaces[surface] = known
  }
  return known
}

// ─── Colours that change ──────────────────────────────────────────────────

/** A change to a cell's style, `amount` of the way: a veil, a shadow, a press, a hover. */
type Change = (id: number, amount?: number) => number

/** What `change` makes of a colour as a cell's background. */
function shifted(ctx: Ctx, color: number, change: Change, amount: number) {
  const to = ctx.s.rgbOf(change(ctx.frame.styles.colors(color, color), amount))
  return to < 0 ? color : to
}

/** Gives the cell at `at` the same shape in other colours, sending that image if it is new. */
function recolour(ctx: Ctx, store: Rounds, at: number, round: Round, fill: number, under: number) {
  if (fill === round.fill && under === round.under) {
    return
  }
  const next = roundFor(ctx, store, round.shape, fill, under)
  if (!next) {
    return
  }
  if (!next.image.sent) {
    // Sent and sized by drawing it off the screen: the cell keeps its place in the shape.
    place(ctx, next, 0, -next.rows)
  }
  const styles = ctx.frame.cells.styles
  styles[at] = styles[at] === round.padding ? next.padding : next.edge
}

function roundAt(ctx: Ctx, store: Rounds, at: number) {
  const id = ctx.frame.cells.styles[at]!
  const color = ctx.frame.styles.foregrounds[id] ?? -1
  return color < 0 ? undefined : store.byId.get(color & 0xffffff)
}

/**
 * Restyles a corner's cell as `restyle` does the cells beside it. An image is made for where a
 * change ends, never for a step on the way: while it moves, the corner keeps the nearer end.
 */
function restyleRound(ctx: Ctx, at: number, change: Change, amount: number) {
  const store = roundsOf(ctx)
  const round = store ? roundAt(ctx, store, at) : undefined
  if (!store || !round || round.shape & FIXED || amount < 0.5) {
    return
  }
  recolour(ctx, store, at, round, shifted(ctx, round.fill, change, 1), shifted(ctx, round.under, change, 1))
}

/** Frosts a corner's cell on a sheet: the sheet's colour in it becomes the tint around it. */
function frostRound(ctx: Ctx, at: number, sheet: number, tint: number, glow: number) {
  const store = roundsOf(ctx)
  const round = store ? roundAt(ctx, store, at) : undefined
  if (!store || !round || round.shape & FIXED || (round.fill !== sheet && round.under !== sheet)) {
    return
  }
  const frosted = ctx.s.rgbOf(ctx.s.frost(ctx.frame.styles.colors(sheet, sheet), tint, glow))
  recolour(ctx, store, at, round, round.fill === sheet ? frosted : round.fill, round.under === sheet ? frosted : round.under)
}

/** The half blocks a bubble's sides and the foot of a glass band are drawn with. */
const isSide = (char: number) => char === 0x2590 || char === 0x258c || char === 0x2580

/**
 * Restyles a bubble's side where its corners are images: the half block is the bubble's fill, not
 * text, so it changes as the fill beside it does and stays one colour with the corners.
 */
function restyleSide(ctx: Ctx, id: number, change: Change, amount: number) {
  const styles = ctx.frame.styles
  const fill = styles.foregrounds[id] ?? -1
  const under = ctx.s.rgbOf(id)
  if (fill < 256 || under < 0 || styles.attributes[id]) {
    return change(id, amount)
  }
  return styles.colors(shifted(ctx, fill & 0xffffff, change, amount), shifted(ctx, under, change, amount))
}

/** How many images there are, their pixels' bytes and their ids: for tests and the benchmark. */
function roundStats(ui: Ui) {
  const store = stores.get(ui)
  return { count: store?.byId.size ?? 0, bytes: store?.bytes ?? 0, most: MAX_ROUND, ids: new Set(store?.byId.keys() ?? []) }
}

export {
  BOTH, BOTTOM, BUBBLE, clearRounds, DISC, DISC_COLUMNS, DISC_ROWS, drawBar, drawRound, drawRoundPacked, drawRoundRgb, frostRound, isSide, LEFT, restyleRound, restyleSide, RIGHT,
  roundsOn, roundStats, tidyRounds, TOP, useRounds,
}
