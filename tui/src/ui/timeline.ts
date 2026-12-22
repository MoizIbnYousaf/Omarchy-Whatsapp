import { widthOf, type Rect } from "tui"
import { sameRun } from "../../shared/AccountModel.js"
import { dayKey, dayLabel } from "../../shared/TimeFormat.js"
import { BOLD, ITALIC, wrapRuns } from "../core/format.ts"
import { grownFrom, type Chat, type Message } from "../core/model.ts"
import { clip, hash, initials } from "../core/text.ts"
import { clock } from "../core/time.ts"
import { contentLines, type Seg } from "./cards.ts"
import { centred, cutSegs, fill, put, putRight, putSegs, segsWidth, type Ctx } from "./ctx.ts"
import { findMarks, markMatches, type FindMarks } from "./find.ts"
import type { Glyphs } from "./glyphs.ts"
import { drawImageRows, imageBox, imageCarriesMeta, imageModeOf, veiledByModal, type ImageMode } from "./images.ts"
import { bubbleMax, type Tier } from "./look.ts"
import { BOTH, BOTTOM, BUBBLE, drawBar, drawRound, drawRoundRgb, LEFT, RIGHT, roundsOn, TOP } from "./round.ts"
import { BG, mentionSurface, selectedBubble, TONE } from "./tokens.ts"
import { area as touchArea, hit, LONG, NOHOVER, NOPRESS } from "./touch.ts"
import { capsule, type CapsuleLook } from "./glass.ts"

// The conversation as bubbles. Each message becomes a block of rows, laid out
// once per width and kept by message id and a cheap revision; the whole list
// of blocks and its prefix sums are kept for as long as the loaded messages,
// the width and the day stay the same, so a cursor move or a keystroke in the
// composer draws only the rows inside the viewport.

export interface Chip {
  emoji: string
  count: number
  mine: boolean
  /** Its capsule's label and width, worked out once with the layout. */
  label: string
  width: number
}

export interface Row {
  kind: "bubble" | "day" | "unread" | "reactions" | "gap" | "sender" | "image"
  segs: Seg[]
  /** An image row: which of the image's rows it is, and how many it has. */
  image?: { line: number; rows: number }
  /** Meta (time, ticks) drawn at the bubble's right edge on this row. */
  meta?: Seg[]
  /** A reactions row's chips. */
  chips?: Chip[]
  /** What a tap on this row of a card does, from its card line. */
  part?: string
  /** A day's or the unread divider's words, a sender row's initials: joined once, with the layout. */
  text?: string
  /** A row of a quoted reply: drawn on the inset surface inside the bubble. */
  inset?: boolean
  /** A poll option's bar: where it starts in the row, how long it is and how much of it is filled. */
  meter?: { at: number; width: number; value: number }
  /** A reactions row: its capsules' total width. */
  width?: number
}

export interface Block {
  out: boolean
  /** The bubble's inner width, without padding. */
  inner: number
  rows: Row[]
  /** Your message that wasn't sent: a danger edge on the bubble. */
  error?: boolean
  /** A group message with its sender's avatar beside it: the sender's identity tone. */
  avatar?: number
  /** An album's pictures, found once when the block is laid out: drawing never looks again. */
  album?: Message[]
}

interface Cached {
  key: string
  rev: string
  block: Block
}

const byObject = new WeakMap<Message, Cached>()
const byId = new Map<string, Cached>()

const QUICK = ["👍", "❤️", "😂", "😮", "😢", "🙏"]
export { QUICK }

/** The tone of an identity: one of the theme's sender colours, the same everywhere it shows. */
export function senderTone(id: string, count = 8) {
  return TONE.sender + (hash(id) % Math.max(1, count))
}

function tickTone(status: string | undefined) {
  if (status === "read" || status === "played") return TONE.info
  if (status === "error") return TONE.danger
  return TONE.dim
}

/** The meta row of a bubble: starred, edited, the time and, for own messages, the ticks. */
function metaSegs(message: Message, g: Glyphs, timeFormat: string): Seg[] {
  const segs: Seg[] = []
  if (message.starred) segs.push({ text: g.star + " ", tone: TONE.warning, flags: 0 })
  if (message.edited) segs.push({ text: "edited ", tone: TONE.tertiary, flags: ITALIC })
  segs.push({ text: clock(message.timestamp, timeFormat), tone: TONE.tertiary, flags: 0 })
  if (message.from_me) {
    const status = message.status || "sent"
    const tick = g.ticks[status] ?? g.ticks.sent!
    segs.push({ text: " " + tick, tone: tickTone(status), flags: status === "error" ? BOLD : 0 })
  }
  return segs
}

export function isHidden(messages: readonly Message[], index: number) {
  const message = messages[index]
  const previous = messages[index - 1]
  return !!(message?.album_id && previous?.album_id === message.album_id)
}

function albumOf(messages: readonly Message[], index: number) {
  const first = messages[index]
  if (!first?.album_id) return null
  const items = [first]
  for (let at = index + 1; at < messages.length && messages[at]!.album_id === first.album_id; at++) items.push(messages[at]!)
  return items.length > 1 ? items : null
}

/** What a message shows, cheaply: a changed revision lays its block out again. */
function revision(message: Message) {
  let rev = `${message.text.length}\u0001${message.text.slice(0, 24)}\u0001${message.text.slice(-8)}\u0001${message.status ?? ""}\u0001${message.edited ? 1 : 0}${message.starred ? 1 : 0}${message.revoked ? 1 : 0}${message.played ? 1 : 0}${message.media_unavailable ? 1 : 0}\u0001${message.file_size ?? ""}\u0001${message.quoted_id ?? ""}${message.quoted_text?.length ?? ""}\u0001`
  for (const reaction of message.reactions ?? []) rev += reaction.emoji + (reaction.from_me ? "!" : "") + ","
  if (message.poll) for (const option of message.poll.options) rev += option.votes + (option.mine ? "!" : "") + ";"
  return rev
}

