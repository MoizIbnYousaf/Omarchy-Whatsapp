import type { Rect } from "tui"
import { onePane, spaceOf, tierOf, type Density, type Tier } from "./look.ts"

// All rect math, pure: what goes where for a terminal of `columns` × `rows`,
// by the design's tiers. One pane at a time below 80 columns; a rail beside
// the conversation above; the details panel beside it from 160. The timeline
// and composer read in a column at most 120 wide, centred, and the header
// spans the whole conversation. Nothing here allocates when its inputs are
// the same as the last call's.

const MIN_COLUMNS = 40
const MIN_ROWS = 12
/** The details panel's width beside the conversation, or as a side sheet. */
const DETAILS = 34

interface LayoutInput {
  columns: number
  rows: number
  /** The rail is shown, at 80 columns or more (Ctrl+B hides it). */
  sidebar: boolean
  /** One pane at a time: which one is on screen. */
  narrowPane: "rail" | "conversation"
  /** The details panel's open share, 0 to 1, as its spring says. */
  drawer: number
  /** A chat is open: otherwise the conversation pane shows the home screen. */
  chat: boolean
  /** Rows the composer's text wants. */
  composerLines: number
  /** The most rows the composer may take, from `composer_max_lines`, or 0. */
  composerMax: number
  /** A reply, edit, attachment or paste strip above the composer text. */
  strip: boolean
  /** The composer has the keys: its accessory row shows on short screens. */
  composing?: boolean
  /** Something the hint row must say on any height: a long draft's count, an uncertain send. */
  hintNeeded?: boolean
  density?: Density
}

/** Where the details panel sits: beside the chat, over its right side, or over the whole screen. */
type DetailsMode = "beside" | "side" | "full" | ""

/** Screens this tall or taller show the composer's keys hint under it. */
const HINT_ROWS = 32

interface Layout {
  tooSmall: boolean
  tier: Tier
  /** One pane at a time: below 80 columns. */
  onePane: boolean
  /** Same as `onePane`: the older name. */
  narrow: boolean
  /** Under 24 rows: a one-row header, no hint row, a shorter composer. */
  compact: boolean
  /** 12 to 15 rows: the composer at most two lines, avatars as one-row chips. */
  short: boolean
  /** An air row between chat-list entries. */
  roomy: boolean
  /** The header's own rows, without its soft edge. */
  headerRows: number
  /** A soft edge row under the header and over the composer. */
  edge: boolean
  screen: Rect
  rail: Rect | null
  /** Always null: the rail's tone step is the divider now. Kept for older callers. */
  divider: Rect | null
  conversation: Rect | null
  /** The reading column inside the conversation: the timeline's and composer's width, centred. */
  reading: Rect | null
  header: Rect | null
  timeline: Rect | null
  /** The glass band from the composer's soft edge to its last row. */
  band: Rect | null
  strip: Rect | null
  composer: Rect | null
  hint: Rect | null
  /** Quick capsules while composing on a short screen: newline, /, @. */
  accessory: Rect | null
  details: Rect | null
  detailsMode: DetailsMode
  /** The details panel covers what's under it, rather than taking its own columns. */
  sheet: boolean
  /** Same as `details`: the older name. */
  drawer: Rect | null
  /** Where a toast floats: two rows at the bottom of the timeline, or of the rail. */
  toast: Rect
  /** Same as `toast`: there is no status row any more. */
  status: Rect
}

/** The rail's width beside a conversation: a third of the screen within reason. */
function railWidth(columns: number) {
  return Math.max(30, Math.min(42, Math.round(columns * 0.3)))
}

/** Rows the composer's field may grow to. */
function composerCap(rows: number, composerMax: number) {
  if (rows < 16) {
    return 2
  }
  if (rows < 24) {
    return 3
  }
  return composerMax > 0 ? Math.min(composerMax, 8) : 4
}

const rect = (x: number, y: number, columns: number, rows: number): Rect => ({ x, y, columns, rows })

