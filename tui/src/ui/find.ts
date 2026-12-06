import { createFilter, type Filter, type Key, type Rect } from "tui"
import type { Message } from "../core/model.ts"
import type { Seg } from "./cards.ts"
import { focusTo, jumpTo } from "./commands.ts"
import { put, putRight, type Ctx } from "./ctx.ts"
import { edit as editText, insert } from "./editor.ts"
import { capsule, capsuleWidth, field, glassBand } from "./glass.ts"
import { BOLD } from "../core/format.ts"
import { safeLine } from "../core/safe.ts"
import { BG, TONE } from "./tokens.ts"
import { hit } from "./touch.ts"

// Find in the conversation: the bar over the timeline, its hits among the
// loaded messages, stepping through them, and the marks on matched text.
// The search is tui's filter over the messages newest first, a few
// milliseconds a frame, so typing never waits on a long history: the newest
// hit is 1, and n and N step by one through the filter's own index.

/** Milliseconds of matching a frame. */
const BUDGET = 2.5

/** Text as find compares it: accents and other marks taken off, compatibility forms joined. */
function fold(text: string) {
  // Plain ASCII, most messages, has nothing to fold.
  return /[^\x00-\x7f]/.test(text) ? text.normalize("NFKD").replace(/\p{M}+/gu, "") : text
}

/** Lowercased after folding: what a query without capitals is compared with. */
function foldLower(text: string) {
  return fold(text).toLowerCase()
}

// The search's state, for one conversation's loaded messages: their texts newest first, folded
// two ways, and a filter over each.
interface Scan {
  messages: readonly Message[]
  newest: string
  /** Folded texts, newest first, built a frame's budget at a time: exact case, and lowercased. */
  exact: string[]
  lower: string[]
  filter: Filter
  smart: boolean
  query: string
}

let scan: Scan | null = null
// The hits list this module last filled: grown in place while its query scans on.
let grown: string[] | null = null
let grownBy: Filter | null = null

/**
 * Keeps the scan on the loaded messages. Older ones loaded only lengthen the list newest first,
 * which the filter reads as new lines; anything else (a new message, another chat) starts again.
 */
function sync(ctx: Ctx) {
  const messages = ctx.client.state.messages
  const newest = messages.length ? messages[messages.length - 1]!.id : ""
  if (scan && (scan.messages === messages || (scan.newest === newest && messages.length > scan.messages.length))) {
    scan.messages = messages
    return scan
  }
  scan = { messages, newest, exact: [], lower: [], filter: createFilter(), smart: false, query: "" }
  return scan
}

/** Folds texts into `list`, newest first, until it covers the messages or `deadline` passes. */
function build(state: Scan, list: string[], smart: boolean, deadline: number) {
  const messages = state.messages
  const total = messages.length
  while (list.length < total) {
    const text = messages[total - 1 - list.length]!.text
    list.push(smart ? fold(text) : foldLower(text))
    if (list.length % 512 === 0 && performance.now() > deadline) {
      break
    }
  }
  return list.length === total
}

/** The message index of the `at`th hit, newest first; -1 past the hits. */
function hitIndex(at: number) {
  if (!scan || at < 0 || at >= scan.filter.count) {
    return -1
  }
  const offset = scan.filter.at(at)
  return offset < 0 ? -1 : scan.messages.length - 1 - offset
}

// The query the newest hit was jumped to for: typing jumps once, as soon as one is found. A rescan
// for the same query (a message arrived, or was sent) never moves the view again. A bar opened
// anew is another search, by identity.
let jumped = ""
let jumpedFor: object | null = null

/**
 * Matches the find query against the loaded messages for a frame's budget, and keeps the hits,
 * newest first, in `ui.find.hits`. Returns whether there is more to scan, so the caller asks for
 * another frame only then.
 */
