import { clusterAt, clusterEnd, clusterWidth, createImage, drawImage, drawShader, setCluster, widthOf, type ColorDepth, type Frame, type Image, type Rect, type Shade } from "tui"
import { DEMO_PICTURES, DEMO_REMOTE, DemoBackend } from "../core/demo.ts"
import { acceptMediaPath, inputsRoot, MediaDecoder, workerIn, type PixelRequest, type Pixels, type PixelSource } from "../core/media.ts"
import { chatKey, type Chat, type Client, type Message } from "../core/model.ts"
import { render, SyntheticPixels } from "../core/synthetic.ts"
import { bytes } from "../core/text.ts"
import { clock } from "../core/time.ts"
import { duration, glyphKind } from "./cards.ts"
import type { Ctx } from "./ctx.ts"
import { MOTION, pace } from "./look.ts"
import { BOTH, clearRounds, drawRoundPacked, LEFT, RIGHT, tidyRounds, useRounds } from "./round.ts"
import type { Prefs, Ui } from "./state.ts"
import { dialogTable } from "./registry.ts"
import { BG, TONE } from "./tokens.ts"
import { hitRect, LONG, NOHOVER, NOPRESS } from "./touch.ts"

// Pictures in the terminal: thumbnails in bubbles, contact pictures in
// avatars, and the viewer's full-size image. Where the terminal speaks the
// kitty graphics protocol a picture is the image itself, sent once and placed
// with Unicode placeholders; elsewhere it is drawn in half blocks by a shader
// that reads precomputed samples, so a screen of pictures adds no styles and
// allocates nothing per frame. Pixels come from a PixelSource (the hardened
// worker, or code in the demo) and are kept in memory only, within a budget.

/** How images draw here: kitty graphics placeholders, half-block cells, or not at all. */
type ImageMode = "kitty" | "blocks" | "off"

/** The cells an image takes inside a bubble, and what kind of picture it is. */
interface ImageBox {
  columns: number
  rows: number
  kind: "photo" | "video" | "gif" | "sticker" | "album"
  /** Pictures in an album's grid, at most 4; 1 for a single image. */
  tiles: number
}

const LOADING = 0
const READY = 1
const FAILED = 2

/** What a picture's shader draws this frame. */
const SHOW = 0
const PROXY = 1
const DARK = 2
const SHIMMER = 3
const SCALED = 4

/** A picture at one size and on one surface: its pixels for both ways of drawing it. */
interface Entry {
  key: string
  /** The same picture at any size: what a resize falls back to while the new size decodes. */
  base: string
  state: number
  columns: number
  rows: number
  /** The surface its corners blend into, as 0xrrggbb. */
  under: number
  circle: boolean
  /** columns × rows*2 colours, 0xrrggbb, top to bottom: the half-block pixels. */
  samples: Int32Array | null
  /** The same, heavily blurred: what shows under a sheet and behind the viewer. */
  proxy: Int32Array | null
  dark: Int32Array | null
  image: Image | null
  bytes: number
  lastFrame: number
  /** When it became ready, in frame time; -1 until first drawn ready, -2 to show at once. */
  readyAt: number
  shownLoading: boolean
  sourceWidth: number
  sourceHeight: number
  abort: AbortController | null
  group: string
  // What the shader reads this frame.
  layer: number
  offX: number
  offY: number
  fade: number
  shimmer: number
  sibling: Entry | null
  tileA: number
  tileB: number
  glow: number
  shade: Shade
}

interface Store {
  entries: Map<string, Entry>
  /** The newest ready entry of each picture, by its base. */
  latest: Map<string, Entry>
  bytes: number
  budget: number
}

interface ImageState {
  client: Client
  ui: Ui
  source: PixelSource | null
  synthetic: boolean
  mode: ImageMode
  cell: { w: number; h: number }
  store: Store
  viewer: Store
  /** Decoded viewer pixels, by picture: the viewer fits them to its rect itself. */
  originals: Map<string, { pixels: Pixels | null; state: number; abort: AbortController; group: string; bytes: number; lastFrame: number }>
  originalBytes: number
  styles: unknown
  group: string
  failures: Map<string, number>
  /** Kitty images to delete from the terminal at the next frame. */
  deletes: number[]
  redraw: () => void
  surfaces: Map<number, number>
  /** The theme's text, accent and background, as 0xrrggbb: what text on a tile is drawn in. */
  fg: number
  accent: number
  bg: number
  /** The run's environment and colours: the mode is worked out again when the preference changes. */
  env: Record<string, string | undefined>
  colors: ColorDepth
  /** Pictures have been asked for a source (the worker may still be getting ready). */
  started: boolean
  /** What Image previews turned on means: the mode the run asked for, or auto when it asked for none. */
  onValue: Prefs["images"]
}

const states = new WeakMap<Ui, ImageState>()
const THUMB_BUDGET = 32 * 1024 * 1024
const VIEWER_BUDGET = 8 * 1024 * 1024
const MAX_ENTRIES = 2048
/** The cell's width over its height, for a picture's rows: set from the preferences. */
let cellAspect = 0.5
/** Whether a captionless picture carries its time over its corner (the layout then leaves out the meta row). */
let metaOnImage = true
const TILE_TEXT = ["0", "1", "2", "3"]

// ─── Mode ─────────────────────────────────────────────────────────────────

/** The mode a terminal gets, from its environment, colours and the user's preference. */
function imageMode(env: Record<string, string | undefined>, colors: ColorDepth, prefs: Prefs): ImageMode {
  if (prefs.ascii || prefs.glyphs === "ascii" || env.NO_COLOR || colors === "none" || colors === "16") {
    return "off"
  }
  const truecolor = colors === "truecolor"
  const wanted = prefs.images
  if (wanted === "off") {
    return "off"
  }
  if (wanted === "blocks") {
    return "blocks"
  }
  const multiplexed = !!env.TMUX || (env.TERM ?? "").startsWith("screen")
  if (wanted === "kitty" && truecolor) {
    return "kitty"
  }
  if (!truecolor) {
    return "off"
  }
  // Rex draws half blocks until a person has confirmed its clients show kitty placeholders.
  const kitty = env.TERM === "xterm-kitty" || env.TERM === "xterm-ghostty"
  return kitty && !multiplexed ? "kitty" : "blocks"
}

/** Tells a running app whether its frames draw kitty graphics, then redraws. TERM is never changed. */
function applyGraphics(running: { frame: Frame; redraw?: () => void }, mode: ImageMode) {
  running.frame.graphics = mode === "kitty"
  running.redraw?.()
}

/** Readies image loading for a run: where pictures come from and which mode applies. */
function installImages(ui: Ui, client: Client, env: Record<string, string | undefined>, colors: ColorDepth) {
  const mode = imageMode(env, colors, ui.prefs)
  const synthetic = client.backend instanceof DemoBackend
  const st: ImageState = {
    client, ui, source: null, synthetic, mode, cell: ui.prefs.cell,
    store: { entries: new Map(), latest: new Map(), bytes: 0, budget: THUMB_BUDGET },
    viewer: { entries: new Map(), latest: new Map(), bytes: 0, budget: VIEWER_BUDGET },
    originals: new Map(), originalBytes: 0, styles: null, group: "", failures: new Map(), deletes: [], redraw: () => {}, surfaces: new Map(),
    fg: 0xf0f0f0, accent: 0x7bc5a3, bg: 0x000000, env, colors, started: false,
    onValue: ui.prefs.images === "off" ? "auto" : ui.prefs.images,
  }
  states.set(ui, st)
  useRounds(ui, mode === "kitty")
  cellAspect = ui.prefs.cell.w / ui.prefs.cell.h
  startSource(st)
  // The lock engaging forgets every decoded picture and deletes what a kitty terminal holds.
  const earlier = client.onLock
  client.onLock = () => {
    earlier?.()
    st.source?.focus?.("\u0000locked")
    forgetPictures(st)
    st.redraw()
  }
  client.subscribe(() => {
    const selected = client.state.selected
    const group = selected ? chatKey(selected) : ""
    if (group !== st.group) {
      st.group = group
      st.source?.focus?.(group)
      for (const original of st.originals.values()) {
        if (original.state === LOADING && original.group !== group) {
          original.abort.abort()
        }
      }
    }
  })
}

/**
 * Works the mode out again after the Image previews preference changed: off forgets every picture
 * (and asks the terminal to drop its kitty images); on starts the source if this run has none yet.
 */
function refreshImages(ui: Ui) {
  const st = states.get(ui)
  if (!st) {
    return "off"
  }
  st.mode = imageMode(st.env, st.colors, ui.prefs)
  useRounds(ui, st.mode === "kitty")
  if (st.mode === "off") {
    forgetPictures(st)
  } else {
    startSource(st)
  }
  st.redraw()
  return st.mode
}

