import { clusterAt, clusterEnd, clusterWidth, setCluster, widthOf, type Key, type Rect } from "tui"
import type { Message } from "../core/model.ts"
import { matches } from "../core/shortcuts.ts"
import { bytes } from "../core/text.ts"
import { clock } from "../core/time.ts"
import { duration } from "./cards.ts"
import * as act from "./commands.ts"
import type { Ctx } from "./ctx.ts"
import { DIALOGS, registerDialog } from "./dialogs.ts"
import { containFit, drawBackdrop, drawViewerPicture, imageLabel, viewable, viewerFilm, viewerPixels, visualKind, whereIs } from "./images.ts"
import { move, onePane, play, tierOf } from "./look.ts"
import { onAct } from "./pointer.ts"
import { BOTH, drawRoundPacked, LEFT, RIGHT } from "./round.ts"
import type { Ui } from "./state.ts"
import { hit, NOHOVER, NOPRESS } from "./touch.ts"

// The media viewer: a picture as large as the terminal allows, on a dark
// backdrop made from its own colours, with a bar of who sent it and when above
// and its caption and controls below. Arrows, a swipe or a tap on either third
// step through every picture of the chat that is on this computer; Enter or a
// tap in the middle hides the bars; Esc, q or a swipe down closes it. Zoom and
// playback stay in the native app, which the viewer says when asked.

/** What the viewer keeps beyond Ui.viewer: details shown, a hint, a drag in progress. */
interface ViewerExtra {
  details: boolean
  hint: string
  hintUntil: number
  dragging: boolean
  dx: number
  dy: number
}

const extras = new WeakMap<Ui, ViewerExtra>()

function extraOf(ui: Ui) {
  let extra = extras.get(ui)
  if (!extra) {
    extra = { details: false, hint: "", hintUntil: 0, dragging: false, dx: 0, dy: 0 }
    extras.set(ui, extra)
  }
  return extra
}

// ─── The gallery ──────────────────────────────────────────────────────────

const galleries = new WeakMap<readonly Message[], Message[]>()

/** Every picture of the chat on this computer, in timeline order: what the viewer steps through. */
function galleryOf(ctx: Ctx) {
  const messages = ctx.client.state.messages
  let gallery = galleries.get(messages)
  if (!gallery) {
    gallery = []
    for (const message of messages) {
      if (viewable(ctx, message)) {
        gallery.push(message)
      }
    }
    galleries.set(messages, gallery)
  }
  return gallery
}

/** The picture shown now, kept by its id so new messages arriving never change it. */
function current(ctx: Ctx) {
  const viewer = ctx.ui.viewer
  const gallery = galleryOf(ctx)
  if (gallery[viewer.index]?.id !== viewer.id) {
    viewer.index = gallery.findIndex((message) => message.id === viewer.id)
  }
  return viewer.index >= 0 ? gallery[viewer.index]! : null
}

/** Moves `step` pictures along, round from the last to the first. */
function step(ctx: Ctx, by: number) {
  const viewer = ctx.ui.viewer
  const gallery = galleryOf(ctx)
  if (gallery.length < 2 || viewer.index < 0) {
    return
  }
  const next = (((viewer.index + by) % gallery.length) + gallery.length) % gallery.length
  jump(ctx, next, by > 0 ? 1 : -1)
}

function jump(ctx: Ctx, index: number, direction: number) {
  const viewer = ctx.ui.viewer
  const gallery = galleryOf(ctx)
  const message = gallery[index]
  if (!message || index === viewer.index) {
    return
  }
  viewer.from = viewer.index
  viewer.index = index
  viewer.id = message.id
  // The new picture slides in from the side it comes from; the spring settles in about 180 ms.
  viewer.slide.set(direction)
  move(ctx.ui, viewer.slide, 0)
  ctx.redraw()
}

/** Closes the viewer on the message it shows, so the timeline's cursor is where you were. */
function closeViewer(ctx: Ctx) {
  const message = current(ctx)
  act.close(ctx)
  if (message) {
    const at = ctx.client.state.messages.indexOf(message)
    if (at >= 0) {
      ctx.client.set({ selectedMessage: at, focus: "messages" })
    }
  }
  ctx.redraw()
}