function scanFind(ctx: Ctx, budget = BUDGET) {
  const { ui } = ctx
  const value = ui.find.value
  if (!value) {
    return false
  }
  const state = sync(ctx)
  const smart = /\p{Lu}/u.test(value)
  const query = smart ? fold(value) : foldLower(value)
  if (state.smart !== smart) {
    // Between the two lists, the filter starts again on the other.
    state.filter = createFilter()
    state.smart = smart
  }
  const retargeted = state.query !== query
  state.query = query
  // Folding the texts and matching them share the frame's budget.
  const start = performance.now()
  const list = smart ? state.exact : state.lower
  const built = build(state, list, smart, start + budget / 2)
  const changed = state.filter.update(list, query, Math.max(0, budget - (performance.now() - start)))
  if (changed || ui.find.hits.length !== state.filter.count) {
    // While one query scans on, its hits only grow: the new ones are added to the same list.
    const grow = !retargeted && ui.find.hits === grown && grownBy === state.filter && ui.find.hits.length <= state.filter.count
    const ids = grow ? ui.find.hits : []
    for (let index = ids.length; index < state.filter.count; index++) {
      const at = hitIndex(index)
      ids.push(at >= 0 ? state.messages[at]!.id : "")
    }
    ui.find.hits = ids
    grown = ids
    grownBy = state.filter
    if (ui.find.at >= ids.length) {
      ui.find.at = Math.max(0, ids.length - 1)
    }
  }
  // Only the open bar jumps: once closed, its hits stay for n and N, and the view stays where it is.
  if (ui.find.open && (jumped !== value || jumpedFor !== ui.find) && ui.find.hits.length) {
    jumped = value
    jumpedFor = ui.find
    ui.find.at = 0
    // Already there (the newest hit is the same message): nothing moves.
    const target = hitIndex(0)
    if (target !== ctx.client.state.selectedMessage) {
      jumpTo(ctx, target)
    }
  }
  return !built || !state.filter.done
}

/** Moves to the next find hit: older (step -1) or newer (step 1), wrapping at either end. */
function stepFind(ctx: Ctx, step: number) {
  const { ui, client } = ctx
  // The loaded messages may have changed since the search: the hits follow them, at once.
  if (ui.find.value) {
    scanFind(ctx)
  }
  const count = ui.find.hits.length
  if (!count) {
    client.notice(ui.find.value ? "No match in the loaded history." : "Ctrl+F finds text in this conversation.")
    return
  }
  // Newest first: an older hit is the next one in the filter.
  const at = (((ui.find.at - step) % count) + count) % count
  ui.find.at = at
  jumpTo(ctx, hitIndex(at))
}

function findKeys(ctx: Ctx, key: Key): boolean {
  const { ui } = ctx
  if (key.name === "escape") {
    // The bar closes; its hits stay, so n and N keep stepping through them. Opened again, the same
    // query jumps again.
    ui.find.open = false
    jumped = ""
    focusTo(ctx, "messages")
    return true
  }
  if (key.name === "enter" || key.name === "newline" || key.name === "up" || key.name === "down") {
    stepFind(ctx, key.name === "down" || key.shift ? 1 : -1)
    return true
  }
  const before = ui.findEditor.value
  const result = key.name === "paste" ? { handled: insert(ui.findEditor, safeLine(key.text).replace(/\s+/g, " "), ctx.now) } : editText(ui.findEditor, key, 200, ctx.now)
  if (ui.findEditor.value !== before) {
    ui.find.value = ui.findEditor.value
    ui.find.at = 0
    if (!ui.find.value) {
      ui.find.hits = []
      jumped = ""
    }
    // The next frame scans, and jumps to the newest match as soon as there is one.
    ctx.redraw()
  }
  return result.handled || key.name === "char"
}

/**
 * The find bar over the timeline: a glass band with the field, the count and the capsules that
 * step older (‹), newer (›) and close (×). "no match" is in the danger colour.
 */
function drawFind(ctx: Ctx, rect: Rect, focused: boolean) {
  const { s, g, ui } = ctx
  const touch = ui.touch
  glassBand(ctx, rect, "none")
  const value = ui.findEditor.value
  const hits = ui.find.hits.length
  const scanning = !!value && !!scan && (!scan.filter.done || (scan.smart ? scan.exact : scan.lower).length < scan.messages.length)
  const y = rect.y
  // The capsules from the right: close, then newer and older while there are hits.
  let rx = rect.x + rect.columns - 1
  const look = { fill: BG.chip, tone: TONE.fg, flags: BOLD, on: BG.glass }
  const button = (label: string, action: "find.close" | "find.next" | "find.prev") => {
    const width = capsuleWidth(label)
    const x = rx - width
    capsule(ctx, x, y, label, look, rect)
    // At least three cells: the capsule and the air beside it.
    hit(touch, x, y, width + 1, rect.rows, action)
    rx = x - 1
  }
  button(g.close, "find.close")
  if (hits) {
    button(g.next, "find.next")
    button(g.prev, "find.prev")
  }
  const label = value ? (hits ? `${ui.find.at + 1}/${hits}${scanning ? "+" : ""}` : scanning ? g.ellipsis : "no match") : rect.columns >= 60 ? "Esc close" : ""
  if (label) {
    rx = putRight(ctx, rx, y, label, s.style(BG.glass, hits || !value || scanning ? TONE.dim : TONE.danger, hits || !value ? 0 : BOLD), rect) - 1
  }
  const box = { x: rect.x + 1, y, columns: Math.max(0, rx - rect.x - 2), rows: 1 }
  field(ctx, box, value, ui.findEditor.cursor, "Find in loaded messages", g.search, focused, "find.field", BG.glass)
}