/** Whether this terminal can show pictures at all, whatever the preference. */
function imagesPossible(ui: Ui) {
  const st = states.get(ui)
  return !!st && imageMode(st.env, st.colors, { ...ui.prefs, images: st.onValue }) !== "off"
}

/** Turns Image previews on or off for this run. */
function toggleImages(ui: Ui) {
  const st = states.get(ui)
  if (!st) {
    return
  }
  ui.prefs.images = ui.prefs.images === "off" ? st.onValue : "off"
  refreshImages(ui)
}

/** Drops every decoded picture and round corner; the kitty images already sent are deleted at the next frame. */
function forgetPictures(st: ImageState) {
  clearAll(st)
  clearRounds(st.ui, st.deletes)
  for (const original of st.originals.values()) {
    original.abort.abort()
  }
  st.originals.clear()
  st.originalBytes = 0
  st.failures.clear()
}

function startSource(st: ImageState) {
  if (st.mode === "off" || st.started) {
    return
  }
  st.started = true
  const client = st.client
  if (st.synthetic) {
    st.source = new SyntheticPixels()
  } else {
    // The worker is built by the helper's prepare-inputs, which can take minutes the first time:
    // pictures switch on once it answers, and stay text cards if it never does.
    const decoder = new MediaDecoder({ root: inputsRoot(st.env) })
    void client.call("prepare-inputs", {}).then((reply) => {
      if (reply.ok === true && decoder.use(workerIn(reply.imports))) {
        st.source = decoder
        st.redraw()
      }
    }).catch(() => {})
  }
}

/** The mode this frame draws images in: off until pictures can be read. */
function imageModeOf(ctx: Ctx): ImageMode {
  const st = states.get(ctx.ui)
  if (!st) {
    return "off"
  }
  // The layout asks every frame: the redraw that wakes the app when a picture or the worker is ready.
  st.redraw = ctx.redraw
  if (!st.source || st.mode === "off") {
    return "off"
  }
  return st.mode === "kitty" && !ctx.frame.graphics ? "blocks" : st.mode
}

/** Lets the image draw a captionless picture's time over its corner, once the layout leaves out its meta row. */
function showMetaOnImages(on: boolean) {
  metaOnImage = on
}

/** Whether a message's picture draws its own time: captionless media, when the layout asks. */
function imageCarriesMeta(message: Message, album: Message[] | null) {
  if (!metaOnImage) {
    return false
  }
  const items = album ?? [message]
  for (const item of items) {
    if (item.text) {
      return false
    }
  }
  return true
}

// ─── Layout ───────────────────────────────────────────────────────────────

/** The kind of picture a message is, or "" when it draws as a card. */
function visualKind(message: Message): "photo" | "video" | "gif" | "sticker" | "" {
  if (!message.media_type || message.media_type === "document" || message.revoked) {
    return ""
  }
  const kind = glyphKind(message)
  return kind === "photo" || kind === "video" || kind === "gif" || kind === "sticker" ? kind : ""
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))

/**
 * The image a message's bubble shows, sized for its inner width and the timeline's rows, or null
 * for none. It depends on its arguments alone, so a laid-out block can be kept: a picture that
 * finishes decoding never moves anything.
 */
function imageBox(message: Message, album: Message[] | null, maxInner: number, timelineRows: number, mode: ImageMode): ImageBox | null {
  if (mode === "off" || maxInner < 12) {
    return null
  }
  const most = Math.max(4, Math.min(14, Math.floor(timelineRows * 0.6)))
  if (album && album.length > 1) {
    const columns = clamp(maxInner, 12, 36)
    const tiles = Math.min(4, album.length)
    const rows = tiles === 2 ? clamp(Math.round(columns * 0.5 * cellAspect * 1.15), 4, most) : clamp(Math.round(columns * 0.75 * cellAspect), Math.min(5, most), most)
    return { columns, rows, kind: "album", tiles }
  }
  const kind = visualKind(message)
  if (!kind) {
    return null
  }
  if (kind === "sticker") {
    const columns = Math.min(16, maxInner)
    return { columns, rows: clamp(Math.round(columns * cellAspect), 4, most), kind, tiles: 1 }
  }
  const columns = clamp(maxInner, 12, 36)
  // A picture that isn't on this computer is a recessed tile with a button: it needs few rows.
  const tall = notHere(message) ? Math.min(most, PLACEHOLDER_ROWS) : most
  return { columns, rows: clamp(Math.round(columns * 0.75 * cellAspect), 4, tall), kind, tiles: 1 }
}

/** The most rows a picture not yet downloaded takes. */
const PLACEHOLDER_ROWS = 5

/** A picture with nothing on this computer to draw: gone from WhatsApp, or not downloaded. */
function notHere(message: Message) {
  if (message.media_unavailable || DEMO_REMOTE.has(message.id)) {
    return true
  }
  return !message.local_path && DEMO_PICTURES[message.id] === undefined
}

/** What an agent reads for a picture: `[Photo: name]`, never placeholder characters. */
function imageLabel(message: Message, album: Message[] | null = null) {
  if (album && album.length > 1) {
    return `[Album: ${Math.max(album.length, album[0]!.album_count ?? 0)} items]`
  }
  const kind = visualKind(message)
  const word = kind === "video" ? "Video" : kind === "gif" ? "GIF" : kind === "sticker" ? "Sticker" : "Photo"
  const name = message.filename || ""
  return name ? `[${word}: ${name}]` : `[${word}]`
}

/** Where each tile of an album sits in its rect: 2 side by side, 1 large and 2 stacked, or 2 by 2. */
const tileRects: Rect[] = [{ x: 0, y: 0, columns: 0, rows: 0 }, { x: 0, y: 0, columns: 0, rows: 0 }, { x: 0, y: 0, columns: 0, rows: 0 }, { x: 0, y: 0, columns: 0, rows: 0 }]

function setTile(index: number, x: number, y: number, columns: number, rows: number) {
  const tile = tileRects[index]!
  tile.x = x
  tile.y = y
  tile.columns = Math.max(1, columns)
  tile.rows = Math.max(1, rows)
}

function layoutTiles(rect: Rect, count: number) {
  const left = Math.floor((rect.columns - 1) / 2)
  const right = rect.columns - 1 - left
  const top = Math.floor((rect.rows - 1) / 2)
  const bottom = rect.rows - 1 - top
  if (count <= 1) {
    setTile(0, rect.x, rect.y, rect.columns, rect.rows)
    return 1
  }
  if (count === 2) {
    setTile(0, rect.x, rect.y, left, rect.rows)
    setTile(1, rect.x + left + 1, rect.y, right, rect.rows)
    return 2
  }
  if (count === 3) {
    setTile(0, rect.x, rect.y, left, rect.rows)
    setTile(1, rect.x + left + 1, rect.y, right, top)
    setTile(2, rect.x + left + 1, rect.y + top + 1, right, bottom)
    return 3
  }
  setTile(0, rect.x, rect.y, left, top)
  setTile(1, rect.x + left + 1, rect.y, right, top)
  setTile(2, rect.x, rect.y + top + 1, left, bottom)
  setTile(3, rect.x + left + 1, rect.y + top + 1, right, bottom)
  return 4
}

// ─── Colour ───────────────────────────────────────────────────────────────

function hexOf(value: string) {
  return value.startsWith("#") && value.length === 7 ? parseInt(value.slice(1), 16) : 0
}

function mixRgb(a: number, b: number, t: number) {
  const r = ((a >> 16) & 255) + ((((b >> 16) & 255) - ((a >> 16) & 255)) * t)
  const g = ((a >> 8) & 255) + ((((b >> 8) & 255) - ((a >> 8) & 255)) * t)
  const bl = (a & 255) + (((b & 255) - (a & 255)) * t)
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl)
}

function luma(color: number) {
  return (0.299 * ((color >> 16) & 255) + 0.587 * ((color >> 8) & 255) + 0.114 * (color & 255)) / 255
}

/** A surface's colour as 0xrrggbb, from the style set; the selected bubble blends as its base. */
function surfaceRgb(ctx: Ctx, st: ImageState, surface: number) {
  const base = surface === BG.bubbleInSelected ? BG.bubbleIn : surface === BG.bubbleOutSelected ? BG.bubbleOut : surface
  let known = st.surfaces.get(base)
  if (known === undefined) {
    known = hexOf(ctx.s.bgOf(base))
    st.surfaces.set(base, known)
  }
  return known
}

// ─── Pixels to samples ────────────────────────────────────────────────────

/** The part of a `width` by `height` picture that fills a box of `aspect` (width over height). */
function coverCrop(width: number, height: number, aspect: number) {
  if (width / height > aspect) {
    const w = Math.max(1, Math.round(height * aspect))
    return { x: Math.floor((width - w) / 2), y: 0, w, h: height }
  }
  const h = Math.max(1, Math.round(width / aspect))
  return { x: 0, y: Math.floor((height - h) / 3), w: width, h }
}