function build(input: LayoutInput): Layout {
  const { columns, rows } = input
  const screen = rect(0, 0, columns, rows)
  const tier = tierOf(columns)
  const one = onePane(tier)
  if (columns < MIN_COLUMNS || rows < MIN_ROWS) {
    const toast = rect(0, Math.max(0, rows - 1), columns, 1)
    return {
      tooSmall: true, tier, onePane: true, narrow: true, compact: true, short: true, roomy: false, headerRows: 1, edge: false, screen,
      rail: null, divider: null, conversation: null, reading: null, header: null, timeline: null, band: null, strip: null, composer: null,
      hint: null, accessory: null, details: null, detailsMode: "", sheet: false, drawer: null, toast, status: toast,
    }
  }
  const space = spaceOf(columns, rows, input.density ?? "comfortable")
  const compact = rows < 24
  const short = rows < 16
  const roomy = space.entryGap > 0
  const headerRows = space.headerRows
  const edge = space.edge
  let rail: Rect | null = null
  let conversation: Rect | null = null
  let details: Rect | null = null
  let detailsMode: DetailsMode = ""
  const open = Math.max(0, Math.min(1, input.drawer))
  if (one) {
    if (input.narrowPane === "rail" || !input.chat) {
      rail = screen
    } else {
      conversation = screen
      if (open > 0) {
        // The details cover the whole screen, rising from the bottom as they open.
        const shown = Math.max(1, Math.round(rows * open))
        details = rect(0, rows - shown, columns, shown)
        detailsMode = "full"
      }
    }
  } else {
    const width = input.sidebar ? railWidth(columns) : 0
    if (width) {
      rail = rect(0, 0, width, rows)
    }
    let room = columns - width
    if (open > 0 && input.chat) {
      const shown = Math.max(1, Math.round(DETAILS * open))
      if (tier === "wide") {
        room -= shown
        details = rect(width + room, 0, shown, rows)
        detailsMode = "beside"
      } else {
        const sideWidth = Math.min(DETAILS, columns - 20)
        const sideShown = Math.max(1, Math.round(sideWidth * open))
        details = rect(columns - sideShown, 0, sideShown, rows)
        detailsMode = "side"
      }
    }
    conversation = rect(width, 0, Math.max(0, room), rows)
  }
  let reading: Rect | null = null
  let header: Rect | null = null
  let timeline: Rect | null = null
  let band: Rect | null = null
  let strip: Rect | null = null
  let composer: Rect | null = null
  let hint: Rect | null = null
  let accessory: Rect | null = null
  if (conversation) {
    const readingColumns = Math.min(conversation.columns, space.readingMax)
    const readingX = conversation.x + Math.floor((conversation.columns - readingColumns) / 2)
    const top = headerRows + (edge ? 1 : 0)
    header = rect(conversation.x, conversation.y, conversation.columns, top)
    if (input.chat) {
      const lines = Math.max(1, Math.min(composerCap(rows, input.composerMax), input.composerLines))
      const stripRows = input.strip ? (compact ? 1 : 2) : 0
      // The keys hint only where a row of conversation can spare it: tall screens.
      const hintRows = rows >= HINT_ROWS || (input.hintNeeded && !compact) ? 1 : 0
      const accessoryRows = input.composing && compact && !short ? 1 : 0
      const edgeRows = edge ? 1 : 0
      const bandRows = edgeRows + stripRows + lines + hintRows + accessoryRows
      const bottom = conversation.y + conversation.rows
      const timelineRows = Math.max(1, conversation.rows - top - bandRows)
      timeline = rect(readingX, conversation.y + top, readingColumns, timelineRows)
      let y = timeline.y + timeline.rows
      band = rect(conversation.x, y, conversation.columns, Math.max(1, bottom - y))
      y += edgeRows
      if (stripRows) {
        strip = rect(readingX, y, readingColumns, stripRows)
        y += stripRows
      }
      composer = rect(readingX, y, readingColumns, Math.max(1, Math.min(lines, bottom - y - hintRows - accessoryRows)))
      y += composer.rows
      if (accessoryRows) {
        accessory = rect(readingX, y, readingColumns, 1)
        y += 1
      }
      if (hintRows) {
        hint = rect(readingX, bottom - 1, readingColumns, 1)
      }
    } else {
      timeline = rect(readingX, conversation.y + top, readingColumns, Math.max(1, conversation.rows - top))
    }
    reading = rect(readingX, conversation.y, readingColumns, conversation.rows)
  }
  const toast = timeline && input.chat
    ? rect(timeline.x, timeline.y + Math.max(0, timeline.rows - 2), timeline.columns, Math.min(2, timeline.rows))
    : rail && !conversation
      ? rect(rail.x, Math.max(0, rail.y + rail.rows - 2), rail.columns, 2)
      : conversation
        ? rect(conversation.x, Math.max(0, rows - 2), conversation.columns, 2)
        : rect(0, Math.max(0, rows - 2), columns, 2)
  return {
    tooSmall: false, tier, onePane: one, narrow: one, compact, short, roomy, headerRows, edge, screen, rail, divider: null,
    conversation, reading, header, timeline, band, strip, composer, hint, accessory, details, detailsMode,
    sheet: detailsMode === "side" || detailsMode === "full", drawer: details, toast, status: toast,
  }
}