// Day keys are asked for every message on a relayout; most neighbours share a day.
let dayStart = 0
let dayEnd = -1
let dayValue = ""
function fastDayKey(timestamp: number) {
  if (timestamp >= dayStart && timestamp < dayEnd) return dayValue
  const date = new Date(timestamp * 1000)
  date.setHours(0, 0, 0, 0)
  dayStart = Math.floor(date.getTime() / 1000)
  date.setDate(date.getDate() + 1)
  dayEnd = Math.floor(date.getTime() / 1000)
  dayValue = dayKey(timestamp)
  return dayValue
}

export interface LayoutOptions {
  columns: number
  /** The screen's tier: one pane lays bubbles out wider. */
  tier?: Tier
  /** Columns for a group's sender avatars beside incoming bubbles, or 0. */
  gutter?: number
  group: boolean
  g: Glyphs
  timeFormat: string
  unreadAnchor: string
  unread: number
  now: Date
  /** How many sender colours the theme has. */
  senders?: number
  /** How images draw: "off" lays out no image rows. */
  imageMode?: ImageMode
  /** The timeline's rows, which an image's height is measured against. */
  timelineRows?: number
}

/** What of the image layout a block depends on: nothing at all while images are off. */
function imageKey(options: LayoutOptions) {
  const mode = options.imageMode ?? "off"
  return mode === "off" ? "off" : `${mode}:${options.timelineRows ?? 0}`
}

/** A bubble's widest text, without its padding and caps, for a timeline `columns` wide. */
const maxInnerOf = (options: LayoutOptions) => Math.max(10, bubbleMax(options.columns, options.tier ?? "desktop", options.gutter ?? 0) - 4)

/** Every block for the loaded messages, oldest first: `blocks[i]` is `messages[i]`'s. */
export function layoutBlocks(messages: readonly Message[], options: LayoutOptions): Block[] {
  const blocks: Block[] = []
  const maxInner = maxInnerOf(options)
  const senders = options.senders ?? 8
  const tone = (id: string) => senderTone(id, senders)
  const params = `${maxInner}|${options.gutter ?? 0}|${options.g.rule}${options.g.kinds.photo}${options.g.ellipsis}|${options.timeFormat}|${senders}|${options.group ? 1 : 0}|${imageKey(options)}`
  // A quote's sender coloured as their own messages are: by identity, found by name when the
  // helper sends only the name.
  let names: Map<string, string> | null = null
  const keyOfName = (name: string) => {
    if (!names) {
      names = new Map()
      for (const item of messages) if (item.sender_jid && item.sender && !names.has(item.sender)) names.set(item.sender, item.sender_jid)
    }
    return names.get(name) ?? name
  }
  let previousDay = ""
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]!
    const day = fastDayKey(message.timestamp)
    const newDay = index === 0 || day !== previousDay
    previousDay = day
    if (isHidden(messages, index)) {
      blocks.push({ out: message.from_me, inner: 0, rows: [] })
      continue
    }
    const previous = messages[index - 1]
    const anchored = message.id !== "" && message.id === options.unreadAnchor
    const run = !newDay && !!previous && sameRun(previous, message) && !anchored
    const showSender = options.group && !message.from_me && !run
    const album = albumOf(messages, index)
    const quotedKey = message.quoted_id || message.quoted_text ? message.quoted_sender_jid || (message.quoted_sender ? keyOfName(message.quoted_sender) : "") : ""
    const key = `${params}|${newDay ? dayLabel(message.timestamp, options.now) : ""}|${run ? 1 : 0}|${showSender ? 1 : 0}|${anchored ? options.unread : -1}|${index > 0 ? 1 : 0}|${album ? album.map((item) => item.id + (item.file_size ?? "") + (item.media_unavailable ? "!" : "") + (item.local_path ? "@" : "") + (item.status ?? "") + (item.starred ? "*" : "")).join(",") : ""}|${quotedKey}`
    const known = byObject.get(message)
    if (known && known.key === key) {
      blocks.push(known.block)
      continue
    }
    const rev = revision(message)
    const kept = message.id ? byId.get(message.id) : undefined
    if (kept && kept.key === key && kept.rev === rev) {
      byObject.set(message, kept)
      blocks.push(kept.block)
      continue
    }
    const block = layoutOne(message, index, { newDay, run, showSender, anchored, album, quotedKey, maxInner, tone }, options)
    const entry = { key, rev, block }
    byObject.set(message, entry)
    if (message.id) {
      if (byId.size > 200_000) byId.clear()
      byId.set(message.id, entry)
    }
    blocks.push(block)
  }
  return blocks
}

interface Placement {
  newDay: boolean
  run: boolean
  showSender: boolean
  anchored: boolean
  album: Message[] | null
  quotedKey: string
  maxInner: number
  tone: (id: string) => number
}