function toggleBars(ctx: Ctx) {
  const bars = ctx.ui.viewer.bars
  const shown = bars.value >= 0.5
  play(ctx.ui, bars, bars.value, shown ? 0 : 1)
  ctx.redraw()
}

function toggleDetails(ctx: Ctx) {
  const extra = extraOf(ctx.ui)
  extra.details = !extra.details
  ctx.redraw()
}

/** A short line over the picture for a moment: what a key does here, or why it doesn't. */
function hint(ctx: Ctx, value: string) {
  const extra = extraOf(ctx.ui)
  extra.hint = value
  extra.hintUntil = ctx.now + 2600
  ctx.ui.timers.setTimeout(() => ctx.redraw(), 2700)
  ctx.redraw()
}

/** Leaves the viewer for the native app, which zooms, plays and shares. */
function openNative(ctx: Ctx, reason: string) {
  const message = current(ctx)
  closeViewer(ctx)
  if (message) {
    ctx.client.native(reason)
  }
}

function save(ctx: Ctx) {
  closeViewer(ctx)
  act.openFeatures(ctx, "save")
}

// ─── Drawing ──────────────────────────────────────────────────────────────

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** "Sun, Aug 23 · 11:39 PM": when a picture was sent, in the viewer's top bar. */
function sentAt(message: Message, format: string) {
  const date = new Date(message.timestamp * 1000)
  return `${DAYS[date.getDay()]}, ${MONTHS[date.getMonth()]} ${date.getDate()} · ${clock(message.timestamp, format)}`
}

// Labels for the shown picture, built when it changes rather than each frame.
interface Labels {
  id: string
  index: number
  total: number
  format: string
  title: string
  /** Who and when, without the day: for a narrow top bar. */
  short: string
  count: string
  caption: string[]
  captionWidth: number
  most: number
  /** Whether its pixel size was known: the details gain it once it decodes. */
  sized: boolean
  details: string[]
}
const labelsByUi = new WeakMap<Ui, Labels>()

function labelsFor(ctx: Ctx, message: Message, index: number, total: number, width: number, most: number) {
  const format = ctx.client.state.timeFormat
  let labels = labelsByUi.get(ctx.ui)
  const pixels = viewerPixels(ctx, message).pixels
  if (!labels || labels.id !== message.id || labels.format !== format || labels.captionWidth !== width || labels.index !== index || labels.total !== total || labels.most !== most || labels.sized !== !!pixels) {
    const count = total > 1 ? `${index + 1} / ${total}` : ""
    const who = message.from_me ? "You" : message.sender || "Unknown"
    const where = whereIs(ctx, message)
    const kind = visualKind(message)
    const details = [
      message.filename ? `Name     ${message.filename}` : "",
      `Kind     ${kind === "video" ? "Video" : kind === "gif" ? "GIF" : kind === "sticker" ? "Sticker" : "Photo"}${message.mime_type ? ` · ${message.mime_type}` : ""}`,
      message.file_size ? `Size     ${bytes(message.file_size)}` : "",
      pixels ? `Pixels   ${pixels.sourceWidth} × ${pixels.sourceHeight}` : "",
      message.duration ? `Length   ${duration(message.duration)}` : "",
      `From     ${who}`,
      `Sent     ${sentAt(message, format)}`,
      `Where    ${where === "local" ? "On this computer" : where === "gone" ? "No longer on WhatsApp" : "Not downloaded"}`,
    ].filter(Boolean)
    labels = { id: message.id, index, total, format, title: `${who} · ${sentAt(message, format)}`, short: `${who} · ${clock(message.timestamp, format)}`, count, caption: wrap(message.text, width, most), captionWidth: width, most, sized: !!pixels, details }
    labelsByUi.set(ctx.ui, labels)
  }
  return labels
}

/** Words into lines of at most `width` columns, at most `most` lines, the last cut with an ellipsis. */
function wrap(value: string, width: number, most: number) {
  const out: string[] = []
  if (!value || width <= 0 || most <= 0) {
    return out
  }
  for (const paragraph of value.split("\n")) {
    let line = ""
    for (const word of paragraph.split(" ")) {
      const next = line ? `${line} ${word}` : word
      if (widthOf(next) <= width) {
        line = next
        continue
      }
      if (line) {
        out.push(line)
      }
      line = widthOf(word) > width ? cut(word, width) : word
    }
    out.push(line)
  }
  if (out.length > most) {
    out.length = most
    out[most - 1] = `${cut(out[most - 1]!, width - 1)}…`
  }
  return out
}