/**
 * Resamples a crop of `pixels` to `width` by `height`, each pixel the average of what it covers,
 * over `under` where the picture is transparent; `shape` rounds its corners (radius in output
 * pixels, `sx` and `sy` the output pixel's size) or makes it a circle.
 */
function resample(pixels: Pixels, crop: { x: number; y: number; w: number; h: number }, width: number, height: number, under: number, radius: number, circle: boolean, sx: number, sy: number) {
  const out = new Int32Array(width * height)
  const src = pixels.rgba
  const ur = (under >> 16) & 255
  const ug = (under >> 8) & 255
  const ub = under & 255
  for (let y = 0; y < height; y++) {
    const fy0 = crop.y + (y * crop.h) / height
    const fy1 = crop.y + ((y + 1) * crop.h) / height
    const y0 = Math.min(pixels.height - 1, Math.floor(fy0))
    const y1 = Math.min(pixels.height, Math.max(y0 + 1, Math.ceil(fy1)))
    for (let x = 0; x < width; x++) {
      const fx0 = crop.x + (x * crop.w) / width
      const fx1 = crop.x + ((x + 1) * crop.w) / width
      const x0 = Math.min(pixels.width - 1, Math.floor(fx0))
      const x1 = Math.min(pixels.width, Math.max(x0 + 1, Math.ceil(fx1)))
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      let n = 0
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const at = (py * pixels.width + px) * 4
          const alpha = src[at + 3]! / 255
          r += src[at]! * alpha
          g += src[at + 1]! * alpha
          b += src[at + 2]! * alpha
          a += alpha
          n++
        }
      }
      const coverage = a / Math.max(1, n)
      const keep = shapeCoverage(x, y, width, height, radius, circle, sx, sy)
      const solid = coverage * keep
      const cr = a > 0 ? r / a : 0
      const cg = a > 0 ? g / a : 0
      const cb = a > 0 ? b / a : 0
      out[y * width + x] = (Math.round(cr * solid + ur * (1 - solid)) << 16) | (Math.round(cg * solid + ug * (1 - solid)) << 8) | Math.round(cb * solid + ub * (1 - solid))
    }
  }
  return out
}

/** How much of output pixel (x, y) is inside the rounded rectangle or circle, 0 to 1, 4 by 4 sampled. */
function shapeCoverage(x: number, y: number, width: number, height: number, radius: number, circle: boolean, sx: number, sy: number) {
  const w = width * sx
  const h = height * sy
  if (circle) {
    const r = Math.min(w, h) / 2
    const cx = w / 2
    const cy = h / 2
    let inside = 0
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < 4; i++) {
        const dx = (x + (i + 0.5) / 4) * sx - cx
        const dy = (y + (j + 0.5) / 4) * sy - cy
        if (dx * dx + dy * dy <= r * r) {
          inside++
        }
      }
    }
    return inside / 16
  }
  if (radius <= 0) {
    return 1
  }
  const px = (x + 0.5) * sx
  const py = (y + 0.5) * sy
  const nearX = px < radius + sx || px > w - radius - sx
  const nearY = py < radius + sy || py > h - radius - sy
  if (!nearX || !nearY) {
    return 1
  }
  let inside = 0
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      const qx = (x + (i + 0.5) / 4) * sx
      const qy = (y + (j + 0.5) / 4) * sy
      const cx = Math.max(radius, Math.min(w - radius, qx))
      const cy = Math.max(radius, Math.min(h - radius, qy))
      const dx = qx - cx
      const dy = qy - cy
      if (dx * dx + dy * dy <= radius * radius) {
        inside++
      }
    }
  }
  return inside / 16
}

/** A soft version of `samples`: a coarse grid of averages, blended back up. */
function blur(samples: Int32Array, width: number, height: number) {
  const gw = Math.max(1, Math.ceil(width / 5))
  const gh = Math.max(1, Math.ceil(height / 5))
  const grid = new Float64Array(gw * gh * 3)
  const counts = new Float64Array(gw * gh)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const g = Math.min(gh - 1, Math.floor((y * gh) / height)) * gw + Math.min(gw - 1, Math.floor((x * gw) / width))
      const color = samples[y * width + x]!
      grid[g * 3] = grid[g * 3]! + ((color >> 16) & 255)
      grid[g * 3 + 1] = grid[g * 3 + 1]! + ((color >> 8) & 255)
      grid[g * 3 + 2] = grid[g * 3 + 2]! + (color & 255)
      counts[g] = counts[g]! + 1
    }
  }
  for (let g = 0; g < gw * gh; g++) {
    const n = Math.max(1, counts[g]!)
    grid[g * 3] = grid[g * 3]! / n
    grid[g * 3 + 1] = grid[g * 3 + 1]! / n
    grid[g * 3 + 2] = grid[g * 3 + 2]! / n
  }
  const out = new Int32Array(width * height)
  for (let y = 0; y < height; y++) {
    const fy = Math.max(0, Math.min(gh - 1, ((y + 0.5) * gh) / height - 0.5))
    const gy0 = Math.floor(fy)
    const gy1 = Math.min(gh - 1, gy0 + 1)
    const ty = fy - gy0
    for (let x = 0; x < width; x++) {
      const fx = Math.max(0, Math.min(gw - 1, ((x + 0.5) * gw) / width - 0.5))
      const gx0 = Math.floor(fx)
      const gx1 = Math.min(gw - 1, gx0 + 1)
      const tx = fx - gx0
      let color = 0
      for (let c = 0; c < 3; c++) {
        const top = grid[(gy0 * gw + gx0) * 3 + c]! * (1 - tx) + grid[(gy0 * gw + gx1) * 3 + c]! * tx
        const low = grid[(gy1 * gw + gx0) * 3 + c]! * (1 - tx) + grid[(gy1 * gw + gx1) * 3 + c]! * tx
        color = (color << 8) | Math.round(top * (1 - ty) + low * ty)
      }
      out[y * width + x] = color
    }
  }
  return out
}

/** The proxy under a scrim: 35% toward black, a little greyer. */
function darken(proxy: Int32Array) {
  const out = new Int32Array(proxy.length)
  for (let at = 0; at < proxy.length; at++) {
    const color = proxy[at]!
    const grey = luma(color) * 255
    let r = ((color >> 16) & 255) * 0.8 + grey * 0.2
    let g = ((color >> 8) & 255) * 0.8 + grey * 0.2
    let b = (color & 255) * 0.8 + grey * 0.2
    r *= 0.65
    g *= 0.65
    b *= 0.65
    out[at] = (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)
  }
  return out
}

/** RGBA for a kitty image of `width` by `height`: the crop, corners blended into `under`, opaque. */
function kittyPixels(pixels: Pixels, crop: { x: number; y: number; w: number; h: number }, width: number, height: number, under: number, radius: number, circle: boolean) {
  const colors = resample(pixels, crop, width, height, under, radius, circle, 1, 1)
  const out = new Uint8Array(width * height * 4)
  for (let at = 0; at < colors.length; at++) {
    const color = colors[at]!
    out[at * 4] = (color >> 16) & 255
    out[at * 4 + 1] = (color >> 8) & 255
    out[at * 4 + 2] = color & 255
    out[at * 4 + 3] = 255
  }
  return out
}

// ─── Entries ──────────────────────────────────────────────────────────────

function createEntry(key: string, base: string, columns: number, rows: number, under: number, circle: boolean, group: string): Entry {
  const entry: Entry = {
    key, base, state: LOADING, columns, rows, under, circle, samples: null, proxy: null, dark: null, image: null, bytes: columns * rows * 8 + 256,
    lastFrame: -1, readyAt: -1, shownLoading: false, sourceWidth: 0, sourceHeight: 0, abort: null, group,
    layer: SHIMMER, offX: 0, offY: 0, fade: 1, shimmer: -1, sibling: null,
    tileA: under, tileB: under, glow: under, shade: () => 0,
  }
  const lighter = luma(under) < 0.5 ? 0xffffff : 0x000000
  entry.tileA = mixRgb(under, lighter, 0.1)
  entry.tileB = mixRgb(under, lighter, 0.04)
  entry.glow = mixRgb(under, lighter, 0.2)
  entry.shade = (x, y) => shadeEntry(entry, x, y)
  return entry
}

/** The loading tile at a sample: a soft diagonal gradient, and a band of light while it shimmers. */
function tileAt(entry: Entry, x: number, y: number) {
  const across = entry.columns + entry.rows * 2
  const t = (x + y) / Math.max(1, across)
  let color = mixRgb(entry.tileA, entry.tileB, t)
  if (entry.shimmer >= 0) {
    const band = 1 - Math.min(1, Math.abs(t - entry.shimmer) * 5)
    if (band > 0) {
      color = mixRgb(color, entry.glow, band * band)
    }
  }
  return color
}