function layoutOne(message: Message, index: number, place: Placement, options: LayoutOptions): Block {
  const { maxInner, tone } = place
  const rows: Row[] = []
  // A day starts with its capsule; an unread divider always has a row of air above it.
  if (place.newDay) {
    if (index > 0) rows.push({ kind: "gap", segs: [] })
    const label = dayLabel(message.timestamp, options.now)
    rows.push({ kind: "day", segs: [], text: ` ${label} ` })
  }
  if (place.anchored) {
    if (!place.newDay && index > 0) rows.push({ kind: "gap", segs: [] })
    rows.push({ kind: "unread", segs: [], text: ` ${options.unread} unread message${options.unread === 1 ? "" : "s"} ` })
  }
  if (!place.run && index > 0 && rows.length === 0) rows.push({ kind: "gap", segs: [] })
  if (place.showSender) {
    const who = message.sender || "Unknown"
    rows.push({ kind: "sender", segs: [{ text: clip(who, maxInner), tone: tone(message.sender_jid || who), flags: BOLD }], text: initials(who) })
  }
  const mode = options.imageMode ?? "off"
  const box = mode !== "off" && !message.revoked ? imageBox(message, place.album, maxInner, options.timelineRows ?? 0, mode) : null
  const lines = contentLines(message, options.g, maxInner, place.album, tone, place.quotedKey, !!box)
  const body: Row[] = []
  // The image goes after a forwarded label and a quote, before the caption.
  const lead = box ? (message.forwarded ? 1 : 0) + (message.quoted_id || message.quoted_text ? 1 : 0) : -1
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!
    if (at === lead) pushImage(body, box!.rows)
    if (line.wrap) {
      for (const segs of wrapSegs(line.segs, maxInner)) body.push(line.part ? { kind: "bubble", segs, part: line.part } : { kind: "bubble", segs })
    } else {
      const segs = cutSegs(line.segs, maxInner, options.g.ellipsis)
      const row: Row = { kind: "bubble", segs }
      if (line.part) row.part = line.part
      if (line.inset) row.inset = true
      if (line.meter && line.meter.at + line.meter.width <= segsWidth(segs)) row.meter = line.meter
      body.push(row)
    }
  }
  if (box && lead >= lines.length) pushImage(body, box.rows)
  const meta = metaSegs(message, options.g, options.timeFormat)
  const metaWidth = segsWidth(meta)
  const last = body[body.length - 1]
  let inner = Math.max(...body.map((row) => segsWidth(row.segs)), place.showSender ? segsWidth(rows[rows.length - 1]!.segs) : 0, box ? box.columns : 0)
  if (box && last?.kind === "image" && message.status !== "error" && imageCarriesMeta(message, place.album)) {
    // A captionless picture carries its time over its own corner, as the native app's do.
  } else if (last && last.kind !== "image" && segsWidth(last.segs) + 2 + metaWidth <= maxInner) {
    last.meta = meta
    inner = Math.max(inner, segsWidth(last.segs) + 2 + metaWidth)
  } else {
    body.push({ kind: "bubble", segs: [], meta })
    inner = Math.max(inner, metaWidth)
  }
  for (const row of body) rows.push(row)
  // A send that failed says so in words, with the way to try again: never on its own.
  if (message.from_me && message.status === "error") {
    rows.push({ kind: "bubble", segs: [{ text: "Not sent  ", tone: TONE.danger, flags: BOLD }, { text: " Retry ", tone: TONE.fg, flags: BOLD, bg: BG.chip }], part: "retry" })
    inner = Math.max(inner, 17)
  }
  if (message.reactions?.length) {
    const counts = new Map<string, Chip>()
    for (const reaction of message.reactions) {
      const item = counts.get(reaction.emoji) ?? { emoji: reaction.emoji, count: 0, mine: false, label: "", width: 0 }
      item.count++
      item.mine ||= reaction.from_me === true
      counts.set(reaction.emoji, item)
    }
    const chips = [...counts.values()]
    let width = 0
    for (const chip of chips) {
      chip.label = chip.count > 1 ? `${chip.emoji} ${chip.count}` : chip.emoji
      chip.width = widthOf(chip.label) + 2
      width += chip.width + 1
    }
    rows.push({ kind: "reactions", segs: [], chips, width: Math.max(0, width - 1) })
  }
  const block: Block = { out: message.from_me, inner: Math.min(maxInner, inner), rows }
  if (message.from_me && message.status === "error") block.error = true
  if (place.album) block.album = place.album
  if (options.gutter && !message.from_me && options.group) block.avatar = tone(message.sender_jid || message.sender || "Unknown")
  return block
}

/** An image's rows in a bubble: blank rows its picture is drawn over. */
function pushImage(body: Row[], count: number) {
  for (let line = 0; line < count; line++) body.push({ kind: "image", segs: [], image: { line, rows: count } })
}

/** Wraps a line of segments, keeping each one's tone and surface. */
function wrapSegs(segs: Seg[], width: number): Seg[][] {
  return wrapRuns<Seg>([segs], width)
}

export interface View {
  blocks: Block[]
  /** Row where each block starts, from the top of all of them. */
  starts: number[]
  total: number
}

export function viewOf(blocks: Block[]): View {
  const starts: number[] = new Array(blocks.length)
  let total = 0
  for (let at = 0; at < blocks.length; at++) {
    starts[at] = total
    total += blocks[at]!.rows.length
  }
  return { blocks, starts, total }
}

interface Memo {
  messages: readonly Message[] | null
  key: string
  view: View
}

// The last two views, by what they depend on: a resize to a width with the same bubble width, or
// back to the width before, reuses one whole.
const memos: Memo[] = [
  { messages: null, key: "", view: { blocks: [], starts: [], total: 0 } },
  { messages: null, key: "", view: { blocks: [], starts: [], total: 0 } },
]

/**
 * The laid-out view of the loaded messages, kept while nothing it depends on changes: the same
 * messages array, bubble width, gutter, glyphs, time format, unread divider, sender colours and day.
 */
export function timelineView(messages: readonly Message[], options: LayoutOptions): View {
  const key = `${maxInnerOf(options)}|${options.gutter ?? 0}|${options.group ? 1 : 0}|${options.g.rule}${options.g.kinds.photo}${options.g.ellipsis}|${options.timeFormat}|${options.unreadAnchor}|${options.unread}|${options.senders ?? 8}|${fastDayKey(Math.floor(options.now.getTime() / 1000))}|${imageKey(options)}`
  const [recent, older] = memos as [Memo, Memo]
  if (recent.messages === messages && recent.key === key) return recent.view
  if (older.messages === messages && older.key === key) {
    memos[0] = older
    memos[1] = recent
    return older.view
  }
  const view = recent.messages && recent.key === key ? extendView(recent.messages, recent.view, messages, options) : null
  // The older slot takes the new view; the one just used stays as the other.
  older.messages = messages
  older.key = key
  older.view = view ?? viewOf(layoutBlocks(messages, options))
  memos[0] = older
  memos[1] = recent
  return older.view
}

/** Messages around a seam whose blocks may change: a day pill, a run, an album. */
const SEAM = 32

