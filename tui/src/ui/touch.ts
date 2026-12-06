import { createTransition, type Rect, type Transition } from "tui"

// The frame's hit regions: every control a finger or the mouse can reach
// registers its rect while it is drawn, so a tap lands on exactly what is on
// screen at any size. Regions live in a pool reused frame after frame; what a
// region does is named by an action and its arguments, never a closure, so
// registering one allocates nothing once the pool has grown.

/** What a region does when tapped; `pointer.ts` runs it. */
export type Act =
  | "rail.account" | "rail.search" | "rail.clear" | "rail.tab" | "rail.less" | "rail.more" | "rail.chat"
  | "header.back" | "header.title" | "header.actions" | "header.details"
  | "tl.older" | "tl.jump" | "tl.bubble" | "tl.part" | "tl.chip" | "tl.empty"
  | "find.field" | "find.prev" | "find.next" | "find.close"
  | "strip.cancel" | "composer" | "composer.send" | "hint" | "slash.row"
  | "status.menu" | "status.find" | "status.view" | "status.account" | "status.notice" | "status.hint"
  | "drawer.close" | "home"
  | "dialog.scrim" | "none" | "dialog.close" | "dialog.key" | "dialog.row" | "dialog.field" | "dialog.choice" | "dialog.emoji"
  // Namespaces a module registers a handler for with `onAct` in pointer.ts.
  | `sheet.${string}` | `toast.${string}` | `viewer.${string}` | `img.${string}` | `menu.${string}` | `settings.${string}` | `ui.${string}`

/** Kinds of area a drag scrolls, or the wheel moves; a sheet's grabber, which a drag down closes. */
export type AreaKind = "timeline" | "rail" | "dialog" | "result" | "sheet"

/** No hover highlight: large text areas and the scrim. */
export const NOHOVER = 1
/** It has a long-press action. */
export const LONG = 2
/** No press highlight: what only moves a text cursor. */
export const NOPRESS = 4

export interface Hit {
  x: number
  y: number
  columns: number
  rows: number
  act: Act
  /** The action's argument: an index, a key code, a column. */
  arg: number
  /** A second number, where an action needs one: a field's scroll. */
  arg2: number
  /** The action's text argument: a key name, a card part, an emoji. */
  text: string
  flags: number
}

export interface Area {
  x: number
  y: number
  columns: number
  rows: number
  kind: AreaKind
  /** A drag in it scrolls; otherwise only the wheel does. */
  drag: boolean
}

/** Which region a press, the hover or a long press is on: its action and arguments. */
export interface Mark {
  on: boolean
  act: Act
  arg: number
  text: string
}

export interface TouchState {
  hits: Hit[]
  count: number
  /** The first region of the open dialog: regions under it are behind the scrim. */
  modalStart: number
  areas: Area[]
  areaCount: number
  areaModalStart: number
  /** A button is down. */
  down: boolean
  x0: number
  y0: number
  /** The row a drag last scrolled to. */
  lastY: number
  dragging: boolean
  /** The long press fired: the release does nothing more. */
  longFired: boolean
  pressed: Mark
  /** The press began on a region: a release on the same one taps it. */
  pressedHit: boolean
  hover: Mark
  /** When the last frame was drawn, to pace drags, the wheel and the hover. */
  drawnAt: number
  /** The area the press started in, by kind; "" when none. */
  area: AreaKind | ""
  longTimer: unknown
  frameTimer: unknown
  /** Rows a second the finger moved, smoothed, and when it last did. */
  velocity: number
  movedAt: number
  /** Rows moved in the rail that don't yet make a whole entry. */
  remainder: number
  fling: Transition
  flingKind: AreaKind | ""
  /** Rows of the fling already applied. */
  flingDone: number
  /** When and where the last tap opened a dialog, for the double-tap guard; -1 when none waits. */
  ghostAt: number
  ghostX: number
  ghostY: number
}

export function createTouch(): TouchState {
  return {
    hits: [], count: 0, modalStart: -1, areas: [], areaCount: 0, areaModalStart: -1,
    down: false, x0: 0, y0: 0, lastY: 0, dragging: false, longFired: false,
    pressed: { on: false, act: "home", arg: 0, text: "" },
    pressedHit: false,
    drawnAt: -1000,
    hover: { on: false, act: "home", arg: 0, text: "" },
    area: "", longTimer: null, frameTimer: null, velocity: 0, movedAt: 0, remainder: 0,
    fling: createTransition(0, { duration: 450 }), flingKind: "", flingDone: 0, ghostAt: -1, ghostX: 0, ghostY: 0,
  }
}