/** The first `width` columns of a string. */
function cut(value: string, width: number) {
  let used = 0
  for (let at = 0; at < value.length; ) {
    const packed = clusterAt(value, at)
    const next = used + clusterWidth(packed)
    if (next > width) {
      return value.slice(0, at)
    }
    used = next
    at = clusterEnd(packed)
  }
  return value
}

/** Text in packed colours, clipped to `clip`; the column after it. */
function write(ctx: Ctx, x: number, y: number, value: string, fg: number, bg: number, clip: Rect) {
  if (y < clip.y || y >= clip.y + clip.rows) {
    return x
  }
  const style = ctx.frame.styles.rgb(fg, bg)
  let column = x
  for (let at = 0; at < value.length; ) {
    const packed = clusterAt(value, at)
    const end = clusterEnd(packed)
    const width = clusterWidth(packed)
    if (column + width > clip.x + clip.columns) {
      break
    }
    if (column >= clip.x && width > 0) {
      setCluster(ctx.frame.cells, column, y, value.slice(at, end), style)
    }
    column += width
    at = end
  }
  return column
}

function band(ctx: Ctx, rect: Rect, color: number) {
  const style = ctx.frame.styles.rgb(color, color)
  for (let y = rect.y; y < rect.y + rect.rows; y++) {
    for (let x = rect.x; x < rect.x + rect.columns; x++) {
      setCluster(ctx.frame.cells, x, y, " ", style)
    }
  }
}

/**
 * A capsule of `label` in packed colours; the column after it. Registers its tap when `act` is
 * given. `round` ends are for colours that hold still, on a flat surface.
 */
function pill(ctx: Ctx, x: number, y: number, label: string, fg: number, fill: number, under: number, clip: Rect, action: string, round = false) {
  const styles = ctx.frame.styles
  if (y < clip.y || y >= clip.y + clip.rows || x + widthOf(label) + 2 > clip.x + clip.columns) {
    return x
  }
  const cap = styles.rgb(fill, under)
  setCluster(ctx.frame.cells, x, y, ctx.g.capLeft, cap)
  const end = write(ctx, x + 1, y, label, fg, fill, clip)
  setCluster(ctx.frame.cells, end, y, ctx.g.capRight, cap)
  if (round) {
    drawRoundPacked(ctx, x, y, LEFT | BOTH, cap, clip)
    drawRoundPacked(ctx, end, y, RIGHT | BOTH, cap, clip)
  }
  if (action) {
    hit(ctx.ui.touch, x, y, end + 1 - x, 1, action as `viewer.${string}`)
  }
  return end + 1
}

function hexOf(value: string) {
  return value.startsWith("#") && value.length === 7 ? parseInt(value.slice(1), 16) : 0
}

function mix(a: number, b: number, t: number) {
  const r = ((a >> 16) & 255) + ((((b >> 16) & 255) - ((a >> 16) & 255)) * t)
  const g = ((a >> 8) & 255) + ((((b >> 8) & 255) - ((a >> 8) & 255)) * t)
  const bl = (a & 255) + (((b & 255) - (a & 255)) * t)
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl)
}

// The viewer's rects, reused each frame.
const room: Rect = { x: 0, y: 0, columns: 0, rows: 0 }
const fit: Rect = { x: 0, y: 0, columns: 0, rows: 0 }
const topBar: Rect = { x: 0, y: 0, columns: 0, rows: 0 }
const lowBar: Rect = { x: 0, y: 0, columns: 0, rows: 0 }
const card: Rect = { x: 0, y: 0, columns: 0, rows: 0 }

function setRect(rect: Rect, x: number, y: number, columns: number, rows: number) {
  rect.x = x
  rect.y = y
  rect.columns = columns
  rect.rows = rows
  return rect
}