function shadeEntry(entry: Entry, x: number, y: number) {
  const sx = x + entry.offX
  const sy = y + entry.offY
  const at = sy * entry.columns + sx
  switch (entry.layer) {
    case SHOW: {
      const sample = entry.samples![at] ?? entry.under
      return entry.fade >= 1 ? sample : mixRgb(tileAt(entry, sx, sy), sample, entry.fade)
    }
    case PROXY:
      return entry.proxy![at] ?? entry.under
    case DARK:
      return entry.dark![at] ?? entry.under
    case SCALED: {
      const from = entry.sibling!
      const fx = Math.min(from.columns - 1, Math.floor((sx * from.columns) / entry.columns))
      const fy = Math.min(from.rows * 2 - 1, Math.floor((sy * from.rows * 2) / (entry.rows * 2)))
      return from.samples![fy * from.columns + fx] ?? entry.under
    }
    default:
      return tileAt(entry, sx, sy)
  }
}

/** Fills an entry from decoded pixels: samples, proxy and, in kitty mode, the image. */
function fillEntry(st: { cell: { w: number; h: number } }, entry: Entry, pixels: Pixels, kitty: boolean, contain: boolean) {
  const cw = st.cell.w
  const ch = st.cell.h
  const aspect = (entry.columns * cw) / (entry.rows * ch)
  const crop = contain ? { x: 0, y: 0, w: pixels.width, h: pixels.height } : coverCrop(pixels.width, pixels.height, aspect)
  const radius = entry.circle ? 0 : Math.min(0.6 * ch, (entry.rows * ch) / 3)
  const samples = resample(pixels, crop, entry.columns, entry.rows * 2, entry.under, radius / cw > 0 ? radius : 0, entry.circle, cw, ch / 2)
  entry.samples = samples
  entry.proxy = blur(samples, entry.columns, entry.rows * 2)
  entry.dark = darken(entry.proxy)
  entry.bytes = samples.length * 12 + 256
  if (kitty) {
    const scale = Math.min(1, 768 / Math.max(entry.columns * cw, entry.rows * ch))
    const width = Math.max(1, Math.round(entry.columns * cw * scale))
    const height = Math.max(1, Math.round(entry.rows * ch * scale))
    entry.image = createImage(kittyPixels(pixels, crop, width, height, entry.under, radius * scale, entry.circle), width, height)
    entry.bytes += width * height * 4
  }
  entry.sourceWidth = pixels.sourceWidth
  entry.sourceHeight = pixels.sourceHeight
  entry.state = READY
}

function remember(st: ImageState, store: Store, entry: Entry) {
  store.entries.set(entry.key, entry)
  store.bytes += entry.bytes
}

/** Drops the least recently drawn entries until the store is within its budget. */
function evict(st: ImageState, store: Store, frame: number) {
  if (store.bytes <= store.budget && store.entries.size <= MAX_ENTRIES) {
    return
  }
  for (const entry of store.entries.values()) {
    if (store.bytes <= store.budget && store.entries.size <= MAX_ENTRIES) {
      break
    }
    if (entry.lastFrame === frame) {
      continue
    }
    drop(st, store, entry)
  }
}

function drop(st: ImageState, store: Store, entry: Entry) {
  store.entries.delete(entry.key)
  store.bytes -= entry.bytes
  if (store.latest.get(entry.base) === entry) {
    store.latest.delete(entry.base)
  }
  entry.abort?.abort()
  if (entry.image?.sent) {
    st.deletes.push(entry.image.id)
  }
}

/** Forgets every picture: the theme changed, so every corner's colour did too. */
function clearAll(st: ImageState) {
  for (const store of [st.store, st.viewer]) {
    for (const entry of [...store.entries.values()]) {
      drop(st, store, entry)
    }
  }
  st.surfaces.clear()
}

/**
 * Whether a message is a film the terminal shows only as its ▶ tile: a video or GIF from a real
 * chat. The image worker reads pictures, never films, so its file is never decoded or prefetched.
 */
function filmOnly(st: ImageState, message: Message) {
  const kind = visualKind(message)
  return !st.synthetic && (kind === "video" || kind === "gif")
}

/** Whether the viewer shows this message as a ▶ tile instead of decoded pixels. */
function viewerFilm(ctx: Ctx, message: Message) {
  const st = states.get(ctx.ui)
  return !!st && filmOnly(st, message)
}

/** What the source is asked for a message's picture. */
function requestFor(st: ImageState, message: Message, key: string, edge: number, group: string): PixelRequest {
  const kind = visualKind(message)
  const request: PixelRequest = { key, path: "", kind: kind === "video" || kind === "gif" ? "poster" : "image", edge, group }
  if (st.synthetic) {
    request.seed = DEMO_PICTURES[message.id] ?? (kind === "sticker" ? "sticker" : kind === "video" || kind === "gif" ? "poster" : `screenshot:${message.id.length % 5}`)
  } else if (!filmOnly(st, message)) {
    request.path = acceptMediaPath(message.local_path ?? "")
  }
  return request
}

/** Where a message's media is: on this computer, still to download, or gone from WhatsApp. */
function availability(st: ImageState, message: Message): "local" | "remote" | "gone" {
  if (message.media_unavailable) {
    return "gone"
  }
  if (st.synthetic) {
    return DEMO_REMOTE.has(message.id) ? "remote" : "local"
  }
  return message.local_path && acceptMediaPath(message.local_path) ? "local" : "remote"
}

/** Starts reading an entry's pixels; it fills in, or fails, when the source answers. */
function load(st: ImageState, store: Store, entry: Entry, request: PixelRequest, kitty: boolean, contain: boolean) {
  const source = st.source
  if (!source) {
    return
  }
  const abort = new AbortController()
  entry.abort = abort
  void source.request(request, abort.signal).then((pixels) => {
    entry.abort = null
    if (store.entries.get(entry.key) !== entry) {
      return
    }
    if (!pixels) {
      const tries = (st.failures.get(entry.base) ?? 0) + 1
      st.failures.set(entry.base, tries)
      // A job dropped for another chat, or a busy worker's expired one, may try again.
      if (abort.signal.aborted || entry.group !== st.group || tries < 3) {
        drop(st, store, entry)
      } else {
        entry.state = FAILED
      }
      st.redraw()
      return
    }
    store.bytes -= entry.bytes
    fillEntry(st, entry, pixels, kitty, contain)
    store.bytes += entry.bytes
    store.latest.set(entry.base, entry)
    st.failures.delete(entry.base)
    st.redraw()
  }, () => {
    entry.abort = null
    if (store.entries.get(entry.key) === entry) {
      entry.state = FAILED
      st.redraw()
    }
  })
}

// Each picture's key, built once per size and surface and kept on its message.
interface KeyMemo {
  columns: number
  rows: number
  under: number
  kitty: boolean
  group: string
  key: string
  base: string
}
const keys = new WeakMap<Message, KeyMemo>()

function keyFor(message: Message, group: string, columns: number, rows: number, under: number, kitty: boolean) {
  let memo = keys.get(message)
  if (!memo || memo.columns !== columns || memo.rows !== rows || memo.under !== under || memo.kitty !== kitty || memo.group !== group) {
    const base = `${group}\u0001${message.id}\u0001${under}`
    memo = { columns, rows, under, kitty, group, base, key: `${base}\u0001${columns}x${rows}\u0001${kitty ? "k" : "b"}` }
    keys.set(message, memo)
  }
  return memo
}

/** The entry for a message's picture at this size and surface, created and requested on first ask. */
function entryFor(ctx: Ctx, st: ImageState, message: Message, columns: number, rows: number, under: number, circle: boolean, avatar: Chat | null) {
  const kitty = imageModeOf(ctx) === "kitty"
  const group = avatar ? "" : st.group
  const memo = avatar ? avatarKey(avatar, columns, rows, under, kitty) : keyFor(message, group, columns, rows, under, kitty)
  const store = st.store
  let entry = store.entries.get(memo.key)
  if (!entry) {
    entry = createEntry(memo.key, memo.base, columns, rows, under, circle, group)
    remember(st, store, entry)
    const edge = kitty ? Math.min(1024, Math.ceil(Math.max(columns * st.cell.w, rows * st.cell.h) * 1.25)) : avatar ? 64 : 256
    let request: PixelRequest
    if (avatar) {
      request = { key: memo.key, path: "", kind: "image", edge: Math.max(64, edge), group: "", avatar: true }
      if (st.synthetic) {
        request.seed = `avatar:${Number((avatar.avatar_path ?? "").slice(-5, -4)) || 0}`
      } else {
        request.path = acceptMediaPath(avatar.avatar_path ?? "", "avatar")
      }
    } else {
      request = requestFor(st, message, memo.key, edge, group)
    }
    load(st, store, entry, request, kitty, visualKind(message) === "sticker")
    evict(st, store, ctx.frame.generation)
  } else if (entry.lastFrame !== ctx.frame.generation) {
    // Most recently drawn last: the store's order is its eviction order.
    store.entries.delete(memo.key)
    store.entries.set(memo.key, entry)
  }
  entry.lastFrame = ctx.frame.generation
  return entry
}