/**
 * An older page put before, or new messages after, what was laid out: only the messages near the
 * seam are laid out again, the rest of the blocks and their prefix sums are reused. Null when the
 * change is anything else.
 */
function extendView(previous: readonly Message[], view: View, messages: readonly Message[], options: LayoutOptions): View | null {
  const added = messages.length - previous.length
  if (added <= 0 || previous.length < SEAM * 2) return null
  if (messages[added] === previous[0] && messages[messages.length - 1] === previous[previous.length - 1]) {
    // An older page the model put before these: it says the old part is untouched, no need to compare.
    const grew = grownFrom(messages)
    if (!(grew && grew.from === previous && grew.before === added)) {
      for (let at = 0; at < previous.length; at++) if (messages[at + added] !== previous[at]) return null
    }
    // Older messages before: lay out the new ones and the first few old ones again.
    const fresh = Math.min(messages.length, added + SEAM)
    const head = layoutBlocks(messages.slice(0, fresh), options)
    // One array each for the blocks and their starts, filled in one pass: a page on a long chat
    // copies the old ones once, with no slice or concat in between to collect.
    const blocks: Block[] = new Array(messages.length)
    const starts: number[] = new Array(messages.length)
    let total = 0
    for (let at = 0; at < fresh; at++) {
      blocks[at] = head[at]!
      starts[at] = total
      total += head[at]!.rows.length
    }
    const shift = total - (view.starts[fresh - added] ?? view.total)
    for (let at = fresh; at < messages.length; at++) {
      blocks[at] = view.blocks[at - added]!
      starts[at] = view.starts[at - added]! + shift
    }
    return { blocks, starts, total: view.total + shift }
  }
  if (messages[0] === previous[0] && messages[previous.length - 1] === previous[previous.length - 1]) {
    for (let at = 0; at < previous.length; at++) if (messages[at] !== previous[at]) return null
    // Newer messages after: lay out the last few old ones and the new ones.
    const from = Math.max(0, previous.length - SEAM)
    const window = Math.max(0, from - 1)
    const tail = layoutBlocks(messages.slice(window), options).slice(from - window)
    // A block's look depends on whether it's the first: the window starts one earlier for that.
    if (from === 0) return null
    const blocks = view.blocks.slice(0, from).concat(tail)
    const starts = view.starts.slice(0, from)
    let total = view.starts[from] ?? view.total
    for (let at = from; at < blocks.length; at++) {
      starts[at] = total
      total += blocks[at]!.rows.length
    }
    return { blocks, starts, total }
  }
  return null
}

/** Forgets the kept layouts: for tests, and after a theme's glyphs change. */
export function resetTimelineCache() {
  for (const memo of memos) memo.messages = null
  byId.clear()
}

/** The offset, rows hidden below the viewport, that shows the cursor's block whole if it fits. */
export function revealOffset(view: View, cursor: number, rows: number, offset: number, total = view.total, above = 0) {
  const block = view.blocks[cursor]
  if (!block || total <= rows) return 0
  const start = above + view.starts[cursor]!
  // The bubble itself, without the separator rows above it.
  let lead = 0
  while (lead < block.rows.length && (block.rows[lead]!.kind === "gap" || block.rows[lead]!.kind === "day" || block.rows[lead]!.kind === "unread")) lead++
  const top = total - rows - offset
  const blockTop = start + Math.min(lead, Math.max(0, block.rows.length - rows))
  const blockEnd = start + block.rows.length
  let next = offset
  if (blockTop < top) next = total - rows - blockTop
  else if (blockEnd > top + rows) next = Math.max(0, total - blockEnd)
  return Math.max(0, Math.min(total - rows, next))
}

export interface TimelineDraw {
  view: View
  total: number
}

/** The first block whose rows reach `row`, by binary search over the prefix sums. */
function blockAt(view: View, row: number) {
  let low = 0
  let high = view.blocks.length - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (view.starts[middle]! <= row) low = middle
    else high = middle - 1
  }
  return low
}

/** The timeline's rows above the first message: the way to older history, or where history starts. */
function leadRows(ctx: Ctx) {
  const state = ctx.client.state
  if (state.hasMore) return 1
  return state.messages.length ? 2 : 0
}

/**
 * What the timeline leaves for the bands drawn over it: the unread capsule above, the way back
 * down below, the day of the top message. Kept between frames; nothing allocates.
 */
const overlay = { above: 0, anchor: -1, away: false, fresh: 0, day: "" }
/** The newest message when the view stopped following, for "N new". */
let awayFrom = ""

// The marked messages as a set, kept while the list is the same array.
const marked = { ids: null as readonly string[] | null, set: new Set<string>() }
function markedSet(ids: readonly string[]) {
  if (marked.ids !== ids) {
    marked.ids = ids
    marked.set.clear()
    for (const id of ids) marked.set.add(id)
  }
  return marked.set
}

// Where the unread divider's message is, kept while the messages and the anchor are the same.
const anchorMemo = { messages: null as readonly Message[] | null, id: "", index: -1 }
function anchorIndex(messages: readonly Message[], id: string) {
  if (anchorMemo.messages === messages && anchorMemo.id === id) return anchorMemo.index
  anchorMemo.messages = messages
  anchorMemo.id = id
  anchorMemo.index = -1
  if (id) {
    for (let at = messages.length - 1; at >= 0; at--) {
      if (messages[at]!.id === id) {
        anchorMemo.index = at
        break
      }
    }
  }
  return anchorMemo.index
}

/** Columns for sender avatars beside a group's incoming bubbles: from the compact tier up. */
function gutterFor(ctx: Ctx, group: boolean) {
  const tier = ctx.layout.tier
  return group && (tier === "compact" || tier === "desktop" || tier === "wide") ? 5 : 0
}