// The last two layouts asked for, by their inputs: a frame asks once with one composer line to
// learn its width, then for the real one, and the next frame usually asks the same two again.
interface Slot {
  input: LayoutInput
  layout: Layout | null
}

const slots: Slot[] = [
  { input: { columns: -1, rows: -1, sidebar: false, narrowPane: "rail", drawer: 0, chat: false, composerLines: 0, composerMax: 0, strip: false }, layout: null },
  { input: { columns: -1, rows: -1, sidebar: false, narrowPane: "rail", drawer: 0, chat: false, composerLines: 0, composerMax: 0, strip: false }, layout: null },
]
let lastSlot = 0

function same(a: LayoutInput, b: LayoutInput) {
  return a.columns === b.columns && a.rows === b.rows && a.sidebar === b.sidebar && a.narrowPane === b.narrowPane && a.drawer === b.drawer
    && a.chat === b.chat && a.composerLines === b.composerLines && a.composerMax === b.composerMax && a.strip === b.strip
    && (a.composing ?? false) === (b.composing ?? false) && (a.density ?? "comfortable") === (b.density ?? "comfortable")
}

function keep(slot: Slot, input: LayoutInput) {
  const kept = slot.input
  kept.columns = input.columns
  kept.rows = input.rows
  kept.sidebar = input.sidebar
  kept.narrowPane = input.narrowPane
  kept.drawer = input.drawer
  kept.chat = input.chat
  kept.composerLines = input.composerLines
  kept.composerMax = input.composerMax
  kept.strip = input.strip
  kept.composing = input.composing ?? false
  kept.density = input.density ?? "comfortable"
}

/**
 * The layout for a screen and what's on it. The same inputs give back the same object, so a
 * frame that changes nothing about the layout allocates nothing for it; never change the result.
 */
function computeLayout(input: LayoutInput): Layout {
  for (let index = 0; index < slots.length; index++) {
    const slot = slots[index]!
    if (slot.layout && same(slot.input, input)) {
      return slot.layout
    }
  }
  lastSlot = (lastSlot + 1) % slots.length
  const slot = slots[lastSlot]!
  keep(slot, input)
  slot.layout = build(input)
  return slot.layout
}

/** A dialog's rect: its size, held inside the screen with two columns and two rows to spare. */
function dialogRect(screen: Rect, columns: number, rows: number) {
  const width = Math.max(10, Math.min(columns, screen.columns - 4))
  const height = Math.max(5, Math.min(rows, screen.rows - 4))
  return {
    x: screen.x + Math.floor((screen.columns - width) / 2),
    y: screen.y + Math.max(1, Math.floor((screen.rows - height) / 3)),
    columns: width,
    rows: height,
  }
}

const empty: Rect = { x: 0, y: 0, columns: 0, rows: 0 }

export { composerCap, computeLayout, DETAILS, dialogRect, empty, MIN_COLUMNS, MIN_ROWS, railWidth }
export type { DetailsMode, Layout, LayoutInput }