const avatarKeys = new WeakMap<Chat, KeyMemo>()

function avatarKey(chat: Chat, columns: number, rows: number, under: number, kitty: boolean) {
  let memo = avatarKeys.get(chat)
  if (!memo || memo.columns !== columns || memo.rows !== rows || memo.under !== under || memo.kitty !== kitty) {
    const base = `avatar\u0001${chat.account}\u0001${chat.jid}\u0001${chat.avatar_path ?? ""}\u0001${under}`
    memo = { columns, rows, under, kitty, group: "", base, key: `${base}\u0001${columns}x${rows}\u0001${kitty ? "k" : "b"}` }
    avatarKeys.set(chat, memo)
  }
  return memo
}

// ─── Drawing ──────────────────────────────────────────────────────────────

/** Cells kept from outside the clip while kitty placeholders are written over a whole image. */
let keptChars = new Uint32Array(0)
let keptStyles = new Uint32Array(0)
let keptWidths = new Uint8Array(0)

/**
 * Draws a kitty image at its whole rect, so each placeholder names its own row and column, then
 * puts back every cell outside `clip`: what is drawn around the timeline is never a picture.
 */
function drawKitty(frame: Frame, rect: Rect, clip: Rect, image: Image, under: number) {
  const cells = frame.cells
  const x0 = Math.max(0, rect.x)
  const x1 = Math.min(cells.columns, rect.x + rect.columns)
  const need = Math.max(0, x1 - x0) * Math.max(0, rect.rows)
  if (keptChars.length < need) {
    keptChars = new Uint32Array(need)
    keptStyles = new Uint32Array(need)
    keptWidths = new Uint8Array(need)
  }
  let at = 0
  for (let y = rect.y; y < rect.y + rect.rows; y++) {
    if (y < 0 || y >= cells.rows) {
      continue
    }
    const inside = y >= clip.y && y < clip.y + clip.rows
    for (let x = x0; x < x1; x++) {
      if (inside && x >= clip.x && x < clip.x + clip.columns) {
        continue
      }
      const index = y * cells.columns + x
      keptChars[at] = cells.chars[index]!
      keptStyles[at] = cells.styles[index]!
      keptWidths[at] = cells.widths[index]!
      at++
    }
  }
  drawImage(frame, rect, image)
  // The placeholders' background is the surface under the picture, not the terminal's own: where
  // the terminal fits the picture a little inside its cells, the edge it leaves matches.
  const placed = frame.graphics ? frame.styles.colors(image.id, under) : -1
  at = 0
  for (let y = rect.y; y < rect.y + rect.rows; y++) {
    if (y < 0 || y >= cells.rows) {
      continue
    }
    const inside = y >= clip.y && y < clip.y + clip.rows
    for (let x = x0; x < x1; x++) {
      if (inside && x >= clip.x && x < clip.x + clip.columns) {
        if (placed >= 0) {
          cells.styles[y * cells.columns + x] = placed
        }
        continue
      }
      const index = y * cells.columns + x
      cells.chars[index] = keptChars[at]!
      cells.styles[index] = keptStyles[at]!
      cells.widths[index] = keptWidths[at]!
      at++
    }
  }
}

/** The part of `rect` inside `clip`, into `out`. */
const visible: Rect = { x: 0, y: 0, columns: 0, rows: 0 }
const spare: Rect = { x: 0, y: 0, columns: 0, rows: 0 }

/** A rect for one call, reused: what a frame passes without allocating. */
function scratch(x: number, y: number, columns: number, rows: number) {
  spare.x = x
  spare.y = y
  spare.columns = columns
  spare.rows = rows
  return spare
}

function intersect(rect: Rect, clip: Rect, out: Rect) {
  const x0 = Math.max(rect.x, clip.x)
  const y0 = Math.max(rect.y, clip.y)
  out.x = x0
  out.y = y0
  out.columns = Math.max(0, Math.min(rect.x + rect.columns, clip.x + clip.columns) - x0)
  out.rows = Math.max(0, Math.min(rect.y + rect.rows, clip.y + clip.rows) - y0)
  return out.columns > 0 && out.rows > 0
}

/** Runs an entry's shader over the visible part of `rect`, in `layer`. */
function shadeIn(ctx: Ctx, entry: Entry, rect: Rect, clip: Rect, layer: number) {
  if (!intersect(rect, clip, visible)) {
    return
  }
  entry.layer = layer
  entry.offX = visible.x - rect.x
  entry.offY = (visible.y - rect.y) * 2
  drawShader(ctx.frame, visible, entry.shade)
}

/** The colour a cell of an entry shows, averaged over its two halves, in `layer`. */
function cellColor(entry: Entry, column: number, row: number, layer: number) {
  entry.layer = layer
  entry.offX = 0
  entry.offY = 0
  const top = shadeEntry(entry, column, row * 2)
  const low = shadeEntry(entry, column, row * 2 + 1)
  return mixRgb(top, low, 0.5)
}

/**
 * Text over a picture, each cell in its own packed colours so a screen of them adds no styles:
 * `fg` on `bg(column)`. Returns the column after it.
 */
function overlayText(ctx: Ctx, x: number, y: number, value: string, fg: number, bg: number, clip: Rect) {
  const cells = ctx.frame.cells
  const styles = ctx.frame.styles
  let column = x
  for (let at = 0; at < value.length; ) {
    const packed = clusterAt(value, at)
    const end = clusterEnd(packed)
    const width = clusterWidth(packed)
    if (column >= clip.x && column + width <= clip.x + clip.columns && y >= clip.y && y < clip.y + clip.rows && width === 1) {
      setCluster(cells, column, y, charOf(value, at, end), styles.rgb(fg, bg))
    }
    column += width
    at = end
  }
  return column
}

/** Text over a picture, each cell on the colour the picture has there in `layer`. */
function overlayOn(ctx: Ctx, entry: Entry, rect: Rect, clip: Rect, x: number, y: number, value: string, fg: number, layer: number) {
  if (y < clip.y || y >= clip.y + clip.rows) {
    return
  }
  const styles = ctx.frame.styles
  let column = x
  for (let at = 0; at < value.length; ) {
    const packed = clusterAt(value, at)
    const end = clusterEnd(packed)
    if (clusterWidth(packed) === 1 && column >= clip.x && column < clip.x + clip.columns && column >= rect.x && column < rect.x + rect.columns) {
      const bg = cellColor(entry, column - rect.x, y - rect.y, layer)
      setCluster(ctx.frame.cells, column, y, charOf(value, at, end), styles.rgb(fg, bg))
    }
    column += clusterWidth(packed)
    at = end
  }
}

/** One-character strings, made once each: what overlay text is written with. */
const CHARS = new Map<number, string>()

function charOf(value: string, at: number, end: number) {
  if (end - at !== 1) {
    return value.slice(at, end)
  }
  const code = value.charCodeAt(at)
  let char = CHARS.get(code)
  if (char === undefined) {
    char = value[at]!
    CHARS.set(code, char)
  }
  return char
}

/** A label in a dark glass capsule over a picture, with half-block caps into the picture's colour. */
function overlayCapsule(ctx: Ctx, entry: Entry, rect: Rect, clip: Rect, x: number, y: number, value: string, width: number, bold: number) {
  const row = y - rect.y
  const leftUnder = cellColor(entry, Math.max(0, x - 1 - rect.x), row, entry.state === READY ? PROXY : SHIMMER)
  const rightUnder = cellColor(entry, Math.min(entry.columns - 1, x + width - rect.x), row, entry.state === READY ? PROXY : SHIMMER)
  const glass = mixRgb(mixRgb(leftUnder, rightUnder, 0.5), 0x000000, 0.6)
  const styles = ctx.frame.styles
  // Over a kitty picture a half block can't take the picture's own pixels, only their blur, which
  // shows as a stray block: there the capsule ends square, a cell of glass each side.
  const square = imageModeOf(ctx) === "kitty" && !!entry.image
  if (x - 1 >= clip.x && y >= clip.y && y < clip.y + clip.rows) {
    setCluster(ctx.frame.cells, x - 1, y, square ? " " : "▐", styles.rgb(glass, square ? glass : leftUnder))
  }
  const end = overlayText(ctx, x, y, value, bold, glass, clip)
  if (end < clip.x + clip.columns && y >= clip.y && y < clip.y + clip.rows) {
    setCluster(ctx.frame.cells, end, y, square ? " " : "▌", styles.rgb(glass, square ? glass : rightUnder))
  }
}