/** Button rows: full labels, then short ones for a narrow screen. */
const WIDE = [
  { label: "‹ Prev", act: "viewer.prev" },
  { label: "Next ›", act: "viewer.next" },
  { label: "Details", act: "viewer.details" },
  { label: "Save…", act: "viewer.save" },
  { label: "Open in OmaWhatsApp", act: "viewer.native" },
]
const WIDE_VIDEO = [WIDE[0]!, WIDE[1]!, WIDE[2]!, WIDE[3]!, { label: "▶ Play in OmaWhatsApp", act: "viewer.native" }]
const NARROW = [
  { label: "‹", act: "viewer.prev" },
  { label: "›", act: "viewer.next" },
  { label: "Details", act: "viewer.details" },
  { label: "Save…", act: "viewer.save" },
  { label: "Open", act: "viewer.native" },
]
const NARROW_VIDEO = [NARROW[0]!, NARROW[1]!, NARROW[2]!, NARROW[3]!, { label: "▶ Play", act: "viewer.native" }]

function rowWidth(specs: readonly { label: string }[]) {
  let total = 0
  for (const spec of specs) {
    total += widthOf(spec.label) + 4
  }
  return total - 2
}

const captionRows = new WeakMap<Message[], { width: number; most: number; rows: number }>()

/**
 * The bottom bar's rows: the longest caption in the gallery, then the buttons. It is the same for
 * every picture of a chat, so stepping through them never resizes the picture.
 */
function bottomRows(ctx: Ctx, gallery: Message[], width: number, most: number) {
  let known = captionRows.get(gallery)
  if (!known || known.width !== width || known.most !== most) {
    let rows = 0
    for (const message of gallery) {
      rows = Math.max(rows, wrap(message.text, width, most).length)
    }
    known = { width, most, rows }
    captionRows.set(gallery, known)
  }
  const screen = ctx.layout.screen
  const caption = Math.min(known.rows, Math.max(0, screen.rows - 10))
  return caption ? caption + 2 : 2
}