/** Draws the timeline and returns where each block landed. */
export function drawTimeline(ctx: Ctx, rect: Rect, chat: Chat, focused: boolean): TimelineDraw {
  const { client, ui, s, g } = ctx
  const state = client.state
  fill(ctx, rect, s.style(BG.app, TONE.fg))
  const group = chat.kind === "group" || chat.jid.endsWith("@g.us")
  const view = timelineView(state.messages, {
    columns: rect.columns, tier: ctx.layout.tier, gutter: gutterFor(ctx, group), group, g, timeFormat: state.timeFormat,
    unreadAnchor: state.unreadAnchor, unread: chat.unread, now: new Date(ctx.now), senders: s.tokens.senders.length,
    imageMode: imageModeOf(ctx), timelineRows: rect.rows,
  })
  const lead = leadRows(ctx)
  const total = view.total + lead
  const blocks = view.blocks
  const touch = ui.touch
  // The whole pane scrolls under a finger; a tap on nothing in it focuses it.
  touchArea(touch, rect, "timeline")
  hit(touch, rect.x, rect.y, rect.columns, rect.rows, "tl.empty", 0, "", NOHOVER | NOPRESS)
  const rows = Math.max(1, rect.rows)
  ui.timeline.rows = rows
  const timeline = ui.timeline
  // A moved cursor brings its bubble into view; the wheel alone never moves the cursor.
  const cursorId = state.messages[state.selectedMessage]?.id ?? ""
  if (cursorId !== timeline.cursorId) {
    timeline.cursorId = cursorId
    let at = state.selectedMessage
    while (at > 0 && isHidden(state.messages, at)) at--
    // The oldest message shows with what is above it: the way to older history, or where it starts.
    if (at >= 0 && !timeline.follow) timeline.offset = at === 0 ? Math.max(0, total - rows) : revealOffset(view, at, rows, timeline.offset, total, lead)
  }
  // A resize rewraps every bubble: a scrolled-away view keeps its top message where it was.
  if (!timeline.follow && timeline.columns !== rect.columns && timeline.anchorId) {
    const at = state.messages.findIndex((message) => message.id === timeline.anchorId)
    if (at >= 0) timeline.offset = total - rows - (lead + view.starts[at]! + Math.min(timeline.anchorDelta, Math.max(0, blocks[at]!.rows.length - 1)))
  }
  timeline.columns = rect.columns
  if (timeline.follow) timeline.offset = 0
  timeline.offset = Math.max(0, Math.min(Math.max(0, total - rows), timeline.offset))
  const top = total - rows - timeline.offset
  if (timeline.follow || !blocks.length) timeline.anchorId = ""
  else {
    const at = blockAt(view, Math.max(0, top - lead))
    timeline.anchorId = state.messages[at]?.id ?? ""
    timeline.anchorDelta = Math.max(0, top - lead) - view.starts[at]!
  }
  ui.anchor.id = timeline.anchorId
  ui.anchor.row = timeline.anchorDelta
  const area = rect
  const baseY = area.y + Math.max(0, rows - total)
  const first = Math.max(0, top)
  // Above the first message: the way to older history, or where it starts.
  if (lead && first < lead) {
    const y = baseY - first
    if (state.hasMore) {
      if (state.loading) {
        const label = `Loading older messages${g.ellipsis}`
        put(ctx, centred(area, widthOf(label)), y, label, s.style(BG.app, TONE.tertiary), area)
      } else {
        const label = `${g.up} Older messages`
        const x = centred(area, widthOf(label) + 2)
        capsule(ctx, x, y, label, { fill: BG.raised, tone: TONE.dim, on: BG.app }, area)
        hit(touch, x, y, widthOf(label) + 2, 1, "tl.older")
      }
    } else {
      const label = rect.columns >= 56 ? `Local history${g.dot}nothing here sends a read receipt` : "Local history"
      capsule(ctx, centred(area, widthOf(label) + 2), y, label, { fill: BG.raised, tone: TONE.tertiary, on: BG.app }, area)
    }
  }
  const flash = timeline.flash.update(ctx.frame)
  const find = ui.find.value && ui.find.hits.length ? findMarks(ctx) : null
  const showCursor = focused || ui.find.open
  const chosen = markedSet(state.selectedIds)
  if (blocks.length) {
    for (let at = blockAt(view, Math.max(0, first - lead)); at < blocks.length; at++) {
      const block = blocks[at]!
      const y0 = baseY + lead + view.starts[at]! - first
      if (y0 >= area.y + area.rows) break
      if (!block.rows.length) continue
      const selected = at === state.selectedMessage || isAlbumMember(state.messages, at, state.selectedMessage)
      const message = state.messages[at]!
      const flashing = flash > 0.01 && message.id === timeline.flashId
      const next = nextShown(blocks, at)
      look.cursor = selected && showCursor
      look.marked = chosen.size > 0 && chosen.has(message.id)
      look.flashing = flashing
      look.tail = !next || next.rows[0]?.kind !== "bubble"
      look.find = find && find.ids.has(message.id) ? find : null
      look.index = at
      look.playing = ui.voice.id !== "" && ui.voice.id === message.id ? voiceProgress(ctx, message) : -1
      drawBlock(ctx, area, block, y0, look)
    }
  }
  if (!state.messages.length) drawEmptyChat(ctx, rect)
  // Where the view is, when there's more than a screen: a thin thumb at the edge.
  if (total > rows && rows > 3 && !timeline.follow) {
    const thumb = Math.max(1, Math.round((rows * rows) / total))
    const position = Math.round(((total - rows - timeline.offset) / Math.max(1, total - rows)) * (rows - thumb))
    const x = rect.x + rect.columns - 1
    for (let row = 0; row < thumb; row++) put(ctx, x, area.y + position + row, g.thumb, s.style(BG.app, focused ? TONE.dim : TONE.faint), rect)
  }
  // What the bands over the timeline show: the unread messages above, the way back down.
  overlay.away = !timeline.follow && timeline.offset > 0
  if (!overlay.away) awayFrom = ""
  else if (!awayFrom) awayFrom = state.messages[state.messages.length - 1]?.id ?? ""
  overlay.fresh = overlay.away ? client.newSince(awayFrom) : 0
  const anchor = state.unreadAnchor && chat.unread > 0 ? anchorIndex(state.messages, state.unreadAnchor) : -1
  overlay.anchor = anchor
  overlay.above = anchor >= 0 && lead + view.starts[anchor]! < first ? chat.unread : 0
  // The day of the top message floats over it while scrolled, when its own capsule is out of view.
  overlay.day = ""
  if (overlay.away && blocks.length && first > lead) {
    const at = blockAt(view, first - lead)
    for (let back = at; back >= 0 && back > at - 400; back--) {
      const rowsOf = blocks[back]!.rows
      let found = ""
      for (let r = 0; r < rowsOf.length; r++) if (rowsOf[r]!.kind === "day") found = rowsOf[r]!.text ?? ""
      if (found) {
        if (lead + view.starts[back]! < first) overlay.day = found
        break
      }
    }
  }
  if (overlay.day) {
    const width = widthOf(overlay.day) + 2
    capsule(ctx, centred(area, width), area.y, overlay.day, { fill: BG.glass, tone: TONE.dim, on: BG.app }, area)
  }
  return { view, total }
}

