import { createListNavigation, ScrollArea, widthOf, type Key, type Rect } from "tui"
import { forwardTargets } from "../../shared/AccountModel.js"
import { captureError } from "../../shared/ShortcutModel.js"
import { effectBadge, features, stateReason, unavailableReason, type Feature } from "../core/features.ts"
import { BOLD, formatLines, ITALIC, wrapRuns } from "../core/format.ts"
import { safeLine } from "../core/safe.ts"
import { exactMatch, fuzzy, parseQuery, rank, type Match } from "../core/fuzzy.ts"
import { chatKey, type Chat, type Message } from "../core/model.ts"
import { actions as catalog, bindings, conflict, desktopOnlyBinding, effectiveAliases, matches, RESERVED, sequence, SUPER_REFUSAL, terminalNote } from "../core/shortcuts.ts"
import { bytes, clip, clipWords, viewLabel } from "../core/text.ts"
import { clock } from "../core/time.ts"
import type { Seg } from "./cards.ts"
import { duration } from "./cards.ts"
import * as act from "./commands.ts"
import { centred, cutSegs, fill, put, putRight, putSegs, segsWidth, type Ctx } from "./ctx.ts"
import { createEditor, edit, insert } from "./editor.ts"
import { buttons, capsule, drawSheet, field, frostSheet, onSheetClose, segmented, sheetBody, type ButtonSpec, type SheetOptions } from "./glass.ts"
import { move, MOTION, pace, spaceOf } from "./look.ts"
import type { AgentDescription } from "./primitives.ts"
import { dialogTable } from "./registry.ts"
import { onAct } from "./pointer.ts"
import { BOTTOM, drawRound, RIGHT, roundsOn, TOP } from "./round.ts"
import { TABS } from "./state.ts"
import { QUICK } from "./timeline.ts"
import { BG, TONE } from "./tokens.ts"
import { area, hit, type Hit } from "./touch.ts"

// Every dialog: a sheet over the screen that traps keys, sized to what it
// shows. Lists move with the arrows, fields edit by grapheme, and every write
// shows a review first that only a lone Enter (or its Send button) confirms.
// Footers are buttons with words; key names follow them only where there is
// room, in the quietest tone.

export interface Dialog {
  title: string
  /** The widest its card may be. */
  columns: number
  /** Rows of content, or rows for what it shows now: the sheet adds its chrome. */
  rows: number | ((ctx: Ctx) => number)
  draw: (ctx: Ctx, rect: Rect) => void
  keys: (ctx: Ctx, key: Key) => boolean
  /** Items an agent reads. */
  items?: (ctx: Ctx) => { value: string; label: string }[]
  /** Whether a tap on the scrim closes it, as Esc would: not while a flow holds typed values. */
  scrim?: (ctx: Ctx) => boolean
  /** What a tap on a list row does once it is highlighted; otherwise it is Enter on that row. */
  tapRow?: (ctx: Ctx, index: number) => void
  /** How its sheet is placed and dressed; a sheet chosen by the screen, with a title and a close button, by default. */
  sheet?: SheetOptions
  /** Its sheet's placement for what it shows now, over `sheet`. */
  sheetFor?: (ctx: Ctx) => SheetOptions
  /** Its title for what it shows now, over `title`. */
  titleFor?: (ctx: Ctx) => string
}

export interface Item {
  segs: Seg[]
  right?: Seg[]
  /** A fixed column, quiet: an item's category. */
  category?: string
  /** What running it does, in its tone: a fixed column before the key. */
  effect?: { label: string; tone: number }
  /** Its key, in the last fixed column, shown at 80 columns or more. */
  key?: string
  /** Not runnable here: why, shown quietly. */
  disabled?: string
  /** A quiet note in its own column, after the title. */
  hint?: string
  /** Where the hint column starts, in cells after the title's start: the same for every row of a list. */
  hintAt?: number
  header?: boolean
  run?: (ctx: Ctx) => void | Promise<void>
  /** Its second line on a finger-tall row where the columns don't fit: key, effect, category. Built once. */
  detail?: string
}

/** What a two-row item says on its second line when its columns are left out: built once, kept on the item. */
function detailOf(item: Item) {
  if (item.detail === undefined) {
    let text = ""
    for (const part of [item.disabled, item.effect?.label, item.key, item.category]) {
      if (part) text += (text ? " · " : "") + part
    }
    item.detail = text
  }
  return item.detail
}

const S = (text: string, tone: number = TONE.fg, flags = 0): Seg => ({ text, tone, flags })

/** Text with fuzzy-matched characters in bold accent. */
export function highlight(text: string, match: Match | null, tone: number = TONE.fg): Seg[] {
  if (!match || !match.positions.length) return [S(text, tone)]
  const out: Seg[] = []
  const marks = new Set(match.positions)
  let run = ""
  let on = false
  for (let index = 0; index < text.length; index++) {
    const hit = marks.has(index)
    if (hit !== on && run) {
      out.push(on ? S(run, TONE.accent, BOLD) : S(run, tone))
      run = ""
    }
    on = hit
    run += text[index]
  }
  if (run) out.push(on ? S(run, TONE.accent, BOLD) : S(run, tone))
  return out
}

const plainKey = (key: Key) => !key.ctrl && !key.alt

/** A lone Enter, never part of a paste or a burst: what confirms anything that writes. */
export const confirmKey = (key: Key) => key.name === "enter" && key.alone && plainKey(key) && !key.shift

/** How long a review that sends ignores Enter after it first draws: a second Enter meant for the composer is not a yes. */
export const REVIEW_SETTLE_MS = 300

/** Whether the open review has been on screen long enough to be confirmed: drawn, and not just now. */
export function reviewSettled(ctx: Ctx) {
  const kind = ctx.client.state.modal ?? ""
  return ctx.ui.lastModal === kind && ctx.ui.timers.now() - ctx.ui.modalAt >= REVIEW_SETTLE_MS
}

/** Whether key names may show beside buttons and list rows: on screens 80 columns wide or more. */
const roomForKeys = (ctx: Ctx) => ctx.layout.screen.columns >= 80

/** A finger's row height in lists here: two rows on a phone with room, one elsewhere. */
function rowHeight(ctx: Ctx) {
  const screen = ctx.layout.screen
  return spaceOf(screen.columns, screen.rows, ctx.ui.prefs.density).touchRows
}

// Memos: a dialog's items are worked out once per change of what they depend on, not once
// per draw and again per key.

interface Memo<T> {
  (ctx: Ctx): T
}

/** `compute`, kept until any of the values `deps` writes into its list changes. */
function memo<T>(deps: (ctx: Ctx, out: unknown[]) => void, compute: (ctx: Ctx) => T): Memo<T> {
  let last: T | undefined
  let ready = false
  const before: unknown[] = []
  const now: unknown[] = []
  return (ctx) => {
    now.length = 0
    deps(ctx, now)
    let same = ready && now.length === before.length
    for (let index = 0; same && index < now.length; index++) {
      if (now[index] !== before[index]) same = false
    }
    if (!same) {
      last = compute(ctx)
      ready = true
      before.length = 0
      for (const value of now) before.push(value)
    }
    return last as T
  }
}

// Lists.

const navigation = createListNavigation()

/** The highlight's move for a key, past headers and disabled rows; false when the key doesn't move it. */
function listKeys(ctx: Ctx, key: Key, count: number, skip?: (index: number) => boolean) {
  const { ui } = ctx
  const page = Math.max(1, ui.modalRows - 1)
  let next: number | null
  if (key.name === "pagedown" || key.name === "pageup") next = Math.max(0, Math.min(count - 1, ui.list.index + (key.name === "pagedown" ? page : -page)))
  else if ((key.name === "home" || key.name === "end") && !key.ctrl) return false
  else if (key.ctrl && key.name === "char" && (key.text === "j" || key.text === "k")) next = Math.max(0, Math.min(count - 1, ui.list.index + (key.text === "j" ? 1 : -1)))
  else next = navigation.moveIndex(count, ui.list.index, key)
  if (next === null) return false
  const step = next >= ui.list.index ? 1 : -1
  while (skip && next >= 0 && next < count && skip(next)) next += step
  if (next < 0 || next >= count) {
    // Past a header at either end: back the other way, to the nearest row there is.
    next = Math.max(0, Math.min(count - 1, next))
    while (skip && next >= 0 && next < count && skip(next)) next -= step
  }
  if (next >= 0 && next < count) ui.list.index = next
  ui.list.free = false
  ctx.redraw()
  return true
}

/** The rows a list of `items` takes, each row as tall as a finger where there is room. */
function listRows(ctx: Ctx, items: readonly Item[]) {
  const tall = rowHeight(ctx)
  let rows = 0
  for (const item of items) rows += item.header ? 1 : tall
  return rows
}

/** The selectable rows of a list, and which of them is highlighted: what its counter says. */
function counter(ctx: Ctx, items: readonly Item[]) {
  let total = 0
  let at = 0
  for (let index = 0; index < items.length; index++) {
    if (items[index]!.header) continue
    total++
    if (index <= ctx.ui.list.index) at = total
  }
  return total ? `${Math.max(1, at)}/${total}` : ""
}

function drawList(ctx: Ctx, rect: Rect, items: readonly Item[], empty: string) {
  const { ui, s, g } = ctx
  const tall = rowHeight(ctx)
  ui.modalRows = Math.max(1, Math.floor(rect.rows / tall))
  ui.listCount = items.length
  // A finger dragging the list scrolls it; each row is a target of its own, below.
  area(ui.touch, rect, "dialog")
  if (rect.rows <= 0) return
  if (!items.length) {
    put(ctx, rect.x + 1, rect.y, empty, s.style(BG.sheet, TONE.tertiary, ITALIC), rect)
    return
  }
  const list = ui.list
  list.index = Math.max(0, Math.min(items.length - 1, list.index))
  if (items[list.index]?.header) list.index = Math.min(items.length - 1, list.index + 1)
  const height = (index: number) => (items[index]!.header ? 1 : tall)
  if (!list.free) {
    // The highlight in view, moving the list as little as it can; its section's header with it.
    if (list.index < list.offset) list.offset = list.index > 0 && items[list.index - 1]!.header ? list.index - 1 : list.index
    let used = 0
    for (let index = list.offset; index <= list.index && index < items.length; index++) used += height(index)
    while (used > rect.rows && list.offset < list.index) {
      used -= height(list.offset)
      list.offset++
    }
  }
  // Never scrolled past the end: the last rows fill the view.
  let tail = 0
  let last = items.length
  while (last > 0 && tail + height(last - 1) <= rect.rows) tail += height(--last)
  list.offset = Math.max(0, Math.min(list.offset, last))
  const keys = roomForKeys(ctx) && rect.columns >= 50
  let y = rect.y
  for (let index = list.offset; index < items.length; index++) {
    const item = items[index]!
    const rows = height(index)
    if (y + rows > rect.y + rect.rows) break
    const line = { x: rect.x, y, columns: rect.columns, rows: 1 }
    if (item.header) {
      put(ctx, rect.x + 1, y, headerText(item), s.style(BG.sheet, TONE.tertiary, BOLD), line)
      y += 1
      continue
    }
    const on = index === list.index
    const surface = on ? BG.selected : BG.sheet
    hit(ui.touch, rect.x, y, rect.columns, rows, "dialog.row", index)
    if (on) {
      // The highlight: a selected capsule as tall as the row, an accent mark at its start.
      const whole = { x: rect.x, y, columns: rect.columns, rows }
      fill(ctx, whole, s.style(surface, TONE.fg))
      for (let row = 0; row < rows; row++) {
        put(ctx, rect.x, y + row, ui.prefs.ascii ? ">" : g.gutter, s.style(surface, TONE.accent, BOLD), whole)
        if (roundsOn(ctx)) {
          const corners = (row === 0 ? TOP : 0) | (row === rows - 1 ? BOTTOM : 0)
          if (corners) drawRound(ctx, rect.x + rect.columns - 1, y + row, RIGHT | corners, BG.selected, BG.sheet, whole)
        } else if (!ui.prefs.ascii && s.gutters === "caps") put(ctx, rect.x + rect.columns - 1, y + row, g.capRight, s.cap(BG.selected, BG.sheet), whole)
      }
    }
    drawRow(ctx, line, item, surface, keys)
    // A finger-tall row where its columns don't fit says them quietly underneath, never an empty line.
    if (rows > 1 && !keys && (item.key !== undefined || item.effect || item.category !== undefined || item.disabled)) {
      const detail = detailOf(item)
      if (detail) put(ctx, rect.x + 2, y + 1, clip(detail, Math.max(1, rect.columns - 4)), s.style(surface, TONE.tertiary), { x: rect.x, y: y + 1, columns: rect.columns, rows: 1 })
    }
    y += rows
  }
}

/** A list section's header: a small uppercase label. */
function headerText(item: Item) {
  let text = ""
  for (const seg of item.segs) text += seg.text
  return text.toUpperCase()
}