function drawViewer(ctx: Ctx) {
  const { frame, ui, s } = ctx
  const screen = ctx.layout.screen
  const viewer = ui.viewer
  const extra = extraOf(ui)
  if (viewer.from === -2) {
    // Just opened, by openMedia: no details, hint or drag from last time.
    viewer.from = -1
    extra.details = false
    extra.hint = ""
    extra.dragging = false
  }
  const message = current(ctx)
  if (!message) {
    // Its picture is gone, or was never on this computer: nothing to show.
    ctx.ui.timers.setTimeout(() => {
      if (ctx.client.state.modal === "viewer") {
        act.close(ctx)
      }
    }, 0)
    return
  }
  const gallery = galleryOf(ctx)
  const bars = viewer.bars.update(frame)
  const slide = viewer.slide.update(frame)
  const app = hexOf(s.tokens.bg)
  const fg = hexOf(s.tokens.fg)
  const backdrop = mix(app, 0x000000, 0.66)
  const glass = mix(backdrop, 0x000000, 0.45)
  const dim = mix(fg, glass, 0.4)
  const one = onePane(tierOf(screen.columns))
  const captionWidth = Math.max(8, screen.columns - 4)
  const most = one ? 2 : 3
  const bottom = bottomRows(ctx, gallery, captionWidth, most)
  const side = screen.columns >= 40 ? 3 : 1
  room.x = screen.x + side
  room.y = screen.y + 1
  room.columns = Math.max(1, screen.columns - side * 2)
  room.rows = Math.max(1, screen.rows - 1 - bottom)

  // Over everything the sheet registered: taps here never close it by accident.
  const touch = ui.touch
  hit(touch, screen.x, screen.y, screen.columns, screen.rows, "viewer.none", 0, "", NOHOVER | NOPRESS)
  // The thirds: back, the bars, forward.
  const third = Math.floor(screen.columns / 3)
  hit(touch, screen.x, room.y, third, room.rows, "viewer.prev", 0, "", NOHOVER | NOPRESS)
  hit(touch, screen.x + third, room.y, screen.columns - third * 2, room.rows, "viewer.bars", 0, "", NOHOVER | NOPRESS)
  hit(touch, screen.x + screen.columns - third, room.y, third, room.rows, "viewer.next", 0, "", NOHOVER | NOPRESS)

  // The backdrop: the app's background, darker, as the native viewer's scrim.
  drawBackdrop(ctx, screen, backdrop)

  // The picture, sliding in from the side it came from. A real chat's video or GIF is never
  // decoded: it shows as its ▶ tile, and opens in OmaWhatsApp to play.
  const film = viewerFilm(ctx, message)
  const original = film ? { pixels: null, state: 2 } : viewerPixels(ctx, message)
  // The neighbours decode now, so a step shows them at once: pictures only, never a film.
  const next = gallery[(viewer.index + 1) % gallery.length]
  const previous = gallery[(viewer.index + gallery.length - 1) % gallery.length]
  if (next && next !== message && !viewerFilm(ctx, next)) {
    viewerPixels(ctx, next)
  }
  if (previous && previous !== message && previous !== next && !viewerFilm(ctx, previous)) {
    viewerPixels(ctx, previous)
  }
  const middle = room.y + Math.floor((room.rows - 1) / 2)
  if (film) {
    const x = room.x + Math.floor((room.columns - 5) / 2)
    pill(ctx, x, middle, ` ${ctx.g.play} `, fg, glass, backdrop, room, "viewer.native", true)
    const seconds = message.duration ? duration(message.duration) : ""
    const label = `${visualKind(message) === "gif" ? "GIF" : "Video"}${seconds ? ` · ${seconds}` : ""} · plays in OmaWhatsApp`
    const shown = widthOf(label) <= room.columns ? label : visualKind(message) === "gif" ? "GIF" : "Video"
    write(ctx, room.x + Math.max(0, Math.floor((room.columns - widthOf(shown)) / 2)), middle + 2, shown, dim, backdrop, room)
  } else if (original.pixels) {
    containFit(ui, original.pixels.width, original.pixels.height, room, fit)
    const offset = Math.round(slide * Math.min(room.columns, 24))
    fit.x += offset
    drawViewerPicture(ctx, fit, room, message, backdrop)
    if (visualKind(message) === "video" || visualKind(message) === "gif") {
      const x = room.x + Math.floor((room.columns - 5) / 2)
      pill(ctx, x, middle, ` ${ctx.g.play} `, fg, glass, mix(backdrop, 0x000000, 0.2), room, "viewer.native")
    }
  } else {
    const label = original.state === 2 ? "Preview unavailable" : "Loading…"
    write(ctx, room.x + Math.max(0, Math.floor((room.columns - widthOf(label)) / 2)), middle, label, dim, backdrop, room)
  }

  const labels = labelsFor(ctx, message, viewer.index, gallery.length, captionWidth, most)
  const now = ctx.now

  if (extra.hint && now < extra.hintUntil) {
    const width = Math.min(room.columns - 2, widthOf(extra.hint))
    pill(ctx, room.x + Math.floor((room.columns - width - 2) / 2), room.y + room.rows - 1, cut(extra.hint, width), fg, glass, backdrop, screen, "")
  }

  if (bars > 0.02) {
    const barColor = mix(backdrop, glass, bars)
    const text = mix(barColor, fg, bars)
    const quiet = mix(barColor, dim, bars)
    const top = setRect(topBar, screen.x, screen.y, screen.columns, 1)
    band(ctx, top, barColor)
    let x = write(ctx, screen.x + 1, top.y, ctx.g.prev, text, barColor, top)
    hit(touch, screen.x, top.y, 3, 1, "viewer.close")
    x += 1
    const right = labels.count ? widthOf(labels.count) + 7 : 5
    const room = Math.max(0, screen.columns - x - right)
    const title = widthOf(labels.title) <= room ? labels.title : widthOf(labels.short) <= room ? labels.short : `${cut(labels.short, room - 1)}…`
    write(ctx, x, top.y, title, text, barColor, top)
    const closeX = screen.x + screen.columns - 3
    write(ctx, closeX, top.y, ctx.g.close, text, barColor, top)
    hit(touch, closeX - 1, top.y, 3, 1, "viewer.close")
    if (labels.count) {
      write(ctx, closeX - 2 - widthOf(labels.count), top.y, labels.count, quiet, barColor, top)
    }

    const low = setRect(lowBar, screen.x, screen.y + screen.rows - bottom, screen.columns, bottom)
    band(ctx, low, barColor)
    for (let line = 0; line < Math.min(bottom - 2, labels.caption.length); line++) {
      write(ctx, screen.x + 2, low.y + 1 + line, labels.caption[line]!, text, barColor, low)
    }
    const video = visualKind(message) === "video" || visualKind(message) === "gif"
    let specs = video ? WIDE_VIDEO : WIDE
    if (rowWidth(specs) > screen.columns - 4) {
      specs = video ? NARROW_VIDEO : NARROW
    }
    const buttonsY = low.y + low.rows - 1
    let bx = screen.x + 2
    const chip = mix(barColor, fg, 0.16 * bars)
    for (const spec of specs) {
      if (gallery.length < 2 && (spec.act === "viewer.prev" || spec.act === "viewer.next")) {
        continue
      }
      const primary = spec.act === "viewer.native"
      bx = pill(ctx, bx, buttonsY, spec.label, primary ? mix(barColor, hexOf(s.tokens.bg), bars) : text, primary ? mix(barColor, hexOf(s.tokens.accent), bars) : chip, barColor, low, spec.act, bars >= 1) + 1
    }

    // The arrows at the sides, on a wide screen.
    if (gallery.length > 1 && side === 3) {
      write(ctx, screen.x + 1, middle, ctx.g.prev, quiet, backdrop, screen)
      write(ctx, screen.x + screen.columns - 2, middle, ctx.g.next, quiet, backdrop, screen)
    }
  }

  if (extra.details) {
    drawDetails(ctx, labels.details, glass, fg, dim)
  }

  watchGesture(ctx)
}