/** Labels kept on each message, built once: "◫ 245 KB", "+3", "0:42". */
interface TileLabels {
  extra: number
  glyph: string
  size: string
  loading: string
  more: string
  length: string
  download: string
}
const labels = new WeakMap<Message, TileLabels>()

function labelsOf(ctx: Ctx, message: Message, extra: number) {
  let known = labels.get(message)
  if (!known || known.extra !== extra) {
    const g = ctx.g
    const kind = glyphKind(message)
    const glyph = g.kinds[kind] ?? g.imageTile
    const size = bytes(message.file_size)
    known = {
      extra, glyph, size, loading: size ? `${glyph}  ${size}` : glyph, more: extra > 0 ? `+${extra}` : "",
      length: message.duration ? duration(message.duration) : "", download: `${g.download} Download${size ? ` · ${size}` : ""}`,
    }
    labels.set(message, known)
  }
  return known
}

const FG_LIGHT = 0xf4f5f8

/**
 * Draws a bubble's picture over its image rows: `rect` is the whole image, which may reach past
 * `clip`, the timeline pane. `index` is the message's, for its hit regions.
 */
function drawImageRows(ctx: Ctx, rect: Rect, clip: Rect, message: Message, album: Message[] | null, index: number, surface: number, look: { selected: boolean; veiled: boolean }) {
  const st = states.get(ctx.ui)
  if (!st || imageModeOf(ctx) === "off" || rect.columns <= 0 || rect.rows <= 0) {
    return
  }
  prepare(ctx, st)
  const under = surfaceRgb(ctx, st, surface)
  const items = album && album.length > 1 ? album : null
  // As many tiles as pictures have arrived, up to 4; the last says how many more the album has.
  const count = layoutTiles(rect, items ? Math.min(4, items.length) : 1)
  const total = items ? Math.max(items.length, items[0]!.album_count ?? 0) : 1
  for (let tile = 0; tile < count; tile++) {
    const item = items ? items[tile] : message
    const tileRect = tileRects[tile]!
    if (!item) {
      continue
    }
    const more = items && tile === 3 && total > 4 ? total - 3 : 0
    // The tile's tap first, so a Download button drawn on it is on top.
    if (index >= 0) {
      hitRect(ctx.ui.touch, tileRect, clip, "img.open", index, TILE_TEXT[tile]!, LONG | NOHOVER | NOPRESS)
    }
    drawTile(ctx, st, tileRect, clip, item, index >= 0 ? index + tile : -1, under, look.veiled, more)
  }
  if (!look.veiled && imageCarriesMeta(message, items)) {
    const last = Math.max(0, Math.min(count, items ? items.length : 1) - 1)
    drawImageMeta(ctx, st, rect, clip, items ? items[items.length - 1]! : message, items ? items[last]! : message, last, under)
  }
}

/** One picture of a bubble, in whatever state it is in. */
function drawTile(ctx: Ctx, st: ImageState, rect: Rect, clip: Rect, message: Message, index: number, under: number, veiled: boolean, more: number) {
  const { s, frame } = ctx
  const where = availability(st, message)
  const text = labelsOf(ctx, message, more)
  if (where !== "local") {
    // Nothing to draw yet: a recessed tile that says why, with a Download button when it can be.
    if (!intersect(rect, clip, visible)) {
      return
    }
    // Under a sheet the tile is only its darkened colour: no button or name shows through.
    const inset = veiled ? mixRgb(under, 0x000000, 0.55) : mixRgb(under, luma(under) < 0.5 ? 0x000000 : 0xffffff, 0.22)
    const fg = st.fg
    const style = frame.styles.rgb(inset, inset)
    for (let y = visible.y; y < visible.y + visible.rows; y++) {
      for (let x = visible.x; x < visible.x + visible.columns; x++) {
        setCluster(frame.cells, x, y, " ", style)
      }
    }
    if (veiled) {
      return
    }
    const middle = rect.y + Math.floor((rect.rows - 1) / 2)
    const quiet = mixRgb(fg, inset, 0.45)
    if (where === "remote") {
      const label = text.download
      const x = rect.x + Math.max(1, Math.floor((rect.columns - label.length) / 2))
      const accent = st.accent
      const inside = scratch(rect.x, clip.y, rect.columns - 1, clip.rows)
      if (middle >= clip.y && middle < clip.y + clip.rows) {
        const cap = frame.styles.rgb(accent, inset)
        setCluster(frame.cells, x - 1, middle, ctx.g.capLeft, cap)
        drawRoundPacked(ctx, x - 1, middle, LEFT | BOTH, cap, clip)
        const end = overlayText(ctx, x, middle, label, st.bg, accent, inside)
        const last = Math.min(end, rect.x + rect.columns - 1)
        setCluster(frame.cells, last, middle, ctx.g.capRight, cap)
        drawRoundPacked(ctx, last, middle, RIGHT | BOTH, cap, clip)
        const tall = rect.rows > 4 ? 1 : 0
        hitRect(ctx.ui.touch, scratch(x - 1, middle - tall, Math.min(end - x + 2, rect.columns), 1 + tall * 2), clip, "img.download", index)
      }
      if (rect.rows >= 5 && message.filename && message.filename.length <= rect.columns - 2) {
        overlayText(ctx, rect.x + Math.floor((rect.columns - message.filename.length) / 2), middle + 2, message.filename, quiet, inset, clip)
      }
    } else {
      const label = rect.columns >= 24 ? "No longer on WhatsApp" : "Unavailable"
      overlayText(ctx, rect.x + Math.max(0, Math.floor((rect.columns - label.length) / 2)), middle, label, quiet, inset, clip)
    }
    return
  }
  const moving = visualKind(message)
  if ((moving === "video" || moving === "gif") && !st.synthetic) {
    // The image worker reads pictures, not films: a video is a dark tile with its ▶ and length.
    drawFilmTile(ctx, rect, clip, message, under, veiled, text)
    return
  }
  const entry = entryFor(ctx, st, message, rect.columns, rect.rows, under, false, null)
  const mode = imageModeOf(ctx)
  if (entry.state === FAILED && (moving === "video" || moving === "gif")) {
    drawFilmTile(ctx, rect, clip, message, under, veiled, text)
    return
  }
  if (entry.state === FAILED) {
    shadeIn(ctx, entry, rect, clip, SHIMMER)
    const label = rect.columns >= 21 ? "Preview unavailable" : "Unavailable"
    const middle = rect.y + Math.floor((rect.rows - 1) / 2)
    const x = rect.x + Math.max(0, Math.floor((rect.columns - label.length) / 2))
    overlayOn(ctx, entry, rect, clip, x, middle, label, mixRgb(st.fg, entry.tileA, 0.45), SHIMMER)
    return
  }
  if (entry.state === LOADING) {
    const sibling = st.store.latest.get(entry.base)
    if (sibling && sibling !== entry && sibling.state === READY) {
      // The same picture at its old size, while this size decodes: no flash on a resize.
      if (veiled || mode !== "kitty" || !sibling.image) {
        entry.sibling = sibling
        shadeIn(ctx, entry, rect, clip, SCALED)
      } else {
        drawKitty(frame, rect, clip, sibling.image, entry.under)
      }
      return
    }
    entry.shownLoading = true
    entry.shimmer = !ctx.ui.prefs.reduceMotion && !veiled ? (pace(ctx, MOTION.spinner) % 14) / 10 - 0.2 : -1
    shadeIn(ctx, entry, rect, clip, SHIMMER)
    if (!veiled && rect.rows >= 3) {
      const label = text.loading
      const middle = rect.y + Math.floor((rect.rows - 1) / 2)
      const x = rect.x + Math.max(0, Math.floor((rect.columns - label.length) / 2))
      overlayOn(ctx, entry, rect, clip, x, middle, label, mixRgb(st.fg, entry.tileA, 0.4), SHIMMER)
    }
    return
  }
  if (veiled) {
    // Under a sheet: the soft proxy, already dark, so no placeholder ever sits under a sheet.
    shadeIn(ctx, entry, rect, clip, DARK)
    return
  }
  if (mode === "kitty" && entry.image) {
    drawKitty(frame, rect, clip, entry.image, entry.under)
  } else {
    if (entry.readyAt === -1) {
      entry.readyAt = entry.shownLoading && !ctx.ui.prefs.reduceMotion ? frame.time : -2
    }
    entry.fade = entry.readyAt < 0 ? 1 : Math.min(1, (frame.time - entry.readyAt) / MOTION.fade)
    if (entry.fade < 1) {
      frame.animate()
    }
    shadeIn(ctx, entry, rect, clip, SHOW)
  }
  drawOverlays(ctx, entry, rect, clip, message, text, more)
}