/** One list row's text, its right segments and its fixed columns: [category][effect][key]. */
function drawRow(ctx: Ctx, line: Rect, item: Item, surface: number, keys: boolean) {
  const { s, g } = ctx
  const y = line.y
  const columns = item.key !== undefined || item.effect || item.category !== undefined
  let end = line.x + line.columns - 2
  const quiet = (segs: Seg[]) => (item.disabled ? segs.map((seg) => ({ ...seg, tone: TONE.tertiary })) : segs)
  if (columns) {
    const narrow = line.columns < 56
    const keyWidth = item.key === undefined || !keys ? 0 : narrow ? 9 : 13
    const effectWidth = narrow ? 0 : 11
    const categoryWidth = narrow || item.category === undefined ? 0 : 10
    if (item.disabled) {
      const room = Math.max(keyWidth + effectWidth, 12)
      putRight(ctx, end, y, clip(item.disabled, room - 1), s.style(surface, TONE.tertiary, ITALIC), line)
      end -= room
    } else {
      if (item.key && keyWidth) putRight(ctx, end, y, clip(item.key, keyWidth - 1), s.style(surface, TONE.tertiary), line)
      end -= keyWidth
      if (effectWidth && item.effect) put(ctx, end - effectWidth + 1, y, clip(item.effect.label, effectWidth - 1), s.style(surface, item.effect.tone, item.effect.tone === TONE.danger || item.effect.tone === TONE.warning ? BOLD : 0), line)
      end -= effectWidth
    }
    if (categoryWidth) put(ctx, end - categoryWidth + 1, y, clip(item.category ?? "", categoryWidth - 1), s.style(surface, TONE.tertiary), line)
    end -= categoryWidth
    putSegs(ctx, line.x + 2, y, cutSegs(quiet(item.segs), Math.max(1, end - line.x - 2), g.ellipsis), surface, line)
    return
  }
  const right = item.right ?? (item.disabled ? [S(item.disabled, TONE.tertiary, ITALIC)] : [])
  const rightWidth = segsWidth(right)
  const room = Math.max(1, line.columns - 4 - (rightWidth ? rightWidth + 2 : 0))
  if (item.hintAt !== undefined) {
    // Titles, hints and keys in three columns: every hint starts where the others do, whatever
    // its row's key. The title always comes first: a hint shows only beside a whole title, with
    // room for a few words, and is cut between words, never inside one.
    const at = Math.min(item.hintAt, Math.floor((line.columns - 4) * 0.42))
    const fits = item.hint && segsWidth(item.segs) <= at && room - at - 2 >= 14
    const hint = fits ? clipWords(item.hint, room - at - 2, g.ellipsis) : ""
    putSegs(ctx, line.x + 2, y, cutSegs(quiet(item.segs), hint ? at : room, g.ellipsis), surface, line)
    if (hint) put(ctx, line.x + 2 + at + 2, y, hint, s.style(surface, TONE.tertiary), line)
  } else putSegs(ctx, line.x + 2, y, cutSegs(quiet(item.segs), room, g.ellipsis), surface, line)
  if (rightWidth) putSegs(ctx, line.x + line.columns - 2 - rightWidth, y, right, surface, line)
}

// Fields.

function fieldKeys(ctx: Ctx, key: Key) {
  const { ui } = ctx
  if (key.name === "paste") {
    // One line of plain text: no control bytes or sequences reach a field.
    insert(ui.field, safeLine(key.text).replace(/\s+/g, " "), ctx.now)
    ui.list.index = 0
    ui.list.free = false
    ctx.redraw()
    return true
  }
  if (key.name === "up" || key.name === "down" || key.name === "enter" || key.name === "newline" || key.name === "escape" || key.name === "tab" || key.name === "reply") return false
  if (key.name === "char" && key.ctrl && "npjk".includes(key.text)) return false
  const before = ui.field.value
  const result = edit(ui.field, key, 1000, ctx.now)
  if (ui.field.value !== before) {
    ui.list.index = 0
    ui.list.free = false
  }
  if (result.handled) ctx.redraw()
  return result.handled
}

/** The dialog's text field, as a capsule: a tap in it puts the cursor there. */
function drawField(ctx: Ctx, rect: Rect, placeholder: string, icon?: string) {
  const row = { x: rect.x, y: rect.y, columns: rect.columns, rows: 1 }
  field(ctx, row, ctx.ui.field.value, ctx.ui.field.cursor, placeholder, icon ?? ctx.g.search, true, "dialog.field")
}

/** One line of text in the body, cut to its width; returns the next row. */
function text(ctx: Ctx, rect: Rect, y: number, value: string, tone: number = TONE.fg, flags = 0) {
  if (y >= rect.y + rect.rows) return y
  put(ctx, rect.x, y, clip(value, rect.columns), ctx.s.style(BG.sheet, tone, flags), rect)
  return y + 1
}

/** Text wrapped to the body's width, at most `rows` lines; returns the next row. */
function paragraph(ctx: Ctx, rect: Rect, y: number, value: string, tone: number = TONE.fg, flags = 0, rows = 99) {
  const lines = wrapRuns(formatLines(value), Math.max(1, rect.columns))
  for (let index = 0; index < lines.length && index < rows; index++) {
    if (y >= rect.y + rect.rows) break
    let line = ""
    for (const run of lines[index]!) line += run.text
    y = text(ctx, rect, y, line, tone, flags)
  }
  return y
}

/** Lines `value` wraps to at a width. */
function lineCount(value: string, width: number) {
  return value ? wrapRuns(formatLines(value), Math.max(1, width)).length : 0
}

/** A label and its value on one row: the label quiet, the value strong. */
function labelled(ctx: Ctx, rect: Rect, y: number, label: string, value: string, tone: number = TONE.fg) {
  if (y >= rect.y + rect.rows) return y
  const width = rect.columns < 40 ? 9 : 11
  put(ctx, rect.x, y, label, ctx.s.style(BG.sheet, TONE.dim), rect)
  put(ctx, rect.x + width, y, clip(value, rect.columns - width), ctx.s.style(BG.sheet, tone, tone === TONE.fg ? BOLD : 0), rect)
  return y + 1
}

// Footers: buttons with words, the primary on the right.

/** Rows a footer takes at the bottom of a body: an air row, then its buttons. */
const FOOTER = 2

/** A footer button that presses a key, as typed: "enter", "escape", "char:a". */
function button(label: string, key: string, options: { primary?: boolean; danger?: boolean; hint?: string } = {}): ButtonSpec {
  return { label, act: "dialog.key", text: key, ...(options.primary ? { primary: true } : {}), ...(options.danger ? { danger: true } : {}), ...(options.hint ? { key: options.hint } : {}) }
}

/**
 * The footer in the last two rows of a body: the buttons on the last, their taps as tall as a
 * finger where the air row above lets them. A lone button sits right; two or more spread, so
 * the primary is apart from the rest.
 */
function footer(ctx: Ctx, rect: Rect, specs: readonly ButtonSpec[], note = "") {
  if (rect.rows <= 0) return
  const tall = Math.min(rowHeight(ctx), rect.rows)
  const row = { x: rect.x, y: rect.y + rect.rows - tall, columns: rect.columns, rows: tall }
  if (note) {
    const y = rect.y + rect.rows - 1
    put(ctx, rect.x, y, clip(note, rect.columns), ctx.s.style(BG.sheet, TONE.tertiary, ITALIC), { x: rect.x, y, columns: rect.columns, rows: 1 })
    return
  }
  buttons(ctx, row, specs, specs.length > 1 ? "spread" : "right")
}

/** The body above its footer. */
const above = (rect: Rect) => ({ x: rect.x, y: rect.y, columns: rect.columns, rows: Math.max(0, rect.rows - FOOTER) })

function chatLabel(chat: Chat, multi: boolean) {
  return multi ? `${chat.name} · ${chat.account}` : chat.name
}

// Review: the send dialog.

/** What the review shows above the message: who gets it, and what goes with it. */
function reviewExtras(ctx: Ctx): [string, string, number][] {
  const state = ctx.client.state
  const draft = state.draft
  const g = ctx.g
  const mentions = (draft.mentions ?? []).filter((mention) => draft.text.includes("@" + mention.name))
  const extras: [string, string, number][] = []
  if (draft.reply) extras.push(["Reply to", `${draft.reply.from_me ? "You" : draft.reply.sender}: ${draft.reply.text || draft.reply.filename || "attachment"}`, TONE.dim])
  if (draft.edit) extras.push(["Editing", `your message from ${clock(draft.edit.timestamp, state.timeFormat)}`, TONE.warning])
  if (draft.paths.length) extras.push(["Files", `${draft.paths.length}${g.dot}${draft.paths.map((path) => path.split("/").pop()).join(", ")}`, TONE.info])
  if (draft.voice) extras.push(["Voice", "recorded voice note", TONE.info])
  if (mentions.length) extras.push(["Mentions", mentions.map((mention) => mention.name).join(", "), TONE.fg])
  return extras
}

const REVIEW_WIDTH = 72