/**
 * The capsules that float over the bands around the timeline, drawn after them: "↑ N unread"
 * under the header while the divider is above the view, and the way back to the newest message
 * over the composer's edge while scrolled away. Neither covers a message's text.
 */
export function drawTimelineOverlay(ctx: Ctx, timeline: Rect, header: Rect | null, band: Rect | null) {
  const { g, ui } = ctx
  const touch = ui.touch
  if (overlay.above && timeline.columns > 20) {
    const label = `${g.up} ${overlay.above} unread`
    const width = widthOf(label) + 2
    const edge = !!header && ctx.layout.edge
    const y = edge ? header.y + header.rows - 1 : timeline.y
    const x = centred(timeline, width)
    capsule(ctx, x, y, label, floating(ctx, TONE.accent, BOLD, edge ? BOTTOM : BOTH), ctx.layout.screen)
    hit(touch, x, y, width, 1, "tl.jump", overlay.anchor)
  }
  if (overlay.away) {
    const wide = timeline.columns >= 44
    const label = overlay.fresh
      ? wide ? `${g.down} Jump to latest${g.dot}${overlay.fresh} new` : `${g.down} ${overlay.fresh} new`
      : wide ? `${g.down} Jump to latest` : g.down
    const width = widthOf(label) + 2
    const edge = !!band && ctx.layout.edge
    const y = edge ? band.y : timeline.y + timeline.rows - 1
    const x = timeline.x + timeline.columns - width - 2
    capsule(ctx, x, y, label, floating(ctx, overlay.fresh ? TONE.accent : TONE.fg, overlay.fresh ? BOLD : 0, edge ? TOP : BOTH), ctx.layout.screen)
    hit(touch, x - 1, y, width + 2, 1, "tl.jump", -1)
  }
}

const floatingLook: CapsuleLook = { fill: BG.glass, tone: TONE.fg, flags: 0, on: BG.glass, corners: BOTH }

/**
 * A capsule of glass over a glass band's edge. Where corners are images it is round on the
 * timeline, but for the half that runs into the band.
 */
function floating(ctx: Ctx, tone: number, flags: number, corners: number) {
  floatingLook.tone = tone
  floatingLook.flags = flags
  floatingLook.on = roundsOn(ctx) ? BG.app : BG.glass
  floatingLook.corners = corners
  return floatingLook
}

/** The unread divider's message, for `u` and the "↑ N unread" capsule: -1 when there is none. */
export function unreadIndex(ctx: Ctx) {
  const state = ctx.client.state
  const chat = state.selected
  return chat && chat.unread > 0 && state.unreadAnchor ? anchorIndex(state.messages, state.unreadAnchor) : -1
}

/** How far a playing voice note is, 0 to 1: the demo's soundless playback, which stops at its end. */
function voiceProgress(ctx: Ctx, message: Message) {
  const { ui } = ctx
  const length = message.duration || 8000
  const progress = Math.max(0, (ctx.now - ui.voice.since) / length)
  if (progress >= 1) {
    ui.voice.id = ""
    return -1
  }
  // A frame at each step of the waveform, not sixty a second.
  if (!ui.voice.timer) {
    ui.voice.timer = ui.timers.setTimeout(() => {
      ui.voice.timer = null
      ctx.redraw()
    }, Math.max(50, Math.min(1000, length / 24)))
  }
  return progress
}

function nextShown(blocks: readonly Block[], at: number) {
  for (let next = at + 1; next < blocks.length; next++) if (blocks[next]!.rows.length) return blocks[next]!
  return null
}

/** Blocks wholly below the viewport, by binary search. */
function countBelow(view: View, total: number, offset: number) {
  const bottom = total - offset
  if (bottom >= view.total) return 0
  const from = blockAt(view, bottom)
  let count = 0
  for (let at = view.starts[from]! < bottom ? from + 1 : from; at < view.blocks.length; at++) if (view.blocks[at]!.rows.length) count++
  return count
}

export function isAlbumMember(messages: readonly Message[], blockIndex: number, cursor: number) {
  const first = messages[blockIndex]
  if (!first?.album_id || cursor <= blockIndex) return false
  for (let at = blockIndex + 1; at <= cursor; at++) if (messages[at]?.album_id !== first.album_id) return false
  return true
}

interface BlockLook {
  cursor: boolean
  marked: boolean
  flashing: boolean
  /** The last bubble of a run: its sender-side bottom corner is square. */
  tail: boolean
  find: FindMarks | null
  /** The message's index, for its hit regions. */
  index: number
  /** A playing voice note's progress, 0 to 1, or -1. */
  playing: number
}

// One look, filled in for each block as it draws: the loop allocates nothing.
const look: BlockLook = { cursor: false, marked: false, flashing: false, tail: false, find: null, index: -1, playing: -1 }

/** Columns between the pane's edge and a bubble's cap; the selection mark sits in them. */
const MARGIN = 2