/** The details card: what the picture is, its size, who sent it, and whether it is on this computer. */
function drawDetails(ctx: Ctx, lines: string[], glass: number, fg: number, dim: number) {
  const screen = ctx.layout.screen
  let width = 12
  for (const line of lines) {
    width = Math.max(width, widthOf(line))
  }
  const columns = Math.min(screen.columns - 2, width + 4)
  const rows = Math.min(room.rows, lines.length + 3)
  const rect = setRect(card, screen.x + screen.columns - columns - 1, room.y + 1, columns, rows)
  if (columns < 16) {
    rect.x = screen.x + 1
  }
  const fill = mix(glass, 0x000000, 0.2)
  band(ctx, rect, fill)
  hit(ctx.ui.touch, rect.x, rect.y, rect.columns, rect.rows, "viewer.details", 0, "", NOHOVER | NOPRESS)
  write(ctx, rect.x + 2, rect.y, "Details", fg, fill, rect)
  write(ctx, rect.x + rect.columns - 3, rect.y, ctx.g.close, dim, fill, rect)
  for (let line = 0; line < Math.min(lines.length, rect.rows - 2); line++) {
    const value = lines[line]!
    const label = value.slice(0, 9)
    const x = write(ctx, rect.x + 2, rect.y + 2 + line, label, dim, fill, rect)
    write(ctx, x, rect.y + 2 + line, cut(value.slice(9), Math.max(0, rect.columns - 2 - (x - rect.x))), fg, fill, rect)
  }
}

/** A drag across steps: 6 columns either way moves along, 3 rows down closes. Read each frame. */
function watchGesture(ctx: Ctx) {
  const touch = ctx.ui.touch
  const extra = extraOf(ctx.ui)
  const pointer = ctx.frame.pointer
  if (touch.down && touch.dragging) {
    extra.dragging = true
    extra.dx = pointer.x - touch.x0
    extra.dy = pointer.y - touch.y0
    return
  }
  if (!extra.dragging || touch.down) {
    return
  }
  extra.dragging = false
  const { dx, dy } = extra
  extra.dx = 0
  extra.dy = 0
  const later = () => {
    if (dy >= 3 && dy >= Math.abs(dx) / 2) {
      closeViewer(ctx)
    } else if (Math.abs(dx) >= 6) {
      step(ctx, dx < 0 ? 1 : -1)
    }
  }
  // Not while drawing: the gesture changes what is drawn.
  ctx.ui.timers.setTimeout(later, 0)
}

// ─── Keys and taps ────────────────────────────────────────────────────────