const review: Dialog = {
  title: "Review before sending",
  columns: REVIEW_WIDTH,
  rows: (ctx) => {
    const outgoing = ctx.client.outgoingText()
    const width = sheetBody(ctx, REVIEW_WIDTH) - 2
    const lines = outgoing.trim() ? lineCount(outgoing, width) : 0
    // To, what goes with it, air, the whole message, the safety line, the footer.
    return 1 + reviewExtras(ctx).length + 1 + lines + 1 + FOOTER
  },
  draw(ctx, rect) {
    const { client, g } = ctx
    const state = client.state
    const chat = state.selected
    if (!chat) return
    const draft = state.draft
    const outgoing = client.outgoingText()
    const width = Math.max(1, rect.columns - 2)
    const lines = outgoing.trim() ? wrapRuns(formatLines(outgoing), width) : []
    const extras = reviewExtras(ctx)
    const signed = outgoing !== draft.text.replace(/^\/\//, "/") && !draft.edit && !draft.voice && !!outgoing.trim()
    // Rows by priority when space is short: who gets it and the message itself first, then
    // what goes with it, then the air.
    const body = above(rect)
    let budget = body.rows - 1 - 1
    const previewMin = lines.length ? Math.min(lines.length, 2) : 0
    budget -= previewMin
    const shownExtras = extras.slice(0, Math.max(0, budget))
    budget -= shownExtras.length
    const air = budget > 0 && lines.length > 0 && budget-- > 0
    const signature = signed && budget > 0 && budget-- > 0
    const previewRows = previewMin + Math.max(0, Math.min(lines.length - previewMin, budget))
    let y = body.y
    // To: the chat by its name, never its identity; its account beside it, quieter.
    put(ctx, body.x, y, "To", ctx.s.style(BG.sheet, TONE.dim), body)
    const at = put(ctx, body.x + (body.columns < 40 ? 9 : 11), y, clip(chat.name, body.columns - 12), ctx.s.style(BG.sheet, TONE.fg, BOLD), body)
    put(ctx, at, y, chat.account ? `${g.dot}${chat.account}` : "", ctx.s.style(BG.sheet, TONE.dim), body)
    y++
    for (const [label, value, tone] of shownExtras) y = labelled(ctx, body, y, label, value, tone)
    if (air) y++
    // The message, whole where it fits: a quote bar in the accent, the text beside it.
    for (let index = 0; index < previewRows && y < body.y + body.rows; index++) {
      const cut = index === previewRows - 1 && lines.length > previewRows
      put(ctx, body.x, y, g.gutter, ctx.s.style(BG.sheet, TONE.accent), body)
      if (cut) {
        const more = `${g.ellipsis} ${lines.length - index} more line${lines.length - index === 1 ? "" : "s"}`
        put(ctx, body.x + 2, y, more, ctx.s.style(BG.sheet, TONE.tertiary, ITALIC), body)
      } else putSegs(ctx, body.x + 2, y, lines[index]!.map((run) => ({ ...run, tone: TONE.fg })), BG.sheet, { x: body.x, y, columns: body.columns, rows: 1 })
      y++
    }
    if (signature) y = text(ctx, body, y, "Your shared signature is added.", TONE.tertiary, ITALIC)
    const lock = state.uncertain
    text(ctx, rect, rect.y + rect.rows - FOOTER - 1 >= y ? rect.y + rect.rows - FOOTER - 1 : y, lock ? "Sending is locked: the last outcome is uncertain." : "Sent once. Never retried automatically.", lock ? TONE.warning : TONE.tertiary, lock ? BOLD : ITALIC)
    if (state.busy) footer(ctx, rect, [], `Sending${g.ellipsis}`)
    else footer(ctx, rect, [button("Edit", "escape", { hint: "Esc" }), button("Send", "enter", { primary: true, hint: "Enter" })])
  },
  scrim: (ctx) => !ctx.client.state.busy,
  keys(ctx, key) {
    if (confirmKey(key)) {
      if (!reviewSettled(ctx)) return true
      const chat = ctx.client.state.selected
      void ctx.client.send().then(() => {
        // Your own new message is where the cursor goes, as in WhatsApp.
        if (ctx.ui.timeline.follow || ctx.client.state.focus === "compose") act.last(ctx)
        if (chat) {
          const editor = ctx.ui.composers.get(chatKey(chat))
          if (editor && editor.value !== ctx.client.state.draft.text) {
            editor.value = ctx.client.state.draft.text
            editor.cursor = editor.value.length
            editor.anchor = -1
          }
        }
        ctx.ui.timeline.follow = true
        ctx.redraw()
      })
      act.focusTo(ctx, "compose")
      return true
    }
    if (key.name === "escape" || (key.ctrl && key.text === "c")) {
      act.close(ctx)
      act.focusTo(ctx, "compose")
      return true
    }
    return key.name !== "char" || !key.ctrl || key.text !== "z"
  },
}

// Quit.

function quitReason(ctx: Ctx): [string, string, number] {
  if (ctx.client.state.busy) return ["A write is in progress. Quitting now leaves its outcome uncertain.", "It is never retried; check the chat when you are back.", TONE.warning]
  if (ctx.client.hasDrafts()) return ["Unsent drafts in this terminal will be discarded.", "Staged attachments stay as files; nothing is sent.", TONE.warning]
  return ["Nothing unsent. Local history stays as it is.", "", TONE.dim]
}

const quit: Dialog = {
  title: "Quit",
  columns: 56,
  rows: (ctx) => {
    const [first, second] = quitReason(ctx)
    const width = sheetBody(ctx, 56)
    return 1 + 1 + lineCount(first, width) + lineCount(second, width) + FOOTER
  },
  draw(ctx, rect) {
    let y = rect.y
    y = text(ctx, rect, y, "Quit the OmaWhatsApp terminal?", TONE.fg, BOLD)
    y++
    const [first, second, tone] = quitReason(ctx)
    y = paragraph(ctx, above(rect), y, first, tone, tone === TONE.warning ? BOLD : 0)
    if (second) paragraph(ctx, above(rect), y, second, TONE.dim)
    const risky = ctx.client.state.busy || ctx.client.hasDrafts()
    footer(ctx, rect, [button("Stay", "escape", { hint: "Esc" }), button("Quit", "enter", { primary: !risky, danger: risky, hint: "Enter" })])
  },
  keys(ctx, key) {
    if (confirmKey(key) || (key.name === "char" && plainKey(key) && key.text.toLowerCase() === "y") || (key.ctrl && key.text === "q")) {
      ctx.quit()
      return true
    }
    if (key.name === "escape" || (key.name === "char" && plainKey(key) && key.text.toLowerCase() === "n")) {
      act.close(ctx)
      return true
    }
    return !(key.ctrl && key.text === "z")
  },
}

// The command palette: commands, actions and keys in one list, by scope.

interface Command {
  title: string
  hint: string
  group: string
  run: (ctx: Ctx) => void | Promise<void>
  needs?: "chat" | "message"
  feature?: Feature
}

type PaletteScope = "all" | "chat" | "message" | "keys"

const SCOPES: readonly { id: PaletteScope; label: string }[] = [
  { id: "all", label: "All" },
  { id: "chat", label: "Chat" },
  { id: "message", label: "Message" },
  { id: "keys", label: "Keys" },
]

function commandList(ctx: Ctx): Command[] {
  const key = (id: string) => act.keyOf(ctx, id)
  const slash = (text: string) => async (c: Ctx) => {
    await c.client.command(text)
    c.redraw()
  }
  const list: Command[] = [
    { title: "Find a chat", hint: key("switchChat"), group: "Go", run: (c) => openFinder(c, false) },
    { title: "New chat with a known contact", hint: key("newChat"), group: "Go", run: (c) => openFinder(c, true) },
    { title: "Search all chats", hint: "F3", group: "Go", run: (c) => act.open(c, "globalSearch") },
    { title: "Find in this conversation", hint: key("find"), group: "Go", needs: "chat", run: (c) => openFind(c) },
    { title: "Next unread chat", hint: "] u", group: "Go", run: (c) => act.nextChat(c, 1, (chat) => chat.unread > 0) },
    { title: "Next chat with a mention", hint: "] m", group: "Go", run: (c) => act.nextChat(c, 1, (chat) => chat.mentioned === true) },
    { title: "Jump to latest message", hint: "G", group: "Go", needs: "chat", run: (c) => act.last(c) },
    { title: "Show or hide the chat list", hint: key("sidebar"), group: "View", run: (c) => c.client.set({ sidebar: !c.client.state.sidebar }) },
    { title: "Chat details drawer", hint: "F4", group: "View", needs: "chat", run: (c) => act.toggleDrawer(c) },
    ...TABS.map((tab) => ({ title: `View: ${viewLabel(tab.id)}`, hint: `/view ${tab.id}`, group: "View", run: (c: Ctx) => act.setView(c, tab.id) })),
    { title: "Only photos and videos", hint: key("photos"), group: "View", needs: "chat" as const, run: slash("/media photos") },
    { title: "Only documents", hint: key("documents"), group: "View", needs: "chat" as const, run: slash("/media docs") },
    { title: "Clear the message filter", hint: "/media", group: "View", needs: "chat" as const, run: async (c: Ctx) => { c.client.set({ messageKind: "", searchMessages: "" }); await c.client.loadMessages(); c.redraw() } },
    { title: "Next account", hint: "Ctrl+G", group: "View", run: (c) => c.client.cycleAccount() },
    { title: "Only unread chats", hint: "Ctrl+U", group: "View", run: (c) => act.toggleUnread(c) },
    { title: "Reply to the message", hint: key("reply"), group: "Message", needs: "message", run: (c) => act.reply(c) },
    { title: "Edit my message", hint: "e", group: "Message", needs: "message", run: (c) => act.edit(c) },
    { title: "React", hint: "+", group: "Message", needs: "message", run: (c) => openReact(c) },
    { title: "Forward", hint: "f", group: "Message", needs: "message", run: (c) => c.client.forward() },
    { title: "Copy text", hint: "y", group: "Message", needs: "message", run: (c) => act.copyCurrent(c) },
    { title: "Select or unselect message", hint: "v or x", group: "Message", needs: "message", run: (c) => c.client.toggleSelection() },
    { title: "Message actions", hint: "Enter or F2", group: "Message", needs: "message", run: (c) => act.open(c, "actions") },
    { title: "Attachment details", hint: key("openMedia"), group: "Message", needs: "message", run: (c) => act.openMedia(c, c.client.state.selectedMessage) },
    { title: "Attach a file", hint: "/attach", group: "Write", needs: "chat", run: (c) => act.open(c, "attach") },
    { title: "Paste from the clipboard", hint: key("paste"), group: "Write", needs: "chat", run: (c) => pasteClipboard(c) },
    { title: "Mention a member", hint: "@", group: "Write", needs: "chat", run: (c) => c.client.mentionMembers() },
    { title: "Record a voice note", hint: key("record"), group: "Write", needs: "chat", run: (c) => c.client.startRecording() },
    { title: "Discard this draft", hint: "/cancel", group: "Write", needs: "chat", run: slash("/cancel") },
    { title: "Select all text in the composer", hint: "Ctrl+Shift+A", group: "Write", needs: "chat", run: (c) => act.selectAllComposer(c) },
    { title: "I checked the uncertain send", hint: "/reviewed", group: "Write", needs: "chat", run: slash("/reviewed") },
    { title: "Chat and account actions", hint: "F6", group: "Actions", run: (c) => act.openFeatures(c) },
    { title: "Keys and shortcuts", hint: "F1", group: "Help", run: (c) => setScope(c, "keys") },
    { title: "Refresh local history", hint: "F5", group: "Help", run: slash("/refresh") },
    { title: "Open native OmaWhatsApp", hint: key("expand"), group: "Help", run: (c) => c.client.native("Media, calls and the full window are in the native app.") },
    { title: "Quit", hint: key("quit"), group: "Help", run: (c) => requestQuit(c) },
  ]
  // Lock now covers this terminal and the desktop app, as the desktop's own Lock now does.
  if (ctx.client.state.lockEnabled) list.push({ title: "Lock now", hint: "", group: "Help", run: (c) => c.client.lock("", true) })
  for (const feature of features) {
    list.push({ title: feature.title, hint: "", group: feature.group, feature, run: (c) => act.openFeatures(c, feature.id) })
  }
  return list
}

/** Whether a command belongs in a scope: what it acts on. */
function inScope(command: Command, scope: PaletteScope) {
  if (scope === "all") return true
  const on = command.feature ? command.feature.scope : command.needs ?? (command.group === "Write" ? "chat" : "")
  return scope === "message" ? on === "message" : on === "chat"
}

const effectTone = (tone: string) => (tone === "danger" ? TONE.danger : tone === "warning" ? TONE.warning : tone === "info" ? TONE.info : tone === "accent" ? TONE.accent : TONE.dim)

const paletteItems = memo((ctx, out) => {
  const state = ctx.client.state
  out.push(ctx.ui.field.value, ctx.ui.palette.view, state.chats, state.selected, state.messages, state.selectedMessage, state.selectedIds, ctx.ui.palette.recent, state.shortcuts, state.enterSends, ctx.layout.screen.columns >= 80)
}, (ctx): Item[] => {
  const scope = ctx.ui.palette.view
  if (scope === "keys") return keyRows(ctx).map((row) => row.item)
  const query = ctx.ui.field.value.trim()
  const state = ctx.client.state
  const recent = ctx.ui.palette.recent
  const commands = commandList(ctx).filter((command) => inScope(command, scope))
  const context = act.featureContext(ctx)
  const effectOf = (command: Command) => {
    const feature = command.feature
    if (!feature) return undefined
    const badge = effectBadge(feature.effect)
    return { label: badge.label, tone: effectTone(badge.tone) }
  }
  const toItem = (item: Command, match: Match | null, category: boolean): Item => {
    const disabled = item.needs === "chat" && !state.selected ? "needs a chat" : item.needs === "message" && !ctx.client.message() ? "needs a message" : item.feature ? unavailableReason(item.feature, context) || undefined : undefined
    const segs = highlight(item.title, match ? { score: 0, positions: match.positions.filter((position) => position < item.title.length) } : null)
    const effect = effectOf(item)
    return {
      segs,
      key: item.feature ? "" : item.hint,
      ...(effect ? { effect } : {}),
      ...(category ? { category: item.group } : {}),
      ...(disabled ? { disabled } : {}),
      run: async (c: Ctx) => {
        c.ui.palette.recent = [item.title, ...c.ui.palette.recent.filter((title) => title !== item.title)].slice(0, 5)
        await item.run(c)
      },
    }
  }
  // Actions that would change nothing here (pin a pinned chat) are left out.
  const live = commands.filter((command) => !command.feature || !stateReason(command.feature, context))
  if (!query) {
    // Sections: recently used first, then each group under its name.
    const out: Item[] = []
    const used = recent.map((title) => live.find((command) => command.title === title)).filter((command): command is Command => !!command)
    if (used.length) out.push({ segs: [S("Recent")], header: true }, ...used.map((command) => toItem(command, null, false)))
    let group = ""
    for (const command of live) {
      if (command.group !== group) {
        group = command.group
        out.push({ segs: [S(group)], header: true })
      }
      out.push(toItem(command, null, false))
    }
    return out
  }
  const boost = (command: Command) => (recent.includes(command.title) ? 20 - recent.indexOf(command.title) : 0) - (command.feature?.effect === "destructive" ? 5 : 0)
  return rank(live, query, (command) => command.title, false, boost).map(({ item, match }) => toItem(item, match, true))
})

/** Shows the palette on a scope: All, Chat, Message or Keys. */
function setScope(ctx: Ctx, scope: PaletteScope) {
  const { ui, client } = ctx
  ui.palette.view = scope
  ui.list = { index: 0, offset: 0, modal: client.state.modal ?? "" }
  if (client.state.modal !== "commands" && client.state.modal !== "help") act.open(ctx, scope === "keys" ? "help" : "commands")
  ctx.redraw()
}

function runItem(ctx: Ctx, item: Item | undefined, closeFirst = true) {
  if (!item || item.header) return
  if (item.disabled) {
    ctx.client.notice(`Not here: ${item.disabled}.`, true)
    return
  }
  if (closeFirst) {
    ctx.client.set({ modal: null, modalStack: [] })
  }
  void Promise.resolve(item.run?.(ctx)).then(() => ctx.redraw())
  ctx.redraw()
}

/** The most list rows a palette shows at once. */
const PALETTE_ROWS = 16

/** The palette's list height, gliding to what its results need. */
function paletteListRows(ctx: Ctx) {
  const items = paletteItems(ctx)
  const want = Math.max(1, Math.min(PALETTE_ROWS, listRows(ctx, items)))
  const glide = ctx.ui.glide.palette
  if (glide.target !== want) {
    if (glide.value < 1) glide.set(want)
    else move(ctx.ui, glide, want)
  }
  return Math.max(1, Math.round(glide.update(ctx.frame)))
}

const palette: Dialog = {
  title: "Commands",
  titleFor: (ctx) => (ctx.ui.palette.view === "keys" ? "Keys" : "Commands"),
  columns: 76,
  // The field, the scopes, then the list: one result is a short sheet.
  rows: (ctx) => 2 + paletteListRows(ctx),
  draw(ctx, rect) {
    const { ui } = ctx
    const items = paletteItems(ctx)
    const keys = ui.palette.view === "keys"
    drawField(ctx, rect, keys ? "Filter keys and actions" : "Type a command, an action or a setting", keys ? ctx.g.search : ":")
    const scope = SCOPES.findIndex((item) => item.id === ui.palette.view)
    segmented(ctx, { x: rect.x, y: rect.y + 1, columns: rect.columns, rows: 1 }, SCOPES, Math.max(0, scope), "sheet.scope", ui.glide.scope)
    const count = counter(ctx, items)
    if (count && ui.dialogBox) {
      // The counter, in the title row before the close button: selectable rows only.
      putRight(ctx, rect.x + rect.columns - 5, rect.y - 1, count, ctx.s.style(BG.sheet, TONE.tertiary), { x: rect.x, y: rect.y - 1, columns: rect.columns, rows: 1 })
    }
    drawList(ctx, { x: rect.x, y: rect.y + 2, columns: rect.columns, rows: rect.rows - 2 }, items, keys ? "Nothing matches" : "No command matches")
  },
  keys(ctx, key) {
    const items = paletteItems(ctx)
    const { ui } = ctx
    if (key.name === "escape") return act.close(ctx), true
    if (key.name === "tab") {
      // Tab and Shift+Tab step through the scopes.
      const at = SCOPES.findIndex((item) => item.id === ui.palette.view)
      setScope(ctx, SCOPES[(at + (key.shift ? SCOPES.length - 1 : 1)) % SCOPES.length]!.id)
      return true
    }
    if (key.name === "enter" && key.alone) {
      if (ui.palette.view === "keys") return editShortcut(ctx), true
      return runItem(ctx, items[ui.list.index]), true
    }
    return listKeys(ctx, key, items.length, (index) => items[index]?.header === true) || fieldKeys(ctx, key) || swallow(key)
  },
  items: (ctx) => paletteItems(ctx).filter((item) => !item.header).map((item, index) => ({ value: String(index), label: item.segs.map((seg) => seg.text).join("") })),
}

/** Keys a dialog never passes on, except Ctrl+Z, which suspends. */
function swallow(key: Key) {
  return !(key.ctrl && key.name === "char" && key.text === "z")
}

// The chat finder.

export function openFinder(ctx: Ctx, people: boolean) {
  ctx.ui.finder = { value: "", index: 0, peopleFirst: people, people: [], gen: ctx.ui.finder.gen + 1, timer: null, searching: false }
  act.open(ctx, "finder")
  if (people) searchPeople(ctx)
}

function searchPeople(ctx: Ctx) {
  const finder = ctx.ui.finder
  const gen = ++finder.gen
  const query = parseQuery(ctx.ui.field.value).text
  finder.searching = true
  ctx.client.people(query).then((people) => {
    if (gen !== ctx.ui.finder.gen) return
    ctx.ui.finder.people = people.slice(0, 20)
    ctx.ui.finder.searching = false
    ctx.redraw()
  }, () => {
    if (gen === ctx.ui.finder.gen) ctx.ui.finder.searching = false
  })
}

const finderItems = memo((ctx, out) => {
  const finder = ctx.ui.finder
  out.push(ctx.ui.field.value, ctx.client.state.chats, finder.people, finder.gen, finder.searching, finder.peopleFirst)
}, (ctx): Item[] => {
  const raw = ctx.ui.field.value
  const query = parseQuery(raw)
  const state = ctx.client.state
  const multi = new Set(state.chats.map((chat) => chat.account)).size > 1
  const pool = state.chats.filter((chat) => (!query.account || chat.account.toLowerCase().startsWith(query.account)) && (!query.unread || chat.unread > 0) && (!query.view || (query.view === "groups" ? chat.kind === "group" || chat.jid.endsWith("@g.us") : query.view === "archived" ? chat.archived : query.view === "pinned" ? chat.pinned : query.view === "muted" ? chat.muted : true)))
  const ranked = rank(pool, query.text, (chat) => chat.name || chat.jid, query.exact)
  const chats: Item[] = ranked.slice(0, 60).map(({ item, match }) => ({
    segs: [...highlight(item.name || item.jid, match), S(item.unread ? `  ${item.unread} unread` : "", TONE.accent, BOLD)],
    right: [S(multi ? item.account : item.kind === "group" || item.jid.endsWith("@g.us") ? "group" : "", TONE.tertiary)],
    run: (c: Ctx) => act.openChat(c, item),
  }))
  const known = new Set(state.chats.map((chat) => chatKey(chat)))
  const people: Item[] = ctx.ui.finder.people.filter((person) => !known.has(chatKey(person)) || person.new_contact).map((person) => ({
    segs: [...highlight(person.name, fuzzy(query.text, person.name)), S(person.new_contact ? "  new chat" : "", TONE.info)],
    right: [S(person.phone || "", TONE.tertiary)],
    run: (c: Ctx) => act.openChat(c, person),
  }))
  const out: Item[] = []
  const chatPart = chats.length ? [{ segs: [S("Chats")], header: true }, ...chats] : []
  const peoplePart = people.length ? [{ segs: [S(ctx.ui.finder.searching ? "People · searching…" : "People")], header: true }, ...people] : []
  if (ctx.ui.finder.peopleFirst) out.push(...peoplePart, ...chatPart)
  else out.push(...chatPart, ...peoplePart)
  return out
})

const FINDER_SCOPES = [{ label: "Chats" }, { label: "People" }] as const

const finder: Dialog = {
  title: "Find a chat",
  titleFor: (ctx) => (ctx.ui.finder.peopleFirst ? "New chat" : "Find a chat"),
  columns: 64,
  // Sized to the list, but steady while you type: it only grows.
  rows: (ctx) => 2 + Math.max(6, Math.min(16, listRows(ctx, finderItems(ctx)))),
  draw(ctx, rect) {
    const peopleFirst = ctx.ui.finder.peopleFirst
    drawField(ctx, rect, peopleFirst ? "Search a name or type a number" : "Go to chat")
    segmented(ctx, { x: rect.x, y: rect.y + 1, columns: rect.columns, rows: 1 }, FINDER_SCOPES, peopleFirst ? 1 : 0, "sheet.people", ctx.ui.glide.scope)
    drawList(ctx, { x: rect.x, y: rect.y + 2, columns: rect.columns, rows: rect.rows - 2 }, finderItems(ctx), ctx.ui.finder.searching ? "Searching contacts…" : "No chat or known contact matches")
  },
  keys(ctx, key) {
    const items = finderItems(ctx)
    if (key.name === "escape") return act.close(ctx), true
    if (key.name === "enter" && key.alone) return runItem(ctx, items[ctx.ui.list.index]), true
    if (key.name === "tab" && !key.shift) {
      togglePeople(ctx)
      return true
    }
    const before = ctx.ui.field.value
    const handled = listKeys(ctx, key, items.length, (index) => items[index]?.header === true) || fieldKeys(ctx, key)
    if (ctx.ui.field.value !== before && (ctx.ui.finder.peopleFirst || ctx.ui.field.value.trim().length >= 2)) searchPeople(ctx)
    return handled || swallow(key)
  },
  items: (ctx) => finderItems(ctx).filter((item) => !item.header).map((item, index) => ({ value: String(index), label: item.segs.map((seg) => seg.text).join("") })),
}

/** People first, or chats first: Tab, or a tap on the finder's segments. */
function togglePeople(ctx: Ctx) {
  ctx.ui.finder.peopleFirst = !ctx.ui.finder.peopleFirst
  ctx.ui.list.index = 0
  searchPeople(ctx)
  ctx.redraw()
}

// Search everything: one read per chat, at search priority, abortable.

const SEARCH_CHATS = 80

async function startGlobalSearch(ctx: Ctx) {
  const query = ctx.ui.field.value.trim()
  ctx.ui.global?.abort?.abort()
  if (!query) {
    ctx.ui.global = null
    ctx.redraw()
    return
  }
  const all = ctx.client.filteredChats().filter((chat) => !chat.new_contact)
  const chats = all.slice(0, SEARCH_CHATS)
  const abort = new AbortController()
  const global = { query, groups: [] as { chat: Chat; hits: Message[] }[], scanned: 0, total: chats.length, of: all.length, abort, index: 0, done: false, flat: [] as { chat: Chat; message: Message }[] }
  ctx.ui.global = global
  ctx.ui.list.index = 0
  ctx.redraw()
  for (const chat of chats) {
    if (abort.signal.aborted) return
    try {
      const hits = await ctx.client.searchChat(chat, query, abort.signal)
      if (abort.signal.aborted) return
      if (hits.length) {
        global.groups.push({ chat, hits: hits.slice(-20).reverse() })
        for (const message of hits.slice(-20).reverse()) global.flat.push({ chat, message })
      }
    } catch {
      if (abort.signal.aborted) return
    }
    global.scanned++
    ctx.redraw()
  }
  global.done = true
  ctx.redraw()
}

/** Searches 150 ms after typing stops: each keystroke restarts the wait. */
function scheduleGlobalSearch(ctx: Ctx) {
  const { ui } = ctx
  if (ui.finder.timer) ui.timers.clearTimeout(ui.finder.timer)
  ui.finder.timer = ui.timers.setTimeout(() => {
    ui.finder.timer = null
    void startGlobalSearch(ctx)
  }, 150)
}

const globalItems = memo((ctx, out) => {
  const global = ctx.ui.global
  out.push(global, global?.flat.length ?? 0, ctx.ui.field.value.trim() === global?.query)
}, (ctx): Item[] => {
  const global = ctx.ui.global
  if (!global) return []
  // Results for an older query are quiet until the new search lands.
  const stale = global.query !== ctx.ui.field.value.trim()
  const out: Item[] = []
  for (const group of global.groups) {
    out.push({ segs: [S(`${group.chat.name}${ctx.g.dot}${group.hits.length}`)], header: true })
    for (const message of group.hits) {
      const body = (message.text || message.filename || "").replace(/\s+/g, " ")
      const hit = exactMatch(global.query, body)
      // Only a hit far along the text is brought into view, with an ellipsis before it.
      const at = hit?.positions[0] ?? 0
      const start = at > 40 ? at - 16 : 0
      const shown = (start ? ctx.g.ellipsis : "") + body.slice(start)
      const shifted = hit ? { score: hit.score, positions: hit.positions.map((position) => position - start + (start ? ctx.g.ellipsis.length : 0)) } : null
      const segs = [S(message.from_me ? "You: " : message.sender ? `${message.sender.split(" ")[0]}: ` : "", TONE.dim), ...matchSegs(shown, shifted)]
      out.push({
        segs: stale ? segs.map((seg) => ({ ...seg, tone: TONE.tertiary, bg: undefined })) : segs,
        right: [S(clock(message.timestamp, ctx.client.state.timeFormat), TONE.tertiary)],
        run: async (c: Ctx) => {
          await act.openChat(c, group.chat, "messages")
          const index = c.client.state.messages.findIndex((item) => item.id === message.id)
          if (index >= 0) act.jumpTo(c, index)
          else c.client.notice("That message is older than the loaded page. Use Ctrl+F after loading older messages.")
        },
      })
    }
  }
  return out
})

/** Text with a literal hit drawn in the match style. */
function matchSegs(text: string, match: Match | null): Seg[] {
  if (!match || !match.positions.length) return [S(text)]
  const from = match.positions[0]!
  const to = match.positions[match.positions.length - 1]! + 1
  return [S(text.slice(0, from)), { text: text.slice(from, to), tone: TONE.fg, flags: BOLD, bg: BG.match }, S(text.slice(to))].filter((seg) => seg.text)
}

const globalSearch: Dialog = {
  title: "Search all chats",
  columns: 80,
  // Sized to what it shows: short until there are results.
  rows: (ctx) => (ctx.ui.global?.flat.length ? 2 + Math.max(4, Math.min(18, listRows(ctx, globalItems(ctx)))) : 4),
  draw(ctx, rect) {
    const { g } = ctx
    drawField(ctx, rect, "Words to find in local history")
    const global = ctx.ui.global
    if (global) {
      const scope = global.of > global.total ? `first ${global.total} of ${global.of} chats` : `${global.scanned}/${global.total} chats`
      const spinning = global.done ? "Done" : `${g.spinner[pace(ctx, MOTION.spinner) % g.spinner.length]} Searching`
      const status = `${spinning}${g.dot}${global.done && global.of <= global.total ? `${global.total} chats` : scope}${g.dot}${global.flat.length} match${global.flat.length === 1 ? "" : "es"}`
      put(ctx, rect.x, rect.y + 1, clip(status, rect.columns), ctx.s.style(BG.sheet, TONE.tertiary), rect)
    }
    const list = { x: rect.x, y: rect.y + 2, columns: rect.columns, rows: rect.rows - 2 }
    const items = globalItems(ctx)
    if (items.length) drawList(ctx, list, items, "")
    else {
      const message = !global ? `Type to search every chat${g.dot}nothing is sent` : global.done ? `No matches for “${clip(global.query, 30)}”` : ""
      if (message) put(ctx, centred(list, widthOf(message)), list.y + Math.floor((list.rows - 1) / 2), message, ctx.s.style(BG.sheet, TONE.tertiary, ITALIC), list)
    }
  },
  keys(ctx, key) {
    const items = globalItems(ctx)
    if (key.name === "escape") {
      ctx.ui.global?.abort?.abort()
      if (ctx.ui.finder.timer) ctx.ui.timers.clearTimeout(ctx.ui.finder.timer)
      ctx.ui.global = null
      act.close(ctx)
      return true
    }
    if (key.name === "enter" && key.alone) {
      const item = items[ctx.ui.list.index]
      if (item && !item.header && ctx.ui.global?.query === ctx.ui.field.value.trim()) runItem(ctx, item)
      else void startGlobalSearch(ctx)
      return true
    }
    const before = ctx.ui.field.value
    const handled = listKeys(ctx, key, items.length, (index) => items[index]?.header === true) || fieldKeys(ctx, key)
    if (ctx.ui.field.value !== before) scheduleGlobalSearch(ctx)
    return handled || swallow(key)
  },
  items: (ctx) => globalItems(ctx).filter((item) => !item.header).map((item, index) => ({ value: String(index), label: item.segs.map((seg) => seg.text).join("") })),
}

// Features: list, fields, review, result.

const featureItems = memo((ctx, out) => {
  const fsm = ctx.ui.panels.feature
  const state = ctx.client.state
  out.push(ctx.ui.field.value, fsm.context, state.selected, state.messages, state.selectedMessage, state.chats)
}, (ctx): { feature: Feature; item: Item }[] => {
  const fsm = ctx.ui.panels.feature
  const context = fsm.context ?? act.featureContext(ctx)
  // What would change nothing (pin a pinned chat) is left out; its other half shows.
  const live = features.filter((feature) => !stateReason(feature, context))
  const boost = (feature: Feature) => (feature.effect === "destructive" ? -5 : 0) - (unavailableReason(feature, context) ? 10 : 0)
  const ranked = rank(live, ctx.ui.field.value.trim(), (feature) => `${feature.title} ${feature.group}`, false, boost)
  return ranked.map(({ item: feature, match }) => {
    const badge = effectBadge(feature.effect)
    const reason = unavailableReason(feature, context)
    return {
      feature,
      item: {
        segs: highlight(feature.title, { score: 0, positions: match.positions.filter((position) => position < feature.title.length) }),
        category: feature.group,
        effect: { label: badge.label, tone: effectTone(badge.tone) },
        ...(reason ? { disabled: reason } : {}),
      },
    }
  })
})

function featureTarget(ctx: Ctx) {
  const fsm = ctx.ui.panels.feature
  const feature = fsm.feature
  const context = fsm.context
  if (!feature || !context) return ""
  if (feature.scope === "account") return `account ${context.account || "(default)"}`
  const chat = context.chat
  const target = chat ? `${chat.name} · ${chat.account}` : ""
  if (feature.scope === "message") {
    const count = context.messages?.length && ["star", "delete"].includes(feature.command) ? context.messages.length : 1
    return count > 1 ? `${count} selected messages in ${target}` : `message “${clip(context.message?.text || context.message?.filename || "attachment", 40)}” in ${target}`
  }
  return target
}

/** A feature that only reads this computer's history: it runs at once, with no review. */
const readsLocally = (feature: Feature) => feature.effect === "local-read"

/** Runs the chosen feature once; its result or error shows in the sheet. */
function runFeature(ctx: Ctx) {
  const fsm = ctx.ui.panels.feature
  const feature = fsm.feature
  if (!feature || fsm.working) return
  fsm.working = true
  const context = fsm.context ?? act.featureContext(ctx)
  void ctx.client.runFeature(feature, fsm.values, context).then((result) => {
    fsm.working = false
    fsm.result = result.error ? null : result.lines
    fsm.error = result.error
    fsm.uncertain = result.uncertain
    ctx.ui.list.index = 0
    ctx.redraw()
  })
  ctx.redraw()
}

const FEATURE_WIDTH = 78

const featuresDialog: Dialog = {
  title: "Actions",
  titleFor: (ctx) => ctx.ui.panels.feature.feature?.title ?? "Actions",
  columns: FEATURE_WIDTH,
  rows: (ctx) => {
    const fsm = ctx.ui.panels.feature
    const feature = fsm.feature
    const width = sheetBody(ctx, FEATURE_WIDTH)
    if (!feature) return 1 + Math.max(6, Math.min(18, listRows(ctx, featureItems(ctx).map((entry) => entry.item)))) + 1
    if (fsm.result || fsm.error) return 2 + Math.max(1, Math.min(16, (fsm.result?.length ?? 0) + lineCount(fsm.error, width))) + FOOTER
    if (fsm.working && readsLocally(feature)) return 3
    if (!fsm.review) return 2 + 1 + 1 + 1 + FOOTER
    return 2 + 1 + (feature.fields?.length ?? 0) + (ctx.client.demo ? 2 : 0) + (feature.effect === "destructive" ? 2 : 0) + FOOTER
  },
  draw(ctx, rect) {
    const fsm = ctx.ui.panels.feature
    const feature = fsm.feature
    const s = ctx.s
    if (!feature) {
      drawField(ctx, rect, "Find an action: pin, mute, export, poll, settings…")
      drawList(ctx, { x: rect.x, y: rect.y + 1, columns: rect.columns, rows: rect.rows - 2 }, featureItems(ctx).map((entry) => entry.item), "No action matches")
      if (fsm.error) text(ctx, rect, rect.y + rect.rows - 1, fsm.error, TONE.danger)
      else text(ctx, rect, rect.y + rect.rows - 1, "Writes are always reviewed first.", TONE.tertiary, ITALIC)
      return
    }
    // A read of local history: it runs as soon as it's chosen, its result in this sheet.
    if (fsm.review && readsLocally(feature) && !fsm.working && !fsm.result && !fsm.error) runFeature(ctx)
    const badge = effectBadge(feature.effect)
    const tone = badge.tone === "danger" ? TONE.danger : badge.tone === "warning" ? TONE.warning : badge.tone === "info" ? TONE.info : TONE.accent
    let y = rect.y
    const target = featureTarget(ctx)
    const end = capsule(ctx, rect.x, y, badge.label, { fill: BG.chip, tone, flags: tone === TONE.danger || tone === TONE.warning ? BOLD : 0, on: BG.sheet }, rect)
    put(ctx, end + 1, y, clip(target, rect.x + rect.columns - end - 1), s.style(BG.sheet, TONE.dim), rect)
    y += 2
    if (fsm.result || fsm.error) {
      const body = above(rect)
      if (fsm.error) y = paragraph(ctx, body, y, fsm.error, fsm.uncertain ? TONE.warning : TONE.danger, BOLD)
      drawResult(ctx, { x: body.x, y, columns: body.columns, rows: Math.max(0, body.y + body.rows - y) }, fsm.result ?? [])
      footer(ctx, rect, [button(fsm.result || fsm.uncertain ? "Close" : "Back", "escape", { primary: true, hint: "Esc" })])
      return
    }
    if (fsm.working && readsLocally(feature)) {
      text(ctx, rect, y, `${ctx.g.spinner[pace(ctx, MOTION.spinner) % ctx.g.spinner.length]} Reading local history${ctx.g.ellipsis}`, TONE.tertiary)
      return
    }
    if (!fsm.review) {
      const field = feature.fields![fsm.step]!
      y = text(ctx, rect, y, `${field.label}${field.optional ? " (optional)" : ""}`, TONE.fg, BOLD)
      const choices = field.type === "boolean" ? ["no", "yes"] : field.choices
      if (choices) {
        // The choices as capsules: a tap picks one, as ↑↓ do.
        let x = rect.x
        for (const choice of choices) {
          const on = ctx.ui.field.value === choice
          const start = x
          x = capsule(ctx, x, y, choice, { fill: on ? BG.accentFill : BG.chip, tone: on ? TONE.onAccent : TONE.fg, flags: on ? BOLD : 0, on: BG.sheet }, rect)
          hit(ctx.ui.touch, start, y, x - start, 1, "dialog.choice", 0, choice)
          x += 2
        }
        if (field.hint) put(ctx, x, y, clip(field.hint, Math.max(0, rect.x + rect.columns - x)), s.style(BG.sheet, TONE.tertiary), rect)
        y++
      } else {
        const hint = field.hint ?? (field.type === "list" ? "Separate items with |" : field.type === "number" ? "A whole number" : `Step ${fsm.step + 1} of ${feature.fields!.length}`)
        y = text(ctx, rect, y, hint, TONE.tertiary)
      }
      drawField(ctx, { x: rect.x, y, columns: rect.columns, rows: 1 }, field.label, ctx.g.arrow)
      const last = fsm.step + 1 >= feature.fields!.length
      footer(ctx, rect, [button(fsm.step === 0 && fsm.origin === "direct" ? "Cancel" : "Back", "escape", { hint: "Esc" }), button(last ? "Review" : "Next", "enter", { primary: true, hint: "Enter" })])
      return
    }
    const write = feature.effect === "whatsapp-write" || feature.effect === "destructive" || feature.effect === "local-change" || feature.effect === "interactive"
    y = text(ctx, rect, y, write ? "Review: this changes WhatsApp or your settings, exactly once." : "Review: this reads from WhatsApp, once.", write ? TONE.warning : TONE.dim, write ? BOLD : 0)
    for (const field of feature.fields ?? []) y = labelled(ctx, rect, y, clip(field.label, 10), fsm.values[field.key] || "(empty)")
    if (ctx.client.demo) y = text(ctx, rect, y + 1, "Synthetic demo: runs against in-memory data only.", TONE.tertiary, ITALIC)
    if (feature.effect === "destructive") text(ctx, rect, Math.max(y + 1, rect.y + rect.rows - FOOTER - 1), "This cannot be undone.", TONE.danger, BOLD)
    const leave = fsm.origin === "direct" && !feature.fields?.length ? "Cancel" : "Back"
    if (fsm.working) footer(ctx, rect, [], `Working${ctx.g.ellipsis}`)
    else footer(ctx, rect, [button(leave, "escape", { hint: "Esc" }), button("Run once", "enter", { primary: feature.effect !== "destructive", danger: feature.effect === "destructive", hint: "Enter" })])
  },
  keys(ctx, key) {
    const fsm = ctx.ui.panels.feature
    const feature = fsm.feature
    if (!feature) {
      const items = featureItems(ctx)
      if (key.name === "escape") return act.close(ctx), true
      if (key.name === "enter" && key.alone) {
        const entry = items[ctx.ui.list.index]
        if (entry) {
          fsm.origin = "list"
          act.chooseFeature(ctx, entry.feature)
        }
        return true
      }
      return listKeys(ctx, key, items.length) || fieldKeys(ctx, key) || swallow(key)
    }
    if (fsm.result || fsm.error) {
      if (key.name === "escape" || key.name === "enter") {
        if (fsm.result || fsm.uncertain) act.close(ctx)
        else {
          fsm.error = ""
          fsm.review = !feature.fields?.length || fsm.review
          // A local read that failed: back to where it was chosen, not into a review it never had.
          if (readsLocally(feature)) {
            if (fsm.origin === "direct") act.close(ctx)
            else fsm.feature = null
          }
        }
        ctx.redraw()
        return true
      }
      if (key.name === "down" || key.name === "up" || key.name === "pagedown" || key.name === "pageup") {
        const step = key.name === "down" ? 1 : key.name === "up" ? -1 : key.name === "pagedown" ? ctx.ui.modalRows : -ctx.ui.modalRows
        ctx.ui.list.index = Math.max(0, ctx.ui.list.index + step)
        ctx.redraw()
        return true
      }
      return swallow(key)
    }
    if (fsm.working && readsLocally(feature)) {
      if (key.name === "escape") return act.close(ctx), true
      return swallow(key)
    }
    if (!fsm.review) {
      const field = feature.fields![fsm.step]!
      if (key.name === "escape") {
        if (fsm.step === 0) {
          // Opened straight to this action: Esc leaves, never into a list it didn't come from.
          if (fsm.origin === "direct") return act.close(ctx), true
          fsm.feature = null
          ctx.ui.field = createEditor()
        } else {
          fsm.step--
          ctx.ui.field = createEditor(fsm.values[feature.fields![fsm.step]!.key] ?? "")
        }
        ctx.redraw()
        return true
      }
      const choices = field.type === "boolean" ? ["no", "yes"] : field.choices
      if (choices && (key.name === "up" || key.name === "down" || key.name === "left" || key.name === "right")) {
        const at = choices.indexOf(ctx.ui.field.value)
        const forward = key.name === "down" || key.name === "right"
        ctx.ui.field = createEditor(choices[(at + (forward ? 1 : -1) + choices.length) % choices.length]!)
        ctx.redraw()
        return true
      }
      if (key.name === "enter" && key.alone) {
        fsm.values[field.key] = ctx.ui.field.value
        if (fsm.step + 1 < feature.fields!.length) {
          fsm.step++
          ctx.ui.field = createEditor(fsm.values[feature.fields![fsm.step]!.key] ?? act.defaultValue(feature, fsm.step))
        } else {
          fsm.review = true
        }
        ctx.redraw()
        return true
      }
      return fieldKeys(ctx, key) || swallow(key)
    }
    if (key.name === "escape") {
      if (feature.fields?.length) {
        fsm.review = false
        fsm.step = feature.fields.length - 1
        ctx.ui.field = createEditor(fsm.values[feature.fields[fsm.step]!.key] ?? "")
      } else if (fsm.origin === "direct") return act.close(ctx), true
      else fsm.feature = null
      ctx.redraw()
      return true
    }
    if (confirmKey(key) && !fsm.working) {
      runFeature(ctx)
      return true
    }
    return swallow(key)
  },
  items: (ctx) => (ctx.ui.panels.feature.feature ? [] : featureItems(ctx).map((entry, index) => ({ value: String(index), label: entry.feature.title }))),
  // The list and a finished result close on the scrim; a step, a review or a run in progress don't.
  scrim: (ctx) => {
    const fsm = ctx.ui.panels.feature
    return !fsm.working && (!fsm.feature || !!fsm.result)
  },
}

/**
 * Lines too long for their rows, in a tui ScrollArea: the arrows and page keys scroll it, a
 * finger drags it, the wheel turns it, and a bar on its right shows where it is.
 */
function drawScroll(ctx: Ctx, id: string, rect: Rect, lines: readonly string[], tone: number = TONE.fg) {
  const { ui, s } = ctx
  if (rect.rows <= 0) return
  const most = Math.max(0, lines.length - rect.rows)
  ui.list.index = Math.max(0, Math.min(ui.list.index, most))
  ui.modalRows = rect.rows
  if (lines.length > rect.rows) area(ui.touch, rect, "result")
  const style = s.style(BG.sheet, tone)
  ScrollArea.Root(ctx.frame, { id, label: "Text", total: lines.length, offset: ui.list.index, onOffsetChange: (offset) => {
    ui.list.index = offset
  } }, (root) => ScrollArea.Viewport(root, rect, (part) => {
    const offset = part.api.offset()
    const view = part.rect
    for (let row = 0; row < view.rows && offset + row < lines.length; row++) put(ctx, view.x, view.y + row, clip(lines[offset + row]!, view.columns), style, view)
  }))
}

/** A feature's result lines: plain text, scrolled when there are more than fit. */
function drawResult(ctx: Ctx, rect: Rect, lines: readonly string[]) {
  drawScroll(ctx, "result", rect, lines)
}

// Keys: every catalog action, its keys and its terminal note, plus aliases.

interface KeyRow {
  id: string
  item: Item
}

const TERMINAL_KEYS: [string, string][] = [
  ["Ctrl+P or :", "Commands"],
  ["F1 or ?", "Keys (this list)"],
  ["F2 or Enter", "Message actions, in the conversation"],
  ["F3 or Ctrl+Shift+F", "Search all chats"],
  ["F4 or g i", "Chat details drawer"],
  ["F5", "Refresh local history; in the composer, pick a group mention"],
  ["F6", "Chat and account actions"],
  ["Tab / Shift+Tab", "Next / previous pane"],
  ["{ } or Shift+arrows", "Chat views, in the chat list"],
  ["Ctrl+U", "Unread chats only (again: back)"],
  ["Ctrl+G", "Next account"],
  ["v or x", "Select a message (forward, star or delete many)"],
  ["i, a or c", "Write, from the conversation"],
  ["Ctrl+A / Ctrl+E", "Line start / end, in the composer"],
  ["Ctrl+U / Ctrl+K / Ctrl+W", "Delete to line start / end / a word, in the composer"],
  ["Ctrl+Shift+A", "Select all text in the composer"],
  ["Ctrl+Z / Ctrl+Y", "Undo / redo in the composer"],
  ["Ctrl+C", "Copy the composer selection, or quit when nothing is selected"],
]

/** What a catalog action's note says in the terminal, without the desktop's scope label. */
function actionNote(action: (typeof catalog)[number]) {
  const note = terminalNote(action)
  if (note !== "Terminal") return note
  const description = (action.description ?? "").replace(/^Full app( and mini client)?\.?( · )?/, "")
  return description.charAt(0).toUpperCase() + description.slice(1)
}

// The everyday actions in the order people reach for them.
const EVERYDAY = ["switchChat", "newChat", "find", "sidebar", "documents", "photos", "record", "quit"]

const keyRows = memo((ctx, out) => {
  const state = ctx.client.state
  out.push(ctx.ui.field.value, state.shortcuts, state.enterSends)
}, (ctx): KeyRow[] => {
  const state = ctx.client.state
  const query = ctx.ui.field.value.trim()
  const rows: KeyRow[] = []
  // Open chat 1…9 is one row, not nine.
  const actions = catalog.filter((action) => !/^chat[2-9]$/.test(action.id))
  const order = (action: (typeof catalog)[number]) => {
    const at = EVERYDAY.indexOf(action.id)
    return action.id === "chat1" ? EVERYDAY.length - 1.5 : at < 0 ? EVERYDAY.length : at
  }
  const sorted = actions.map((action, index) => ({ action, index })).sort((a, b) => (a.action.group === b.action.group && a.action.group === "Everyday actions" ? order(a.action) - order(b.action) : 0) || a.index - b.index).map((entry) => entry.action)
  const ranked = rank(sorted, query, (action) => `${action.id === "chat1" ? "Open chat 1-9" : action.title} ${action.group} ${bindings(action.id, state.shortcuts, state.enterSends).join(" ")}`)
  let group = ""
  let lastNote = ""
  for (const { item: action } of ranked) {
    if (!query && action.group !== group) {
      group = action.group
      lastNote = ""
      rows.push({ id: "", item: { segs: [S(group)], header: true } })
    }
    const keys = action.id === "chat1" ? ["Alt+1…9"] : bindings(action.id, state.shortcuts, state.enterSends)
    const desktop = keys.filter(desktopOnlyBinding)
    const shown = keys.filter((key) => !desktopOnlyBinding(key))
    // A note said once for a run of actions that share it, not on every row.
    const full = actionNote(action)
    const note = full === lastNote ? "" : full
    lastNote = full
    rows.push({
      id: action.id === "chat1" ? "" : action.id,
      item: {
        segs: [S(action.id === "chat1" ? "Open chat 1–9" : action.title)],
        hint: note,
        right: [S(shown.join(" / ") || (desktop.length ? "desktop only" : "unassigned"), shown.length ? TONE.accent : TONE.tertiary, shown.length ? BOLD : ITALIC)],
      },
    })
  }
  // One hint column for the whole sheet: just past the widest title that has a hint.
  const hintAt = Math.max(0, ...rows.filter((row) => row.item.hint).map((row) => segsWidth(row.item.segs)))
  if (hintAt) for (const row of rows) if (!row.item.header) row.item.hintAt = hintAt
  const { active, dropped } = effectiveAliases(state.shortcuts, state.enterSends)
  const aliases = [...active.map((alias) => ({ alias, by: "" })), ...dropped]
  const filtered = aliases.filter(({ alias }) => !query || fuzzy(query, alias.title + " " + alias.keys))
  if (filtered.length) rows.push({ id: "", item: { segs: [S("Vim-style keys (outside text fields)")], header: true } })
  for (const { alias, by } of filtered) rows.push({ id: "", item: { segs: [S(alias.title), S(by ? `  off: ${by} uses this key` : "", TONE.tertiary)], right: [S(alias.keys, by ? TONE.tertiary : TONE.accent, by ? ITALIC : BOLD)] } })
  const terminal = TERMINAL_KEYS.filter(([keys, title]) => !query || fuzzy(query, title + " " + keys))
  if (terminal.length) rows.push({ id: "", item: { segs: [S("Terminal")], header: true } })
  for (const [keys, title] of terminal) rows.push({ id: "", item: { segs: [S(title)], right: [S(keys, TONE.accent, BOLD)] } })
  return rows
})

/** Enter on a row of the Keys scope: change that action's shortcut. */
function editShortcut(ctx: Ctx) {
  const row = keyRows(ctx)[ctx.ui.list.index]
  if (!row?.id) return
  const state = ctx.client.state
  ctx.ui.panels.shortcut = { id: row.id, keys: bindings(row.id, state.shortcuts, state.enterSends).slice(), capture: false, error: "" }
  ctx.client.openModal("shortcutEdit")
  ctx.redraw()
}

const shortcutEdit: Dialog = {
  title: "Change a shortcut",
  columns: 72,
  rows: 7 + FOOTER,
  draw(ctx, rect) {
    const fsm = ctx.ui.panels.shortcut
    const action = catalog.find((item) => item.id === fsm.id)
    if (!action) return
    let y = rect.y
    y = text(ctx, rect, y, action.title, TONE.fg, BOLD)
    y = text(ctx, rect, y, actionNote(action) || "Everywhere in the terminal", TONE.dim)
    y++
    y = labelled(ctx, rect, y, "Keys", fsm.keys.length ? fsm.keys.join("  /  ") : "none (disabled)", fsm.keys.length ? TONE.accent : TONE.dim)
    y = labelled(ctx, rect, y, "Default", action.keys.join(" / ") || "none", TONE.dim)
    y++
    if (fsm.capture) text(ctx, rect, y, "Press the new key now · Esc cancels", TONE.warning, BOLD)
    else if (fsm.error) text(ctx, rect, y, fsm.error, TONE.danger)
    else text(ctx, rect, y, "Shared with the desktop app.", TONE.tertiary, ITALIC)
    if (fsm.capture) footer(ctx, rect, [], `Waiting for a key${ctx.g.ellipsis}`)
    else footer(ctx, rect, [button("Back", "escape", { hint: "Esc" }), button("Add", "char:a", { hint: "a" }), button("Remove", "backspace", { hint: "⌫" }), button("Reset", "char:r", { hint: "r" }), button("Save", "enter", { primary: true, hint: "Enter" })])
  },
  scrim: () => false,
  keys(ctx, key) {
    const fsm = ctx.ui.panels.shortcut
    const state = ctx.client.state
    if (fsm.capture) {
      if (key.name === "escape") {
        fsm.capture = false
        ctx.redraw()
        return true
      }
      const value = sequence(key)
      fsm.capture = false
      if (!value) fsm.error = "That key can't be a shortcut in a terminal."
      else if (RESERVED.includes(value)) fsm.error = `${value} is reserved by the terminal or the app.`
      else if (/Super|Meta/.test(value)) fsm.error = SUPER_REFUSAL
      else if (fsm.keys.includes(value)) fsm.error = `${value} is already assigned here.`
      else if (fsm.keys.length >= 3) fsm.error = "Up to three keys per action."
      else {
        const problem = captureError(fsm.id, value) || conflict(fsm.id, [...fsm.keys, value], state.shortcuts, state.enterSends)
        if (problem) fsm.error = problem
        else {
          fsm.keys.push(value)
          fsm.error = ""
        }
      }
      ctx.redraw()
      return true
    }
    if (key.name === "escape") return act.close(ctx), true
    if (key.name === "char" && plainKey(key) && key.text.toLowerCase() === "a") {
      fsm.capture = true
      fsm.error = ""
      ctx.redraw()
      return true
    }
    if (key.name === "backspace") {
      fsm.keys.pop()
      ctx.redraw()
      return true
    }
    if (key.name === "char" && plainKey(key) && key.text.toLowerCase() === "r") {
      fsm.keys = (catalog.find((item) => item.id === fsm.id)?.keys ?? []).slice()
      ctx.redraw()
      return true
    }
    if (confirmKey(key)) {
      // Nothing changed: nothing is written to the shared settings.
      const current = bindings(fsm.id, state.shortcuts, state.enterSends)
      if (current.length === fsm.keys.length && current.every((value, index) => value === fsm.keys[index])) return act.close(ctx), true
      const next = { ...state.shortcuts, [fsm.id]: fsm.keys.slice() }
      void ctx.client.saveShortcuts(next).then((error) => {
        if (error) fsm.error = error
        else act.close(ctx)
        ctx.redraw()
      })
      return true
    }
    return swallow(key)
  },
}

// Message actions.

const messageActions = memo((ctx, out) => {
  const state = ctx.client.state
  out.push(state.messages, state.selectedMessage, state.selectedIds, state.shortcuts)
}, (ctx): Item[] => {
  const message = ctx.client.message()
  if (!message) return []
  const own = message.from_me && !message.media_type && !message.revoked
  const selected = ctx.client.selectedMessages().length
  const key = (value: string) => [S(value, TONE.tertiary)]
  const items: Item[] = [
    { segs: [S("Reply")], right: key(act.keyOf(ctx, "reply")), run: (c) => act.reply(c) },
    { segs: [S("React")], right: key("+"), run: (c) => openReact(c) },
    { segs: [S(selected ? `Forward ${selected} selected` : "Forward")], right: key("f"), run: (c) => c.client.forward() },
    { segs: [S("Copy text")], right: key("y"), run: (c) => act.copyCurrent(c) },
    { segs: [S(ctx.client.state.selectedIds.includes(message.id) ? "Unselect" : "Select")], right: key("v or x"), run: (c) => c.client.toggleSelection() },
    ...(own ? [{ segs: [S("Edit")], right: key("e"), run: (c: Ctx) => act.edit(c) }] : []),
    { segs: [S(message.starred ? "Unstar" : "Star")], right: key("s"), run: (c) => act.openFeatures(c, message.starred ? "unstar" : "star") },
    ...(message.media_type ? [{ segs: [S("Attachment details")], right: key(act.keyOf(ctx, "openMedia")), run: (c: Ctx) => act.openMedia(c, c.client.state.selectedMessage) }, { segs: [S("Download attachment")], right: [S("review", TONE.info)], run: (c: Ctx) => act.openFeatures(c, "download") }] : []),
    ...(message.poll ? [{ segs: [S("Vote in this poll")], right: [S("review", TONE.warning)], run: (c: Ctx) => act.openFeatures(c, "vote") }] : []),
    ...(message.buttons?.length ? [{ segs: [S("Choose an option")], right: [S("review", TONE.warning)], run: (c: Ctx) => act.openFeatures(c, "select") }] : []),
    { segs: [S("Delete for me", TONE.danger)], right: key("d d"), run: (c) => act.openFeatures(c, "delete-me") },
    ...(message.from_me && !message.revoked ? [{ segs: [S("Delete for everyone", TONE.danger)], right: [S("✕", TONE.danger)], run: (c: Ctx) => act.openFeatures(c, "delete-everyone") }] : []),
  ]
  // Key names are for wide screens; a phone shows the words alone.
  return roomForKeys(ctx) ? items : items.map((item) => (item.right && item.right[0]?.tone === TONE.tertiary ? { ...item, right: [] } : item))
})

const actionsDialog: Dialog = {
  title: "Message",
  columns: 52,
  rows: (ctx) => 3 + listRows(ctx, messageActions(ctx)),
  draw(ctx, rect) {
    const message = ctx.client.message()
    if (!message) return
    put(ctx, rect.x, rect.y, clip(`${message.from_me ? "You" : message.sender}${ctx.g.dot}${clock(message.timestamp, ctx.client.state.timeFormat)}`, rect.columns), ctx.s.style(BG.sheet, TONE.dim), rect)
    put(ctx, rect.x, rect.y + 1, clip(message.text || message.filename || "Attachment", rect.columns), ctx.s.style(BG.sheet, TONE.fg, ITALIC), rect)
    drawList(ctx, { x: rect.x, y: rect.y + 3, columns: rect.columns, rows: rect.rows - 3 }, messageActions(ctx), "")
  },
  keys(ctx, key) {
    const items = messageActions(ctx)
    if (key.name === "escape") return act.close(ctx), true
    if (key.name === "enter" && key.alone) return runItem(ctx, items[ctx.ui.list.index]), true
    return listKeys(ctx, key, items.length) || swallow(key)
  },
  items: (ctx) => messageActions(ctx).map((item, index) => ({ value: String(index), label: item.segs[0]!.text })),
}

// Reactions: the dialog is the review; it names the message and the chat.

export function openReact(ctx: Ctx) {
  ctx.client.action("react")
  ctx.ui.list = { index: 0, offset: 0, modal: "react" }
  ctx.redraw()
}

const react: Dialog = {
  title: "React",
  columns: 50,
  rows: 2 + 2 + FOOTER,
  draw(ctx, rect) {
    const source = ctx.client.state.reactionSource
    if (!source) return
    let y = rect.y
    y = text(ctx, rect, y, `To ${source.message.from_me ? "your message" : source.message.sender} in ${source.chat.name}`, TONE.dim)
    y = text(ctx, rect, y, `“${clip(source.message.text || source.message.filename || "attachment", rect.columns - 4)}”`, TONE.fg, ITALIC)
    y++
    let x = rect.x
    const choices = [...QUICK, ctx.g.close]
    // Each emoji is a capsule: the first tap chooses it, a second on it reacts.
    choices.forEach((emoji, index) => {
      const on = index === ctx.ui.list.index
      const start = x
      x = capsule(ctx, x, y, emoji, { fill: on ? BG.accentFill : BG.chip, tone: on ? TONE.onAccent : TONE.fg, flags: on ? BOLD : 0, on: BG.sheet }, rect)
      hit(ctx.ui.touch, start, y - 1, x - start, 2, "dialog.emoji", index)
      x += 1
    })
    footer(ctx, rect, [button("Cancel", "escape", { hint: "Esc" }), button("React", "enter", { primary: true, hint: "Enter" })])
  },
  keys(ctx, key) {
    const count = QUICK.length + 1
    if (key.name === "escape") {
      ctx.client.set({ modal: null, modalStack: [], reactionSource: undefined })
      return true
    }
    if (key.name === "left" || key.name === "right") {
      ctx.ui.list.index = (ctx.ui.list.index + (key.name === "right" ? 1 : -1) + count) % count
      ctx.redraw()
      return true
    }
    if (key.name === "char" && plainKey(key) && /^[1-7]$/.test(key.text)) {
      ctx.ui.list.index = Number(key.text) - 1
      ctx.redraw()
      return true
    }
    if (confirmKey(key)) {
      const emoji = ctx.ui.list.index < QUICK.length ? QUICK[ctx.ui.list.index]! : ""
      void ctx.client.react(emoji).then(() => ctx.redraw())
      return true
    }
    return swallow(key)
  },
  items: () => [...QUICK, "✕"].map((emoji, index) => ({ value: String(index), label: emoji })),
}

// Forwarding: choose, add a note, review.

const forwardItems = memo((ctx, out) => {
  const state = ctx.client.state
  out.push(ctx.ui.field.value, state.forwardSource, state.forwardTargets, state.chats)
}, (ctx): { chat: Chat; item: Item }[] => {
  const source = ctx.client.state.forwardSource
  if (!source) return []
  const targets = forwardTargets(ctx.client.state.chats, source.chat) as Chat[]
  const chosen = new Set(ctx.client.state.forwardTargets.map((chat) => chatKey(chat)))
  return rank(targets, ctx.ui.field.value.trim(), (chat) => chat.name).slice(0, 80).map(({ item: chat, match }) => ({
    chat,
    item: { segs: [S(chosen.has(chatKey(chat)) ? ctx.g.checked + " " : ctx.g.unchecked + " ", chosen.has(chatKey(chat)) ? TONE.accent : TONE.tertiary), ...highlight(chat.name, match)], right: [S(chat.kind === "group" || chat.jid.endsWith("@g.us") ? "group" : "", TONE.tertiary)] },
  }))
})

const forward: Dialog = {
  title: "Forward",
  columns: 64,
  rows: (ctx) => 1 + Math.max(4, Math.min(14, listRows(ctx, forwardItems(ctx).map((entry) => entry.item)))) + FOOTER,
  draw(ctx, rect) {
    const source = ctx.client.state.forwardSource
    const count = source?.messages?.length ?? 1
    drawField(ctx, rect, `Forward ${count} message${count === 1 ? "" : "s"} to… (same account)`)
    drawList(ctx, { x: rect.x, y: rect.y + 1, columns: rect.columns, rows: rect.rows - 1 - FOOTER }, forwardItems(ctx).map((entry) => entry.item), "No chat on this account matches")
    const chosen = ctx.client.state.forwardTargets.length
    footer(ctx, rect, [button("Cancel", "escape", { hint: "Esc" }), button(chosen ? `Next (${chosen})` : "Next", "enter", { primary: true, hint: "Enter" })])
  },
  keys(ctx, key) {
    const items = forwardItems(ctx)
    if (key.name === "escape") {
      ctx.client.set({ modal: null, modalStack: [], forwardSource: undefined, forwardTargets: [] })
      return true
    }
    const current = items[ctx.ui.list.index]
    if ((key.name === "char" && key.text === " " && plainKey(key)) || (key.ctrl && key.text === "x")) {
      if (current) toggleForward(ctx, current.chat)
      return true
    }
    if (key.name === "enter" && key.alone) {
      if (!ctx.client.state.forwardTargets.length && current) ctx.client.set({ forwardTargets: [current.chat] })
      if (!ctx.client.state.forwardTargets.length) return true
      ctx.ui.field = createEditor(ctx.client.state.forwardNote)
      ctx.client.set({ modal: "forwardNote" })
      ctx.redraw()
      return true
    }
    return listKeys(ctx, key, items.length) || fieldKeys(ctx, key) || swallow(key)
  },
  // A tap chooses the row, or unchooses it; Next goes on to the note.
  tapRow: (ctx, index) => {
    const entry = forwardItems(ctx)[index]
    if (entry) toggleForward(ctx, entry.chat)
  },
  scrim: () => false,
}

/** Chooses a forward target, or unchooses it: Space, or a tap on its row. */
function toggleForward(ctx: Ctx, target: Chat) {
  const targets = ctx.client.state.forwardTargets
  const has = targets.some((chat) => chatKey(chat) === chatKey(target))
  ctx.client.set({ forwardTargets: has ? targets.filter((chat) => chatKey(chat) !== chatKey(target)) : [...targets, target].slice(0, 5) })
}

const forwardNote: Dialog = {
  title: "Add a note",
  columns: 64,
  rows: (ctx) => lineCount(`Optional text sent after the forward to ${ctx.client.state.forwardTargets.map((chat) => chat.name).join(", ")}`, sheetBody(ctx, 64)) + 2 + FOOTER,
  draw(ctx, rect) {
    let y = paragraph(ctx, above(rect), rect.y, `Optional text sent after the forward to ${ctx.client.state.forwardTargets.map((chat) => chat.name).join(", ")}`, TONE.dim)
    y++
    drawField(ctx, { x: rect.x, y, columns: rect.columns, rows: 1 }, "No note", ctx.g.arrow)
    footer(ctx, rect, [button("Back", "escape", { hint: "Esc" }), button("Review", "enter", { primary: true, hint: "Enter" })])
  },
  scrim: () => false,
  keys(ctx, key) {
    if (key.name === "escape") {
      ctx.ui.field = createEditor()
      ctx.client.set({ modal: "forward" })
      return true
    }
    if (key.name === "enter" && key.alone) {
      ctx.client.set({ forwardNote: ctx.ui.field.value, modal: "forwardConfirm" })
      return true
    }
    return fieldKeys(ctx, key) || swallow(key)
  },
}

const forwardConfirm: Dialog = {
  title: "Review forward",
  columns: 66,
  rows: (ctx) => 3 + (ctx.client.state.forwardNote.trim() ? 1 : 0) + 1 + 2 + FOOTER,
  draw(ctx, rect) {
    const state = ctx.client.state
    const source = state.forwardSource
    if (!source) return
    const messages = source.messages ?? [source.message]
    let y = rect.y
    y = labelled(ctx, rect, y, "From", `${source.chat.name} · ${source.chat.account}`)
    y = labelled(ctx, rect, y, "Messages", `${messages.length} · “${clip(messages[0]!.text || messages[0]!.filename || "attachment", 30)}”${messages.length > 1 ? " …" : ""}`)
    y = labelled(ctx, rect, y, "To", state.forwardTargets.map((chat) => chat.name).join(", "))
    if (state.forwardNote.trim()) y = labelled(ctx, rect, y, "Note", state.forwardNote)
    const jobs = state.forwardTargets.length * (messages.length + (state.forwardNote.trim() ? 1 : 0))
    y++
    paragraph(ctx, above(rect), y, `${jobs} operation${jobs === 1 ? "" : "s"}, in order. Stops at the first failure; nothing is retried.`, TONE.warning, 0, 2)
    if (state.busy) footer(ctx, rect, [], `Forwarding${ctx.g.ellipsis}`)
    else footer(ctx, rect, [button("Back", "escape", { hint: "Esc" }), button("Forward", "enter", { primary: true, hint: "Enter" })])
  },
  scrim: () => false,
  keys(ctx, key) {
    if (key.name === "escape") {
      ctx.ui.field = createEditor(ctx.client.state.forwardNote)
      ctx.client.set({ modal: "forwardNote" })
      return true
    }
    const state = ctx.client.state
    if (confirmKey(key) || (key.alone && matches("forwardSend", key, state.shortcuts, state.enterSends))) {
      if (!reviewSettled(ctx)) return true
      void ctx.client.sendForward().then(() => ctx.redraw())
      return true
    }
    return swallow(key)
  },
}

// Mentions: a popover over the composer.

const memberItems = memo((ctx, out) => {
  out.push(ctx.ui.field.value, ctx.client.state.members)
}, (ctx) => rank(ctx.client.state.members, ctx.ui.field.value.trim(), (member) => member.name).map(({ item, match }) => ({ member: item, item: { segs: highlight(item.name, match) } as Item })))

const mentions: Dialog = {
  title: "Mention",
  columns: 50,
  rows: (ctx) => 1 + Math.max(1, Math.min(10, listRows(ctx, memberItems(ctx).map((entry) => entry.item)))),
  sheetFor: (ctx) => (ctx.layout.composer ? { placement: "anchor", anchor: ctx.layout.composer, width: Math.min(50, ctx.layout.composer.columns) } : {}),
  draw(ctx, rect) {
    drawField(ctx, rect, "Member name", "@")
    drawList(ctx, { x: rect.x, y: rect.y + 1, columns: rect.columns, rows: rect.rows - 1 }, memberItems(ctx).map((entry) => entry.item), ctx.client.state.members.length ? "No member matches" : "Loading members…")
  },
  keys(ctx, key) {
    const items = memberItems(ctx)
    if (key.name === "escape") return act.close(ctx), act.focusTo(ctx, "compose"), true
    if (key.name === "enter" && key.alone) {
      const entry = items[ctx.ui.list.index]
      if (entry) {
        ctx.client.addMention(entry.member.jid)
        syncComposer(ctx)
      }
      return true
    }
    return listKeys(ctx, key, items.length) || fieldKeys(ctx, key) || swallow(key)
  },
  items: (ctx) => memberItems(ctx).map((entry) => ({ value: entry.member.jid, label: entry.member.name })),
}

/** Puts the draft the Client changed into the composer's editor. */
export function syncComposer(ctx: Ctx) {
  const chat = ctx.client.state.selected
  if (!chat) return
  const editor = ctx.ui.composers.get(chatKey(chat))
  if (editor && editor.value !== ctx.client.state.draft.text) {
    editor.value = ctx.client.state.draft.text
    editor.cursor = editor.value.length
    editor.anchor = -1
  }
  ctx.redraw()
}

// Attach a file by path.

const attach: Dialog = {
  title: "Attach a file",
  columns: 70,
  rows: (ctx) => (ctx.client.demo ? 2 : 1) + 2 + FOOTER,
  draw(ctx, rect) {
    let y = text(ctx, rect, rect.y, "The full path of a local file. It is sent only after review.", TONE.dim)
    if (ctx.client.demo) y = text(ctx, rect, y, "Synthetic demo: paths are staged in memory, never read.", TONE.tertiary, ITALIC)
    y++
    drawField(ctx, { x: rect.x, y, columns: rect.columns, rows: 1 }, "/home/you/Documents/file.pdf", ctx.g.attach)
    footer(ctx, rect, [button("Cancel", "escape", { hint: "Esc" }), button("Attach", "enter", { primary: true, hint: "Enter" })])
  },
  keys(ctx, key) {
    if (key.name === "escape") return act.close(ctx), true
    if (key.name === "enter" && key.alone) {
      const path = ctx.ui.field.value.trim().replace(/^file:\/\//, "")
      if (!path.startsWith("/")) {
        ctx.client.notice("Use an absolute path, starting with /.", true)
        return true
      }
      ctx.client.attach(path)
      ctx.redraw()
      return true
    }
    return fieldKeys(ctx, key) || swallow(key)
  },
}

// Recording.

const record: Dialog = {
  title: "Voice note",
  columns: 50,
  rows: 4 + FOOTER,
  draw(ctx, rect) {
    const state = ctx.client.state
    const elapsed = state.recordingStarted ? ctx.now - state.recordingStarted : 0
    // The dot blinks and the clock ticks at their own pace: a redraw a half second, never a frame each.
    const step = pace(ctx, 500)
    const dot = step % 2 ? ctx.g.record : " "
    text(ctx, rect, rect.y, `${dot} Recording  ${duration(elapsed)}`, TONE.danger, BOLD)
    text(ctx, rect, rect.y + 1, "Stops on its own after five minutes.", TONE.tertiary)
    if (ctx.ui.discardRecording) {
      text(ctx, rect, rect.y + 3, "Discard this recording?", TONE.warning, BOLD)
      footer(ctx, rect, [button("Keep recording", "char:n", { hint: "n" }), button("Discard", "char:y", { danger: true, hint: "y" })])
      return
    }
    footer(ctx, rect, [button("Discard", "escape", { hint: "Esc" }), button("Stop & review", "enter", { primary: true, hint: "Enter" })])
  },
  scrim: () => false,
  keys(ctx, key) {
    const state = ctx.client.state
    const stop = () => {
      ctx.ui.discardRecording = false
      void ctx.client.stopRecording(false).then(() => ctx.redraw())
      return true
    }
    if (ctx.ui.discardRecording) {
      if (key.name === "char" && plainKey(key) && key.text.toLowerCase() === "y") {
        ctx.ui.discardRecording = false
        void ctx.client.stopRecording(true).then(() => ctx.redraw())
        return true
      }
      if (key.name === "escape" || (key.name === "char" && plainKey(key) && key.text.toLowerCase() === "n")) {
        ctx.ui.discardRecording = false
        ctx.redraw()
        return true
      }
      return swallow(key)
    }
    if (confirmKey(key) || matches("record", key, state.shortcuts, state.enterSends)) return stop()
    // Esc never throws a recording away by itself: it asks first.
    if (key.name === "escape") {
      ctx.ui.discardRecording = true
      ctx.redraw()
      return true
    }
    return swallow(key)
  },
}

// Attachment details.

const media: Dialog = {
  title: "Attachment",
  columns: 64,
  rows: (ctx) => {
    const message = ctx.client.message()
    if (!message?.media_type) return 1 + FOOTER
    return 2 + (message.filename ? 1 : 0) + (message.mime_type ? 1 : 0) + (message.file_size ? 1 : 0) + (message.duration ? 1 : 0) + 2 + FOOTER
  },
  draw(ctx, rect) {
    const message = ctx.client.message()
    let y = rect.y
    if (!message?.media_type) {
      text(ctx, rect, y, "This message has no attachment.", TONE.dim)
      footer(ctx, rect, [button("Close", "escape", { primary: true, hint: "Esc" })])
      return
    }
    y = labelled(ctx, rect, y, "Kind", message.media_type)
    if (message.filename) y = labelled(ctx, rect, y, "Name", message.filename)
    if (message.mime_type) y = labelled(ctx, rect, y, "Type", message.mime_type, TONE.dim)
    if (message.file_size) y = labelled(ctx, rect, y, "Size", bytes(message.file_size))
    if (message.duration) y = labelled(ctx, rect, y, "Length", duration(message.duration))
    y = labelled(ctx, rect, y, "Local", message.media_unavailable ? "not downloaded" : message.local_path ? message.local_path : "unknown", message.media_unavailable ? TONE.warning : TONE.dim)
    y++
    text(ctx, rect, y, "Pictures, video and playback open in the native app.", TONE.tertiary, ITALIC)
    const specs: ButtonSpec[] = [button("Close", "escape", { hint: "Esc" }), { label: ctx.g.prev, act: "dialog.key", text: "viewer:previous" }, { label: ctx.g.next, act: "dialog.key", text: "viewer:next" }]
    if (message.media_unavailable) specs.push(button("Download", "char:d", { hint: "d" }))
    specs.push(button("Open in app", "char:o", { primary: true, hint: "o" }))
    footer(ctx, rect, specs)
  },
  keys(ctx, key) {
    const state = ctx.client.state
    const is = (id: string) => matches(id, key, state.shortcuts, state.enterSends)
    if (key.name === "escape" || key.name === "enter" || is("viewerClose")) return act.close(ctx), true
    if (is("viewerNext") || is("viewerPrevious")) return stepMedia(ctx, is("viewerNext") ? 1 : -1), true
    if (["zoomIn", "zoomOut", "zoomReset", "play"].some(is)) {
      act.close(ctx)
      ctx.client.native("Image zoom and media playback use the native media viewer; the terminal keeps a text view.")
      return true
    }
    if (key.name === "char" && plainKey(key) && key.text.toLowerCase() === "d") {
      act.close(ctx)
      act.openFeatures(ctx, "download")
      return true
    }
    if (key.name === "char" && plainKey(key) && key.text.toLowerCase() === "o") {
      act.close(ctx)
      ctx.client.native("Pictures, video and playback open in the native app.")
      return true
    }
    return swallow(key)
  },
}

/** The next or previous message with an attachment, in the attachment dialog. */
export function stepMedia(ctx: Ctx, step: number) {
  const state = ctx.client.state
  for (let at = state.selectedMessage + step; at >= 0 && at < state.messages.length; at += step) {
    if (state.messages[at]!.media_type) {
      ctx.client.set({ selectedMessage: at })
      break
    }
  }
  ctx.redraw()
}

const native: Dialog = {
  title: "Native OmaWhatsApp",
  columns: 60,
  rows: (ctx) => lineCount(ctx.client.state.nativeReason || "This opens in the native app.", sheetBody(ctx, 60)) + 1 + FOOTER,
  draw(ctx, rect) {
    let y = paragraph(ctx, above(rect), rect.y, ctx.client.state.nativeReason || "This opens in the native app.")
    y = text(ctx, rect, y, ctx.client.demo ? "Disabled in the synthetic demo." : "Your terminal draft stays here.", TONE.tertiary, ITALIC)
    if (ctx.client.demo) footer(ctx, rect, [button("Close", "escape", { primary: true, hint: "Esc" })])
    else footer(ctx, rect, [button("Stay", "escape", { hint: "Esc" }), button("Open OmaWhatsApp", "enter", { primary: true, hint: "Enter" })])
  },
  keys(ctx, key) {
    if (key.name === "escape") return act.close(ctx), true
    if (confirmKey(key)) {
      if (ctx.client.demo) {
        act.close(ctx)
        ctx.client.notice("The synthetic demo never opens other apps.")
      } else void ctx.client.openNative().then(() => ctx.redraw())
      return true
    }
    return swallow(key)
  },
}

/** A notice's lines at a width, kept until the notice or the width changes. */
const noticeLines = memo((ctx, out) => {
  out.push(ctx.client.state.notice, sheetBody(ctx, 64))
}, (ctx): string[] => {
  const width = Math.max(1, sheetBody(ctx, 64) - 1)
  return wrapRuns(formatLines(ctx.client.state.notice), width).map((line) => line.map((run) => run.text).join(""))
})

const notice: Dialog = {
  title: "Notice",
  titleFor: (ctx) => (ctx.client.state.error ? "Something went wrong" : "Notice"),
  columns: 64,
  rows: (ctx) => Math.min(16, noticeLines(ctx).length) + FOOTER,
  draw(ctx, rect) {
    const error = ctx.client.state.error
    drawScroll(ctx, "notice", { x: rect.x, y: rect.y, columns: rect.columns, rows: Math.max(1, rect.rows - FOOTER) }, noticeLines(ctx), error ? TONE.danger : TONE.fg)
    footer(ctx, rect, [button("Close", "escape", { primary: true, hint: "Esc" })])
  },
  keys(ctx, key) {
    if (key.name === "escape" || key.name === "enter") {
      ctx.ui.toast.hidden = ctx.client.state.noticeAt
      return act.close(ctx), true
    }
    if (key.name === "down" || key.name === "up" || key.name === "pagedown" || key.name === "pageup") {
      const step = key.name === "down" ? 1 : key.name === "up" ? -1 : key.name === "pagedown" ? ctx.ui.modalRows : -ctx.ui.modalRows
      ctx.ui.list.index = Math.max(0, ctx.ui.list.index + step)
      ctx.redraw()
      return true
    }
    return swallow(key)
  },
}

// The app lock: a glass sheet over nothing. The PIN is typed (or tapped on the keypad) into the
// view's memory only, shown as dots, sent to the helper's `check` on stdin and forgotten at once.

const PIN_MAX = 64
const KEYPAD = [["1", "2", "3", "4", "5"], ["6", "7", "8", "9", "0"]]

/** Seconds until a wrong-PIN wait ends: 0 when there is none. */
function lockWait(ctx: Ctx) {
  return Math.max(0, Math.ceil((ctx.client.state.lockRetryAt - ctx.client.now()) / 1000))
}

function submitPin(ctx: Ctx) {
  const pin = ctx.ui.lockPin
  ctx.ui.lockPin = ""
  if (!pin || lockWait(ctx) > 0) return
  void ctx.client.unlock(pin).then(() => ctx.redraw())
}

export const lockDialog: Dialog = {
  title: "OmaWhatsApp is locked",
  columns: 46,
  // The field, a gap, the note, a gap, then the keypad where it fits, then the buttons.
  rows: (ctx) => 1 + 1 + 1 + 1 + (ctx.layout.screen.rows >= 18 ? KEYPAD.length * 2 : 0) + FOOTER,
  sheet: { scrim: "veil", close: false },
  draw(ctx, rect) {
    const { client, ui } = ctx
    const state = client.state
    let y = rect.y
    const dots = "●".repeat(Array.from(ui.lockPin).length)
    field(ctx, { x: rect.x, y, columns: rect.columns, rows: 1 }, dots, dots.length, "PIN or passcode", "", !state.unlocking, "none")
    y += 2
    const wait = lockWait(ctx)
    if (wait > 0) {
      text(ctx, rect, y, `Too many wrong PINs. Try again in ${wait} s.`, TONE.warning, BOLD)
      // The countdown ticks once a second while it shows.
      if (!ui.lockTick) {
        ui.lockTick = true
        ui.timers.setTimeout(() => {
          ui.lockTick = false
          ctx.redraw()
        }, 1000)
      }
    } else if (state.unlocking) text(ctx, rect, y, `Checking${ctx.g.ellipsis}`, TONE.dim, ITALIC)
    else if (state.lockNote) text(ctx, rect, y, state.lockNote, TONE.danger, BOLD)
    else text(ctx, rect, y, "The PIN from Settings → Reading → App lock.", TONE.tertiary, ITALIC)
    y += 2
    if (ctx.layout.screen.rows >= 18) {
      for (const row of KEYPAD) {
        buttons(ctx, { x: rect.x, y, columns: rect.columns, rows: 1 }, row.map((digit) => ({ label: ` ${digit} `, act: "dialog.key" as const, text: `char:${digit}` })), "spread")
        y += 2
      }
    }
    footer(ctx, rect, [button("Quit", "lock:quit", { hint: "Ctrl+Q" }), button("Erase", "backspace", { hint: "⌫" }), button("Unlock", "enter", { primary: true, hint: "Enter" })])
  },
  scrim: () => true,
  keys(ctx, key) {
    const { ui } = ctx
    // Ctrl+Z still suspends; everything else stops here.
    if (key.ctrl && key.name === "char" && key.text === "z") return false
    if ((key.ctrl && key.name === "char" && (key.text === "q" || key.text === "c")) || key.base === "lock:quit") {
      ui.lockPin = ""
      ctx.quit()
      return true
    }
    if (key.name === "enter") return submitPin(ctx), true
    if (key.name === "escape" || (key.ctrl && key.name === "char" && (key.text === "u" || key.text === "w"))) {
      ui.lockPin = ""
      return true
    }
    if (key.name === "backspace") {
      ui.lockPin = Array.from(ui.lockPin).slice(0, -1).join("")
      return true
    }
    const typed = key.name === "char" && !key.ctrl && !key.alt ? key.text : key.name === "paste" ? key.text.replace(/[\p{C}\n\r\t]/gu, "") : ""
    if (typed) ui.lockPin = Array.from(ui.lockPin + typed).slice(0, PIN_MAX).join("")
    return true
  },
}

/**
 * Every dialog by its modal kind. Modules outside this file add theirs with `registerDialog`
 * when register.ts imports them.
 */
export const DIALOGS: Record<string, Dialog> = dialogTable
Object.assign(DIALOGS, {
  confirm: review, quit, commands: palette, help: palette, finder, globalSearch, features: featuresDialog, shortcutEdit,
  actions: actionsDialog, react, forward, forwardNote, forwardConfirm, mentions, attach, record, media, native, notice,
  lock: lockDialog,
})

/** Adds a dialog for a modal kind, or replaces the one it had. */
export function registerDialog(kind: string, dialog: Dialog) {
  dialogTable[kind] = dialog
}

/** What the agent sees of the open dialog. */
export function describeDialog(ctx: Ctx, kind: string): AgentDescription {
  const dialog = DIALOGS[kind]
  return { state: { kind, field: ctx.ui.field.value }, items: dialog?.items?.(ctx) ?? [], actions: {} }
}

export function dialogRows(ctx: Ctx, dialog: Dialog) {
  return typeof dialog.rows === "number" ? dialog.rows : dialog.rows(ctx)
}

/** A dialog in its sheet: the sheet sized to the content, the content drawn into it, then frosted. */
export function drawDialog(ctx: Ctx, dialog: Dialog) {
  // The lock is no modal (nothing may close it), but its sheet opens like one: "" means no sheet.
  const kind = ctx.client.state.locked ? "lock" : ctx.client.state.modal ?? ""
  const options = dialog.sheetFor ? { ...dialog.sheet, ...dialog.sheetFor(ctx) } : dialog.sheet
  const sheet = drawSheet(ctx, kind, dialogRows(ctx, dialog), { title: dialog.titleFor ? dialog.titleFor(ctx) : dialog.title, width: dialog.columns, ...options })
  if (sheet.body.rows > 0) dialog.draw(ctx, sheet.body)
  frostSheet(ctx)
  return sheet
}

/** The palette opened on a scope: Commands on All, Keys (F1) on Keys. */
export function openPalette(ctx: Ctx, kind: string) {
  ctx.ui.palette.view = kind === "help" ? "keys" : "all"
}

export function requestQuit(ctx: Ctx) {
  if (ctx.client.hasDrafts() || ctx.client.state.busy) act.open(ctx, "quit")
  else ctx.quit()
}

export function pasteClipboard(ctx: Ctx) {
  if (ctx.client.demo) {
    ctx.client.notice("The synthetic demo never reads the system clipboard. Terminal paste works.")
    return
  }
  void ctx.client.paste().then(() => syncComposer(ctx))
}

export function openFind(ctx: Ctx) {
  if (!ctx.client.state.selected) return
  ctx.ui.find = { open: true, value: "", hits: [], at: 0, submitted: false, timer: null }
  ctx.ui.findEditor = createEditor()
  act.focusTo(ctx, "find")
}

const ESCAPE: Key = { name: "escape", text: "", base: "escape", event: "press", ctrl: false, alt: false, shift: false, alone: true }

/** What a tap on the scrim, or a pull down on a sheet's grabber, does: Esc, where Esc safely would. */
function dismiss(ctx: Ctx) {
  const modal = ctx.client.state.modal
  const dialog = modal ? DIALOGS[modal] : undefined
  if (dialog && (dialog.scrim?.(ctx) ?? true)) dialog.keys(ctx, ESCAPE)
  ctx.redraw()
}

onSheetClose(dismiss)

// The sheets' own controls: the palette's scopes and the finder's Chats and People.
onAct("sheet.", (ctx: Ctx, item: Hit) => {
  if (item.act === "sheet.scope") {
    const scope = SCOPES[item.arg]
    if (scope && scope.id !== ctx.ui.palette.view) setScope(ctx, scope.id)
    return
  }
  if (item.act === "sheet.people") {
    if ((item.arg === 1) !== ctx.ui.finder.peopleFirst) togglePeople(ctx)
  }
})

export { centred }