/** A video or GIF with no poster: a dark tile, ▶ in the middle, its length or GIF in a corner. */
function drawFilmTile(ctx: Ctx, rect: Rect, clip: Rect, message: Message, under: number, veiled: boolean, text: { length: string }) {
  if (!intersect(rect, clip, visible)) {
    return
  }
  const frame = ctx.frame
  const dark = mixRgb(under, 0x000000, veiled ? 0.7 : 0.55)
  const style = frame.styles.rgb(dark, dark)
  for (let y = visible.y; y < visible.y + visible.rows; y++) {
    for (let x = visible.x; x < visible.x + visible.columns; x++) {
      setCluster(frame.cells, x, y, " ", style)
    }
  }
  if (veiled) {
    return
  }
  const middle = rect.y + Math.floor((rect.rows - 1) / 2)
  if (rect.columns >= 3) {
    overlayText(ctx, rect.x + Math.floor((rect.columns - 1) / 2), middle, ctx.g.play, FG_LIGHT, dark, clip)
  }
  const tag = visualKind(message) === "gif" ? "GIF" : text.length
  if (tag && rect.rows >= 3 && rect.columns >= tag.length + 4) {
    overlayText(ctx, rect.x + 2, rect.y + rect.rows - 1, tag, mixRgb(FG_LIGHT, dark, 0.2), dark, clip)
  }
}

/** What sits on a picture: a video's ▶ and length, a GIF's tag, an album's +N. */
function drawOverlays(ctx: Ctx, entry: Entry, rect: Rect, clip: Rect, message: Message, text: { more: string; length: string }, more: number) {
  const kind = visualKind(message)
  const middle = rect.y + Math.floor((rect.rows - 1) / 2)
  if (more > 0) {
    shadeIn(ctx, entry, rect, clip, DARK)
    overlayOn(ctx, entry, rect, clip, rect.x + Math.floor((rect.columns - text.more.length) / 2), middle, text.more, FG_LIGHT, DARK)
    return
  }
  if (kind === "video" || kind === "gif") {
    if (rect.columns >= 6 && rect.rows >= 3) {
      overlayCapsule(ctx, entry, rect, clip, rect.x + Math.floor((rect.columns - 3) / 2), middle, ` ${ctx.g.play} `, 3, FG_LIGHT)
    }
    const tag = kind === "gif" ? "GIF" : text.length
    if (tag && rect.rows >= 4 && rect.columns >= tag.length + 4) {
      overlayCapsule(ctx, entry, rect, clip, rect.x + 2, rect.y + rect.rows - 1, tag, tag.length, FG_LIGHT)
    }
  }
}

/** A captionless picture's star, time and ticks, kept per message: built when they change, not each frame. */
interface MetaLabel {
  stamp: string
  text: string
  width: number
}
const metaLabels = new WeakMap<Message, MetaLabel>()

function metaLabel(ctx: Ctx, message: Message) {
  const format = ctx.client.state.timeFormat
  const status = message.from_me ? message.status || "sent" : ""
  const stamp = `${format}\u0001${status}\u0001${message.starred ? 1 : 0}\u0001${ctx.g.star}`
  let known = metaLabels.get(message)
  if (!known || known.stamp !== stamp) {
    const tick = status ? ctx.g.ticks[status] ?? ctx.g.ticks.sent ?? "" : ""
    const time = clock(message.timestamp, format)
    const text = `${message.starred ? ctx.g.star + " " : ""}${time}${tick ? " " + tick : ""}`
    known = { stamp, text, width: widthOf(text) }
    metaLabels.set(message, known)
  }
  return known
}

/**
 * A captionless picture's time and ticks, in a dark glass capsule over the bottom-right corner of
 * its last tile, in every state: on the picture, its shimmer, or the recessed tile of one that
 * isn't on this computer, so the bubble needs no row of its own for them.
 */
function drawImageMeta(ctx: Ctx, st: ImageState, rect: Rect, clip: Rect, message: Message, item: Message, tile: number, under: number) {
  const label = metaLabel(ctx, message)
  const tileRect = tileRects[tile]!
  const x = rect.x + rect.columns - label.width - 2
  const y = rect.y + rect.rows - 1
  if (x - 1 < tileRect.x) {
    return
  }
  const entry = availability(st, item) === "local" ? st.store.entries.get(keyFor(item, st.group, tileRect.columns, tileRect.rows, under, imageModeOf(ctx) === "kitty").key) : undefined
  if (entry) {
    overlayCapsule(ctx, entry, tileRect, clip, x, y, label.text, label.width, FG_LIGHT)
    return
  }
  // The recessed tile of a picture that isn't here: the same capsule over its flat colour.
  const inset = mixRgb(under, luma(under) < 0.5 ? 0x000000 : 0xffffff, 0.22)
  const glass = mixRgb(inset, 0x000000, 0.45)
  const styles = ctx.frame.styles
  if (y < clip.y || y >= clip.y + clip.rows) {
    return
  }
  const cap = styles.rgb(glass, inset)
  if (x - 1 >= clip.x) {
    setCluster(ctx.frame.cells, x - 1, y, "▐", cap)
    drawRoundPacked(ctx, x - 1, y, LEFT | BOTH, cap, clip)
  }
  const end = overlayText(ctx, x, y, label.text, FG_LIGHT, glass, clip)
  if (end < clip.x + clip.columns) {
    setCluster(ctx.frame.cells, end, y, "▌", cap)
    drawRoundPacked(ctx, end, y, RIGHT | BOTH, cap, clip)
  }
}

/** Before a frame draws: round corners of another theme or cell size go, then the pending deletes. */
function startImages(ctx: Ctx) {
  const st = states.get(ctx.ui)
  if (st) {
    tidyRounds(ctx, st.deletes)
  }
  flushImageDeletes(ctx)
}

/**
 * Pending kitty deletes, sent once a frame whatever the image mode: pictures turned off in the
 * settings still leave the terminal's memory.
 */
function flushImageDeletes(ctx: Ctx) {
  const st = states.get(ctx.ui)
  if (!st || !st.deletes.length || !ctx.frame.graphics) {
    return
  }
  for (const id of st.deletes) {
    const command = `\x1b_Ga=d,d=I,i=${id},q=2\x1b\\`
    const bytes = new Uint8Array(command.length)
    for (let i = 0; i < command.length; i++) bytes[i] = command.charCodeAt(i)
    ctx.frame.graphicsOut.push(bytes)
  }
  st.deletes.length = 0
}

/**
 * Every picture this run sent the terminal, deleted: written straight to the terminal as the app
 * stops (quitting, or stepping aside for an account link), so none stays in its memory after.
 * The pictures decode again when the app comes back.
 */
function imagesFarewell(ui: Ui) {
  const st = states.get(ui)
  if (!st) {
    return ""
  }
  clearAll(st)
  clearRounds(ui, st.deletes)
  let out = ""
  for (const id of st.deletes) {
    out += `\x1b_Ga=d,d=I,i=${id},q=2\x1b\\`
  }
  st.deletes.length = 0
  return out
}

/** Once a frame: the theme's colours, pending kitty deletes, and the redraw to wake it with. */
function prepare(ctx: Ctx, st: ImageState) {
  st.redraw = ctx.redraw
  if (st.styles !== ctx.s) {
    if (st.styles) {
      clearAll(st)
    }
    st.styles = ctx.s
    st.fg = hexOf(ctx.s.tokens.fg)
    st.accent = hexOf(ctx.s.tokens.accent)
    st.bg = hexOf(ctx.s.tokens.bg)
  }
  flushImageDeletes(ctx)
}

/**
 * Draws a chat's picture in an avatar's rect: a circle 4 by 2, or 2 by 1 when compact. False
 * while it loads, when there is none, or when avatars are off: the initials draw instead.
 */
function drawAvatar(ctx: Ctx, rect: Rect, chat: Chat, surface: number) {
  const st = states.get(ctx.ui)
  if (!st || imageModeOf(ctx) === "off" || !ctx.ui.prefs.avatars || !ctx.client.state.showAvatars || !chat.avatar_path || rect.columns <= 0 || rect.rows <= 0) {
    return false
  }
  if (!st.synthetic && !acceptMediaPath(chat.avatar_path, "avatar")) {
    return false
  }
  // A face needs pixels: in half blocks a small avatar is a 4×4 smudge, so it keeps its initials
  // unless kitty draws it or it is big enough to read. Under a sheet a kitty face stays a face, in
  // its dark proxy as the pictures are: it never turns into initials while a menu is open.
  const kitty = imageModeOf(ctx) === "kitty"
  if (!kitty && (rect.columns < 8 || rect.rows < 4)) {
    return false
  }
  prepare(ctx, st)
  const under = surfaceRgb(ctx, st, surface)
  const entry = entryFor(ctx, st, placeholderMessage, rect.columns, rect.rows, under, true, chat)
  if (entry.state !== READY) {
    return false
  }
  const veiled = veiledByModal(ctx)
  if (imageModeOf(ctx) === "kitty" && entry.image && !veiled) {
    drawKitty(ctx.frame, rect, rect, entry.image, under)
  } else {
    shadeIn(ctx, entry, rect, rect, veiled ? DARK : SHOW)
  }
  return true
}

