import type { Spring, Transition } from "tui"
import type { Ctx } from "./ctx.ts"
import type { Ui } from "./state.ts"

// The design system's measures, shared by every surface: the breakpoints a
// screen falls in, the air between things, and the motion that moves them.
// Everything here is pure or touches only the springs and timers it is given.

/** A screen's width class, by columns: one pane below 80, a rail beside the chat above. */
type Tier = "tiny" | "mobile" | "narrow" | "compact" | "desktop" | "wide"

/** How tightly the chat list packs its entries. */
type Density = "comfortable" | "compact"

/** The air of a screen, in cells: what every pane measures its insets and gaps with. */
interface Space {
  /** A pane's inner inset from its edge. */
  inset: number
  /** A bubble's distance from the pane edge to its cap. */
  margin: number
  /** A bubble's padding inside its caps. */
  pad: number
  /** Rows between runs of bubbles. */
  runGap: number
  /** The air row between chat-list entries. */
  entryGap: number
  /** The conversation header's rows, without its soft edge. */
  headerRows: number
  /** A soft edge row under the header and above the composer. */
  edge: boolean
  /** How tall a touch target is where an air row lets it grow. */
  touchRows: number
  /** The widest the timeline and composer read, centred beyond it. */
  readingMax: number
}

function tierOf(columns: number) {
  if (columns < 50) {
    return "tiny"
  }
  if (columns < 60) {
    return "mobile"
  }
  if (columns < 80) {
    return "narrow"
  }
  if (columns < 112) {
    return "compact"
  }
  if (columns < 160) {
    return "desktop"
  }
  return "wide"
}

/** One pane at a time: the chat list first, the conversation over it. */
function onePane(tier: Tier) {
  return tier === "tiny" || tier === "mobile" || tier === "narrow"
}

// The last space asked for, kept: a frame asks several times for the same screen.
const kept: Space & { columns: number; rows: number; density: Density | "" } = {
  columns: -1, rows: -1, density: "",
  inset: 2, margin: 2, pad: 1, runGap: 1, entryGap: 0, headerRows: 2, edge: true, touchRows: 1, readingMax: 120,
}

/**
 * The air for a screen. The object is reused from call to call: read it, never keep it past
 * the frame or change it.
 */
function spaceOf(columns: number, rows: number, density: Density = "comfortable") {
  if (kept.columns === columns && kept.rows === rows && kept.density === density) {
    return kept
  }
  const tier = tierOf(columns)
  const small = tier === "tiny" || tier === "mobile"
  kept.columns = columns
  kept.rows = rows
  kept.density = density
  kept.inset = small ? 1 : 2
  kept.margin = small ? 1 : 2
  kept.pad = 1
  kept.runGap = 1
  kept.entryGap = density === "comfortable" && rows >= 26 ? 1 : 0
  kept.headerRows = rows >= 24 ? 2 : 1
  kept.edge = rows >= 24
  kept.touchRows = small && rows >= 24 ? 2 : 1
  kept.readingMax = 120
  return kept
}

/** The widest a bubble's inner text runs in a timeline `columns` wide, past a `gutter`. */
function bubbleMax(columns: number, tier: Tier, gutter = 0) {
  if (onePane(tier)) {
    return Math.max(12, Math.floor((columns - 4) * 0.92) - 2)
  }
  return Math.max(12, Math.min(Math.floor((columns - gutter) * 0.76), 72))
}

/** Every spring's feel and every transition's length, in milliseconds. */
const MOTION = {
  sheet: { stiffness: 300, damping: 30 },
  glide: { stiffness: 260, damping: 30 },
  drawer: { stiffness: 200, damping: 26 },
  toast: { stiffness: 320, damping: 28 },
  veil: 180,
  fade: 150,
  press: 150,
  badge: 240,
  flash: 600,
  chatSwitch: 120,
  typing: 400,
  spinner: 120,
} as const

/** Moves a spring toward `target`, or puts it there at once under reduced motion. */
function move(ui: Ui, spring: Spring, target: number) {
  if (ui.prefs.reduceMotion) {
    spring.set(target)
    return
  }
  spring.to(target)
}

/** Runs a transition from `from` to `to`, or shows its end at once under reduced motion. */
function play(ui: Ui, transition: Transition, from: number, to: number) {
  if (ui.prefs.reduceMotion) {
    transition.set(to)
    return
  }
  transition.set(from)
  transition.to(to)
}

// The boundary each pace already has a redraw waiting for, by its period.
const paced = new WeakMap<Ui, Map<number, number>>()

/**
 * The step a glyph animation is on, for a period of `ms`: typing dots, a spinner. It asks for
 * one redraw at the next step through the UI's timers, never one per frame, and never twice for
 * the same step.
 */
function pace(ctx: Ctx, ms: number) {
  const period = Math.max(16, ms)
  const step = Math.floor(ctx.now / period)
  const next = (step + 1) * period
  let waiting = paced.get(ctx.ui)
  if (!waiting) {
    waiting = new Map()
    paced.set(ctx.ui, waiting)
  }
  const at = waiting.get(period) ?? -1
  if (at <= ctx.now || at > next) {
    waiting.set(period, next)
    const redraw = ctx.redraw
    ctx.ui.timers.setTimeout(() => {
      if (waiting.get(period) === next) {
        waiting.delete(period)
      }
      redraw()
    }, Math.max(1, next - ctx.now))
  }
  return step
}

/** An amount rounded to the nearest eighth: blends in eight steps, so their styles stay few. */
function quantize(amount: number) {
  return Math.round(Math.max(0, Math.min(1, amount)) * 8) / 8
}

/**
 * How long a transition of `ms` runs here: nothing under reduced motion, and at most 120 ms in
 * Rex's one-pane tiers, where a phone draws over the network.
 */
function durationFor(ui: Ui, ms: number, tier: Tier) {
  if (ui.prefs.reduceMotion) {
    return 0
  }
  if (ui.prefs.rex && onePane(tier)) {
    return Math.min(ms, 120)
  }
  return ms
}

export { bubbleMax, durationFor, move, MOTION, onePane, pace, play, quantize, spaceOf, tierOf }
export type { Density, Space, Tier }