// The unread divider's rule halves, by width and glyph: made again only when either changes.
const rules = { glyph: "", width: -1, text: "" }
function ruleOf(glyph: string, width: number) {
  if (rules.glyph !== glyph || rules.width !== width) {
    rules.glyph = glyph
    rules.width = width
    rules.text = glyph.repeat(Math.max(0, width))
  }
  return rules.text
}

function hasMention(segs: readonly Seg[]) {
  for (let at = 0; at < segs.length; at++) if (segs[at]!.bg === BG.mentionIn) return true
  return false
}

function drawBlock(ctx: Ctx, area: Rect, block: Block, y0: number, look: BlockLook) {
  const { s, g, ui } = ctx
  const base = block.out ? BG.bubbleOut : BG.bubbleIn
  const surface = look.cursor ? selectedBubble(base) : base
  const inset = block.out ? BG.insetOut : BG.insetIn
  const caps = s.gutters === "caps" && !ui.prefs.ascii
  const round = roundsOn(ctx)
  // Cap, padding, the text, padding, cap.
  const width = block.inner + 4
  const gutter = block.avatar !== undefined ? 5 : 0
  const x = block.out ? area.x + area.columns - MARGIN - width : area.x + MARGIN + gutter
  const end = x + width - 1
  const markX = block.out ? end + 1 : area.x
  let top = 0
  while (top < block.rows.length && (block.rows[top]!.kind === "gap" || block.rows[top]!.kind === "day" || block.rows[top]!.kind === "unread")) top++
  let bottom = -1
  for (let r = block.rows.length - 1; r >= top; r--) {
    const kind = block.rows[r]!.kind
    if (kind === "bubble" || kind === "image" || kind === "sender") {
      bottom = r
      break
    }
  }
  let imageAt = -1
  if (bottom >= top) {
    // The bubble, its sender row included: a tap selects it, a second tap or a hold opens its
    // menu. Card rows and reaction capsules register on top of it.
    const from = Math.max(area.y, y0 + top)
    const to = Math.min(area.y + area.rows, y0 + bottom + 1)
    const left = Math.max(area.x, x - 1)
    if (to > from) hit(ui.touch, left, from, Math.min(area.x + area.columns - 1, end + 2) - left, to - from, "tl.bubble", look.index, "", LONG)
  }
  const capStyle = s.cap(surface, BG.app)
  for (let r = 0; r < block.rows.length; r++) {
    const y = y0 + r
    const row = block.rows[r]!
    if (row.kind === "image" && row.image?.line === 0) imageAt = r
    if (y < area.y || y >= area.y + area.rows) continue
    if (row.kind === "gap") continue
    if (row.kind === "day") {
      const label = row.text ?? ""
      capsule(ctx, centred(area, widthOf(label) + 2), y, label, { fill: BG.raised, tone: TONE.dim, on: BG.app }, area)
      continue
    }
    if (row.kind === "unread") {
      // A short rule each side of a tinted capsule: the one divider the conversation has.
      const label = row.text ?? ""
      const labelWidth = widthOf(label) + 2
      const span = Math.max(labelWidth, Math.min(area.columns - 6, 56))
      const side = Math.floor((span - labelWidth) / 2) - 1
      const x0 = centred(area, labelWidth)
      if (side > 1) {
        const rule = ruleOf(g.rule, side)
        put(ctx, x0 - side - 1, y, rule, s.style(BG.app, TONE.hairline), area)
        put(ctx, x0 + labelWidth + 1, y, rule, s.style(BG.app, TONE.hairline), area)
      }
      capsule(ctx, x0, y, label, { fill: BG.tint, tone: TONE.accent, flags: BOLD, on: BG.app }, area)
      continue
    }
    if (row.kind === "reactions") {
      drawChips(ctx, area, row, y, block.out ? end - (row.width ?? 0) : x + 1, look.index)
      continue
    }
    // A row of the bubble: its corners rounded at the top and bottom, square on the sender's
    // side at the end of a run.
    fill(ctx, { x: x + 1, y, columns: width - 2, rows: 1 }, s.style(surface, TONE.fg))
    const single = top === bottom
    if (caps) {
      let left = g.capLeft
      let right = g.capRight
      if (!single && r === top) {
        left = g.capTopLeft
        right = g.capTopRight
      } else if (!single && r === bottom) {
        left = look.tail && !block.out ? g.capLeft : g.capBottomLeft
        right = look.tail && block.out ? g.capRight : g.capBottomRight
      }
      put(ctx, x, y, left, capStyle, area)
      put(ctx, end, y, right, capStyle, area)
      if (round && (r === top || r === bottom)) {
        // Images over the glyphs, their curve in the cap and the padding beside it. A single row
        // is round at both ends, but for the tail's corner.
        const above = r === top ? TOP : 0
        const below = r === bottom ? BOTTOM : 0
        const start = above | (look.tail && !block.out ? 0 : below)
        const finish = above | (look.tail && block.out ? 0 : below)
        if (start) drawRound(ctx, x, y, BUBBLE | LEFT | start, surface, BG.app, area)
        if (finish) drawRound(ctx, end - 1, y, BUBBLE | RIGHT | finish, surface, BG.app, area)
      }
    } else {
      put(ctx, x, y, g.gutter, s.style(BG.app, block.error ? TONE.danger : TONE.hairline), area)
    }
    if (row.kind === "sender" && block.avatar !== undefined && r === top) {
      // The sender's avatar in the gutter beside their first bubble.
      put(ctx, x - gutter, y, " ", s.pill(block.avatar), area)
      put(ctx, x - gutter + 1, y, row.text ?? "", s.pill(block.avatar), area)
      put(ctx, x - gutter + 1 + widthOf(row.text ?? ""), y, " ", s.pill(block.avatar), area)
      if (round) {
        const color = s.rgbOf(s.pill(block.avatar))
        const under = s.rgbOf(s.style(BG.app, TONE.fg))
        drawRoundRgb(ctx, x - gutter, y, LEFT | BOTH, color, under, area)
        drawRoundRgb(ctx, x - gutter + 1 + widthOf(row.text ?? ""), y, RIGHT | BOTH, color, under, area)
      }
    }
    let segs = row.segs
    let under = surface
    if (row.inset) {
      // A quote is a card inside the bubble: a column of the bubble's own fill each side of it.
      under = inset
      insetRect.x = x + 2
      insetRect.y = y
      insetRect.columns = Math.max(1, width - 4)
      fill(ctx, insetRect, s.style(inset, TONE.fg))
    }
    if (row.part) {
      hit(ui.touch, Math.max(area.x, x), y, Math.min(area.x + area.columns - 1, end + 1) - Math.max(area.x, x), 1, "tl.part", look.index, row.part, LONG)
      if (row.part === "voice" && look.playing >= 0) segs = playingSegs(ctx, segs, look.playing)
    }
    if (look.find && row.kind === "bubble") segs = markMatches(segs, look.find.needle, look.find.smart)
    if (surface !== BG.bubbleIn && hasMention(segs)) segs = segs.map((seg) => (seg.bg === BG.mentionIn ? { ...seg, bg: mentionSurface(surface) } : seg))
    putSegs(ctx, x + 2, y, segs, under, { x: x + 1, y, columns: width - 3, rows: 1 })
    if (round && row.meter) {
      const accent = (ctx.frame.styles.foregrounds[s.style(under, TONE.accent)] ?? 0) & 0xffffff
      drawBar(ctx, x + 2 + row.meter.at, y, row.meter.width, row.meter.value, accent, s.rgbOf(s.style(under, TONE.fg)), area)
    }
    if (row.meta) putSegs(ctx, end - 1 - segsWidth(row.meta), y, row.meta, under, { x: x + 1, y, columns: width - 2, rows: 1 })
    if (look.marked && r === top) put(ctx, markX, y, g.checked.length === 1 ? g.checked : g.ticks.sent!, s.style(BG.app, TONE.accent, BOLD), area)
    else if (look.cursor || look.flashing) put(ctx, markX, y, g.gutter, s.style(BG.app, look.flashing && !look.cursor ? TONE.warning : TONE.accent), area)
  }
  // The picture, once, over its rows: the whole image's rect, clipped to the pane. The bubble's
  // fill around it is its padding.
  const image = imageAt >= 0 ? block.rows[imageAt]!.image : undefined
  if (image && look.index >= 0) {
    const imageTop = y0 + imageAt
    if (imageTop < area.y + area.rows && imageTop + image.rows > area.y) {
      const messages = ctx.client.state.messages
      const message = messages[look.index]
      if (message) drawImageRows(ctx, { x: x + 2, y: imageTop, columns: block.inner, rows: image.rows }, area, message, block.album ?? null, look.index, surface, { selected: look.cursor, veiled: veiledByModal(ctx) })
    }
  }
}