/** Forgets last frame's regions: the first thing a frame does. */
export function resetHits(touch: TouchState) {
  touch.count = 0
  touch.areaCount = 0
  touch.modalStart = -1
  touch.areaModalStart = -1
}

/** Marks where the open dialog's regions start: everything before is behind its scrim. */
export function beginModal(touch: TouchState) {
  touch.modalStart = touch.count
  touch.areaModalStart = touch.areaCount
}

/** Registers a region for this frame. Later regions are on top of earlier ones. */
export function hit(touch: TouchState, x: number, y: number, columns: number, rows: number, act: Act, arg = 0, text = "", flags = 0, arg2 = 0) {
  if (columns <= 0 || rows <= 0) return
  let item = touch.hits[touch.count]
  if (!item) {
    item = { x, y, columns, rows, act, arg, arg2, text, flags }
    touch.hits.push(item)
  } else {
    item.x = x
    item.y = y
    item.columns = columns
    item.rows = rows
    item.act = act
    item.arg = arg
    item.arg2 = arg2
    item.text = text
    item.flags = flags
  }
  touch.count++
}

/** A region the size of a rect, clipped to another. */
export function hitRect(touch: TouchState, rect: Rect, clip: Rect, act: Act, arg = 0, text = "", flags = 0, arg2 = 0) {
  const x0 = Math.max(rect.x, clip.x)
  const y0 = Math.max(rect.y, clip.y)
  const x1 = Math.min(rect.x + rect.columns, clip.x + clip.columns)
  const y1 = Math.min(rect.y + rect.rows, clip.y + clip.rows)
  hit(touch, x0, y0, x1 - x0, y1 - y0, act, arg, text, flags, arg2)
}

export function area(touch: TouchState, rect: Rect, kind: AreaKind, drag = true) {
  if (rect.columns <= 0 || rect.rows <= 0) return
  let item = touch.areas[touch.areaCount]
  if (!item) {
    item = { x: rect.x, y: rect.y, columns: rect.columns, rows: rect.rows, kind, drag }
    touch.areas.push(item)
  } else {
    item.x = rect.x
    item.y = rect.y
    item.columns = rect.columns
    item.rows = rect.rows
    item.kind = kind
    item.drag = drag
  }
  touch.areaCount++
}

const inside = (item: { x: number; y: number; columns: number; rows: number }, x: number, y: number) => x >= item.x && y >= item.y && x < item.x + item.columns && y < item.y + item.rows

/** The topmost region at a cell: an open dialog's, or nothing behind it. */
export function hitAt(touch: TouchState, x: number, y: number): Hit | null {
  const floor = touch.modalStart >= 0 ? touch.modalStart : 0
  for (let index = touch.count - 1; index >= floor; index--) {
    const item = touch.hits[index]!
    if (inside(item, x, y)) return item
  }
  return null
}

export function areaAt(touch: TouchState, x: number, y: number, drag = false): Area | null {
  const floor = touch.areaModalStart >= 0 ? touch.areaModalStart : 0
  for (let index = touch.areaCount - 1; index >= floor; index--) {
    const item = touch.areas[index]!
    if ((!drag || item.drag) && inside(item, x, y)) return item
  }
  return null
}

/** The region of this frame a mark names, if it is still drawn. */
export function findMark(touch: TouchState, mark: Mark): Hit | null {
  if (!mark.on) return null
  const floor = touch.modalStart >= 0 ? touch.modalStart : 0
  for (let index = touch.count - 1; index >= floor; index--) {
    const item = touch.hits[index]!
    if (item.act === mark.act && item.arg === mark.arg && item.text === mark.text) return item
  }
  return null
}

export function setMark(mark: Mark, item: Hit | null) {
  mark.on = !!item
  if (item) {
    mark.act = item.act
    mark.arg = item.arg
    mark.text = item.text
  }
}

export function sameMark(mark: Mark, item: Hit | null) {
  return !!item && mark.on && mark.act === item.act && mark.arg === item.arg && mark.text === item.text
}

/** Every region of this frame, for tests and agents: `act:arg:text` with its rect. */
export function listHits(touch: TouchState) {
  const out: { id: string; act: Act; arg: number; text: string; x: number; y: number; columns: number; rows: number; long: boolean }[] = []
  const floor = touch.modalStart >= 0 ? touch.modalStart : 0
  for (let index = floor; index < touch.count; index++) {
    const item = touch.hits[index]!
    out.push({ id: `${item.act}:${item.arg}:${item.text}`, act: item.act, arg: item.arg, text: item.text, x: item.x, y: item.y, columns: item.columns, rows: item.rows, long: (item.flags & LONG) !== 0 })
  }
  return out
}