/** Whether the open dialog veils the screen, worked out once a frame. */
const veiling = { generation: -1, veiled: false }

/**
 * Whether a dialog veils what is behind it: a kitty picture can't darken with the rest, so under a
 * veil pictures and faces draw as their dark proxies. A popover with no scrim (an emoji grid, a
 * menu by its button) leaves them as they are.
 */
function veiledByModal(ctx: Ctx) {
  const modal = ctx.client.state.modal
  if (modal === null) {
    return false
  }
  if (veiling.generation !== ctx.frame.generation) {
    veiling.generation = ctx.frame.generation
    const dialog = dialogTable[modal]
    const options = dialog ? (dialog.sheetFor ? { ...dialog.sheet, ...dialog.sheetFor(ctx) } : dialog.sheet) : undefined
    veiling.veiled = !dialog || (options?.scrim ?? "veil") !== "none"
  }
  return veiling.veiled
}

const placeholderMessage: Message = { id: "", text: "", sender: "", timestamp: 0, from_me: false }

// ─── The viewer's pictures ────────────────────────────────────────────────

/**
 * A picture's decoded pixels for the viewer, at up to 768 pixels: null while they load or when
 * they can't, with `state` saying which. Neighbours are asked for the same way, to prefetch.
 */
function viewerPixels(ctx: Ctx, message: Message) {
  const st = states.get(ctx.ui)
  if (!st || !st.source || availability(st, message) !== "local" || filmOnly(st, message)) {
    return { pixels: null, state: FAILED }
  }
  const key = `${st.group}\u0001${message.id}`
  let known = st.originals.get(key)
  if (!known) {
    const abort = new AbortController()
    const entry: { pixels: Pixels | null; state: number; abort: AbortController; group: string; bytes: number; lastFrame: number } = { pixels: null, state: LOADING, abort, group: st.group, bytes: 0, lastFrame: ctx.frame.generation }
    known = entry
    st.originals.set(key, entry)
    const request = requestFor(st, message, `viewer\u0001${key}`, 768, st.group)
    void st.source.request(request, abort.signal).then((pixels) => {
      if (!pixels) {
        if (abort.signal.aborted) {
          st.originals.delete(key)
        } else {
          entry.state = FAILED
        }
      } else {
        entry.pixels = pixels
        entry.state = READY
        entry.bytes = pixels.rgba.length
        st.originalBytes += entry.bytes
        trimOriginals(st, ctx.frame.generation)
      }
      st.redraw()
    }, () => {
      entry.state = FAILED
      st.redraw()
    })
  }
  known.lastFrame = ctx.frame.generation
  return known
}

function trimOriginals(st: ImageState, frame: number) {
  for (const [key, original] of st.originals) {
    if (st.originalBytes <= VIEWER_BUDGET) {
      break
    }
    if (original.lastFrame >= frame - 1 || original.state !== READY) {
      continue
    }
    st.originals.delete(key)
    st.originalBytes -= original.bytes
  }
}

/** The cells a picture of `width` by `height` pixels takes, fitted inside `room`, its shape kept. */
function containFit(ui: Ui, width: number, height: number, room: Rect, out: Rect) {
  const cell = ui.prefs.cell
  const scale = Math.min((room.columns * cell.w) / Math.max(1, width), (room.rows * cell.h) / Math.max(1, height))
  const columns = Math.max(1, Math.min(room.columns, Math.round((width * scale) / cell.w)))
  const rows = Math.max(1, Math.min(room.rows, Math.round((height * scale) / cell.h)))
  out.x = room.x + Math.floor((room.columns - columns) / 2)
  out.y = room.y + Math.floor((room.rows - rows) / 2)
  out.columns = columns
  out.rows = rows
  return out
}

/**
 * Draws the viewer's picture of `message` in `rect`, sized by `containFit`, clipped to `clip`;
 * `under` is the backdrop its corners blend into. False while it isn't ready.
 */
function drawViewerPicture(ctx: Ctx, rect: Rect, clip: Rect, message: Message, under: number) {
  const st = states.get(ctx.ui)
  if (!st) {
    return false
  }
  const original = viewerPixels(ctx, message)
  if (original.state !== READY || !original.pixels) {
    return false
  }
  prepare(ctx, st)
  const kitty = imageModeOf(ctx) === "kitty"
  const key = `viewer\u0001${st.group}\u0001${message.id}\u0001${rect.columns}x${rect.rows}\u0001${under}\u0001${kitty ? "k" : "b"}`
  let entry = st.viewer.entries.get(key)
  if (!entry) {
    entry = createEntry(key, `viewer\u0001${message.id}`, rect.columns, rect.rows, under, false, st.group)
    fillEntry(st, entry, original.pixels, kitty, true)
    remember(st, st.viewer, entry)
    evict(st, st.viewer, ctx.frame.generation)
  }
  entry.lastFrame = ctx.frame.generation
  if (kitty && entry.image) {
    drawKitty(ctx.frame, rect, clip, entry.image, under)
  } else {
    entry.fade = 1
    shadeIn(ctx, entry, rect, clip, SHOW)
  }
  return true
}

/**
 * The viewer's backdrop: one flat, dark colour, as the native viewer's scrim. A picture's own
 * colours stretched across the screen dither into a checkerboard in the dark tones.
 */
function drawBackdrop(ctx: Ctx, rect: Rect, color: number) {
  const style = ctx.frame.styles.colors(color, color)
  for (let y = rect.y; y < rect.y + rect.rows; y++) {
    for (let x = rect.x; x < rect.x + rect.columns; x++) {
      setCluster(ctx.frame.cells, x, y, " ", style)
    }
  }
}

/** Whether a message's picture can open in the viewer: visual media on this computer. */
function viewable(ctx: Ctx, message: Message) {
  const st = states.get(ctx.ui)
  return !!st && !!visualKind(message) && availability(st, message) === "local"
}

/**
 * Draws a synthetic picture into `rect` of a bare frame in `mode`, for --graphics-check: what a
 * person looks at to see whether this terminal shows pictures. Code-made pixels only.
 */
function drawSample(frame: Frame, rect: Rect, mode: ImageMode, cell: { w: number; h: number }, under: number) {
  const pixels = render("landscape", 384)
  if (!pixels || mode === "off") {
    return false
  }
  const st = { cell }
  const entry = createEntry("sample", "sample", rect.columns, rect.rows, under, false, "")
  fillEntry(st, entry, pixels, mode === "kitty", false)
  if (mode === "kitty" && entry.image) {
    drawImage(frame, rect, entry.image)
  } else {
    entry.layer = SHOW
    drawShader(frame, rect, entry.shade)
  }
  return true
}

/** Store totals, for tests and the benchmark. */
function imageStats(ui: Ui) {
  const st = states.get(ui)
  return st ? { entries: st.store.entries.size, bytes: st.store.bytes, budget: st.store.budget, viewerBytes: st.viewer.bytes + st.originalBytes } : { entries: 0, bytes: 0, budget: 0, viewerBytes: 0 }
}

/** Puts another pixel source in, forgetting every picture: for tests that hold or fail decodes. */
function setImageSource(ui: Ui, source: PixelSource | null) {
  const st = states.get(ui)
  if (st) {
    clearAll(st)
    st.failures.clear()
    st.originals.clear()
    st.originalBytes = 0
    st.source = source
  }
}

/** Where a message's media is, for the viewer and the details sheet. */
function whereIs(ctx: Ctx, message: Message) {
  const st = states.get(ctx.ui)
  return st ? availability(st, message) : message.media_unavailable ? "gone" : message.local_path ? "local" : "remote"
}

export {
  applyGraphics, containFit, drawAvatar, drawBackdrop, drawImageRows, drawSample, drawViewerPicture, imageBox, imageCarriesMeta,
  imageLabel, veiledByModal, imageMode, imageModeOf, imageStats, imagesFarewell, imagesPossible, installImages, refreshImages, toggleImages, setImageSource, showMetaOnImages, startImages, viewable, viewerFilm, viewerPixels, visualKind, whereIs,
}
export type { ImageBox, ImageMode }