const insetRect: Rect = { x: 0, y: 0, columns: 0, rows: 1 }

/** A voice note's row while it plays: ■ to stop it, the waveform filled as far as it got. */
function playingSegs(ctx: Ctx, segs: readonly Seg[], progress: number): Seg[] {
  const out = segs.slice()
  const first = out[0]
  if (first) out[0] = { ...first, text: ctx.g.stop + first.text.slice(first.text.length - 2) }
  const wave = out[1]
  if (wave) {
    const chars = Array.from(wave.text)
    const done = Math.round(chars.length * progress)
    out.splice(1, 1, { ...wave, text: chars.slice(0, done).join(""), tone: TONE.accent, flags: wave.flags | BOLD }, { ...wave, text: chars.slice(done).join(""), tone: TONE.dim })
  }
  return out
}

/** Reaction capsules on the row under a bubble, from its sender's side: yours tinted. Each is a button. */
function drawChips(ctx: Ctx, area: Rect, row: Row, y: number, start: number, index: number) {
  const chips = row.chips
  if (!chips) return
  let x = start
  for (let at = 0; at < chips.length; at++) {
    const chip = chips[at]!
    capsule(ctx, x, y, chip.label, { fill: chip.mine ? BG.tint : BG.raised, tone: chip.mine ? TONE.accent : TONE.fg, flags: chip.mine ? BOLD : 0, on: BG.app }, area)
    if (y >= area.y && y < area.y + area.rows) hit(ctx.ui.touch, x, y, chip.width, 1, "tl.chip", index, chip.emoji)
    x += chip.width + 1
  }
}

function drawEmptyChat(ctx: Ctx, rect: Rect) {
  const { s, client, g } = ctx
  const state = client.state
  // Loading stays quiet for its first moments: most chats arrive before anything would show.
  if (state.loading) {
    if (ctx.now - ctx.ui.loadingSince < 300) return
    const line = `Loading local history${g.ellipsis}`
    put(ctx, centred(rect, widthOf(line)), rect.y + Math.floor(rect.rows / 2), line, s.style(BG.app, TONE.tertiary), rect)
    return
  }
  const filtered = !!(state.searchMessages || state.messageKind)
  const title = filtered ? "No messages match this filter" : "No local messages in this chat"
  const detail = filtered ? "Esc or /search with nothing clears it." : "Messages appear as OmaWhatsApp syncs them."
  const y = rect.y + Math.floor(rect.rows / 2) - 1
  put(ctx, centred(rect, widthOf(title)), y, clip(title, rect.columns - 2), s.style(BG.app, TONE.fg, BOLD), rect)
  put(ctx, centred(rect, widthOf(detail)), y + 1, clip(detail, rect.columns - 2), s.style(BG.app, TONE.dim), rect)
}

/** The next message the cursor can sit on, skipping album members drawn with their first item. */
export function stepCursor(messages: readonly Message[], from: number, step: number) {
  let at = from
  for (;;) {
    const next = at + step
    if (next < 0 || next >= messages.length) return at
    at = next
    if (!isHidden(messages, at)) return at
  }
}