/** What the timeline marks while find has hits: which messages, and the text to mark in them. */
interface FindMarks {
  ids: { has(id: string): boolean }
  needle: string
  smart: boolean
}

// Which messages, newest first, are hits: one byte each, refilled from the filter, never a set of ids.
let mask = new Uint8Array(0)
let maskFor: { hits: string[]; length: number } = { hits: [], length: 0 }
// Where the last lookup found its message: the timeline asks for neighbours one after another.
let near = 0

/** The message index of `id`, looked for outward from the last one found. */
function indexOf(messages: readonly Message[], id: string) {
  const total = messages.length
  if (near >= total) {
    near = total - 1
  }
  for (let step = 0; step < total; step++) {
    const after = near + step
    if (after < total && messages[after]!.id === id) {
      near = after
      return after
    }
    const before = near - step
    if (step && before >= 0 && messages[before]!.id === id) {
      near = before
      return before
    }
    if (after >= total && before < 0) {
      break
    }
  }
  return -1
}

const marks: FindMarks = {
  ids: {
    has(id: string) {
      if (!scan) {
        return false
      }
      const at = indexOf(scan.messages, id)
      const offset = at < 0 ? -1 : scan.messages.length - 1 - at
      return offset >= 0 && offset < mask.length && mask[offset] === 1
    },
  },
  needle: "",
  smart: false,
}

function findMarks(ctx: Ctx): FindMarks {
  const { hits, value } = ctx.ui.find
  const total = scan ? scan.messages.length : 0
  if (mask.length < total) {
    mask = new Uint8Array(Math.max(total, mask.length * 2))
  }
  if (maskFor.hits !== hits || hits.length < maskFor.length) {
    mask.fill(0)
    maskFor.hits = hits
    maskFor.length = 0
  }
  // The hits found since the last frame: only theirs are marked.
  for (let index = maskFor.length; scan && index < hits.length && index < scan.filter.count; index++) {
    const offset = scan.filter.at(index)
    if (offset >= 0 && offset < mask.length) {
      mask[offset] = 1
    }
  }
  maskFor.length = hits.length
  const smart = /[A-Z]/.test(value)
  marks.needle = smart ? value : value.toLowerCase()
  marks.smart = smart
  return marks
}

/** A row's segments with every find hit split out and drawn in the match style. */
function markMatches(segs: readonly Seg[], needle: string, smart: boolean): Seg[] {
  if (!needle) {
    return segs.slice()
  }
  let text = ""
  for (const seg of segs) {
    text += seg.text
  }
  const haystack = smart ? text : text.toLowerCase()
  const ranges: [number, number][] = []
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + needle.length)) {
    ranges.push([at, at + needle.length])
  }
  if (!ranges.length) {
    return segs.slice()
  }
  const out: Seg[] = []
  let offset = 0
  for (const seg of segs) {
    const start = offset
    const end = offset + seg.text.length
    offset = end
    let cut = start
    for (const [from, to] of ranges) {
      if (to <= cut || from >= end) {
        continue
      }
      const a = Math.max(cut, from)
      const b = Math.min(end, to)
      if (a > cut) {
        out.push({ ...seg, text: seg.text.slice(cut - start, a - start) })
      }
      out.push({ ...seg, text: seg.text.slice(a - start, b - start), tone: TONE.fg, bg: BG.match, flags: seg.flags | BOLD })
      cut = b
    }
    if (cut < end) {
      out.push({ ...seg, text: seg.text.slice(cut - start) })
    }
  }
  return out
}

export { drawFind, findKeys, findMarks, fold, markMatches, scanFind, stepFind }
export type { FindMarks }