function viewerKeys(ctx: Ctx, key: Key) {
  const state = ctx.client.state
  const is = (id: string) => matches(id, key, state.shortcuts, state.enterSends)
  const plain = !key.ctrl && !key.alt
  const char = key.name === "char" && plain ? key.text.toLowerCase() : ""
  const extra = extraOf(ctx.ui)
  if (key.name === "escape" || key.name === "backspace" || char === "q" || is("viewerClose")) {
    if (extra.details && key.name === "escape") {
      extra.details = false
      ctx.redraw()
      return true
    }
    closeViewer(ctx)
    return true
  }
  if (key.name === "right" || char === " " || is("viewerNext")) {
    step(ctx, 1)
    return true
  }
  if (key.name === "left" || is("viewerPrevious")) {
    step(ctx, -1)
    return true
  }
  if (key.name === "home") {
    jump(ctx, 0, -1)
    return true
  }
  if (key.name === "end") {
    jump(ctx, galleryOf(ctx).length - 1, 1)
    return true
  }
  if (char === "i") {
    toggleDetails(ctx)
    return true
  }
  if (key.name === "enter" && plain) {
    toggleBars(ctx)
    return true
  }
  if (is("zoomIn") || is("zoomOut") || is("zoomReset") || char === "+" || char === "-" || char === "=" || char === "0" || char === "z") {
    hint(ctx, "Zoom is in OmaWhatsApp: o opens this picture there")
    return true
  }
  if (is("play") || char === "p") {
    const message = current(ctx)
    if (message && (visualKind(message) === "video" || visualKind(message) === "gif")) {
      openNative(ctx, "Video plays in the native media viewer.")
    } else {
      hint(ctx, "Pictures don't play; videos play in OmaWhatsApp")
    }
    return true
  }
  if (char === "o") {
    openNative(ctx, "Zoom, playback and sharing are in the native media viewer.")
    return true
  }
  if (char === "s") {
    save(ctx)
    return true
  }
  return !(key.ctrl && key.name === "char" && key.text === "z")
}

onAct("viewer.", (ctx, item) => {
  switch (item.act) {
    case "viewer.prev":
      return step(ctx, -1)
    case "viewer.next":
      return step(ctx, 1)
    case "viewer.bars":
      return toggleBars(ctx)
    case "viewer.details":
      return toggleDetails(ctx)
    case "viewer.close":
      return closeViewer(ctx)
    case "viewer.save":
      return save(ctx)
    case "viewer.native": {
      const message = current(ctx)
      const video = !!message && (visualKind(message) === "video" || visualKind(message) === "gif")
      return openNative(ctx, video ? "Video plays in the native media viewer." : "Zoom, playback and sharing are in the native media viewer.")
    }
    default:
      return
  }
})

// A picture in a bubble: a tap opens it, holding it opens what can be done with it.
onAct("img.", (ctx, item, gesture) => {
  const state = ctx.client.state
  const tile = Number(item.text) || 0
  const base = state.messages[item.arg]
  if (!base) {
    return
  }
  // A tile of an album is its own message, just after the first.
  let index = item.arg
  for (let at = 0; at < tile; at++) {
    const next = state.messages[index + 1]
    if (!next || !base.album_id || next.album_id !== base.album_id) {
      break
    }
    index++
  }
  if (index !== state.selectedMessage || state.focus !== "messages") {
    ctx.client.set({ selectedMessage: index, focus: "messages" })
  }
  if (item.act === "img.download") {
    act.openFeatures(ctx, "download")
    return
  }
  if (gesture === "long") {
    act.open(ctx, DIALOGS.context ? "context" : "actions")
    return
  }
  act.openMedia(ctx, index)
})

registerDialog("viewer", {
  title: "Media",
  columns: 999,
  rows: (ctx) => ctx.layout.screen.rows,
  sheet: { placement: "full", scrim: "dark", close: false },
  draw: (ctx) => drawViewer(ctx),
  keys: viewerKeys,
  scrim: () => false,
  items: (ctx) => {
    const message = current(ctx)
    const gallery = galleryOf(ctx)
    return message ? [{ value: message.id, label: `${imageLabel(message)} ${ctx.ui.viewer.index + 1} of ${gallery.length}${message.text ? ` · ${message.text}` : ""}` }] : []
  },
})

export { galleryOf }
