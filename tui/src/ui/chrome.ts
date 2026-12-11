import { clusterAt, clusterEnd, clusterWidth, drawMeter, widthOf, type Rect } from "tui"
import { BOLD, ITALIC } from "../core/format.ts"
import { chatKey, type Chat } from "../core/model.ts"
import { clip } from "../core/text.ts"
import { terminalBindings } from "../core/shortcuts.ts"
import { centred, fill, put, putRight, type Ctx } from "./ctx.ts"
import { cursorPosition, layoutRows, LIMIT, selection } from "./editor.ts"
import { capsule, capsuleWidth, glassBand } from "./glass.ts"
import { MOTION, onePane, pace, spaceOf } from "./look.ts"
import { avatarTile, iconButton, isGroupChat, roundedBlock } from "./shapes.ts"
import { composerFor } from "./state.ts"
import { senderTone } from "./timeline.ts"
import { BG, TONE } from "./tokens.ts"
import { hit, NOHOVER, NOPRESS } from "./touch.ts"

// Everything around the timeline, as the native app draws it: the header's
// glass band with the chat's avatar, name and presence and its three
// buttons; the composer's band with attach, emoji, the message field and the
// microphone that becomes send; the reply or edit strip above it; the hint
// under it; and the screens with no chat open, from home to too small.

const isGroup = isGroupChat

/** The header's second line: someone typing, else the account the chat belongs to, else nothing. */
function subtitle(ctx: Ctx, chat: Chat) {
  const state = ctx.client.state
  if (chat.typing) {
    return { text: isGroup(chat) ? `${clip(chat.typing.split(" ")[0], 16)} is typing${ctx.g.ellipsis}` : `typing${ctx.g.ellipsis}`, tone: TONE.accent, flags: ITALIC }
  }
  if (chat.new_contact) {
    return { text: `New conversation${ctx.g.dot}${chat.phone || chat.jid}`, tone: TONE.info, flags: 0 }
  }
  if (state.searchMessages || state.messageKind) {
    return { text: state.searchMessages ? `Search “${clip(state.searchMessages, 20)}”` : `${state.messageKind} only`, tone: TONE.dim, flags: ITALIC }
  }
  if (state.accounts.length > 1 || chat.account_label) {
    const index = Math.max(0, state.accounts.findIndex((account) => account.account === chat.account))
    return { text: chat.account_label || chat.account, tone: ctx.s.accountTone(index), flags: 0 }
  }
  return { text: "", tone: TONE.dim, flags: 0 }
}

/** The search capsule's width in the header, by tier: none on one pane, where ⌕ stands alone. */
function searchWidth(ctx: Ctx, columns: number) {
  if (onePane(ctx.layout.tier)) {
    return 0
  }
  if (ctx.layout.tier === "compact" || columns < 72) {
    return 15
  }
  return 22
}

function drawHeader(ctx: Ctx, rect: Rect, chat: Chat) {
  const { s, g, layout, client, ui } = ctx
  const touch = ui.touch
  const rows = layout.headerRows
  glassBand(ctx, rect, layout.edge ? "bottom" : "none")
  const space = spaceOf(layout.screen.columns, layout.screen.rows, ui.prefs.density)
  const band = { x: rect.x, y: rect.y, columns: rect.columns, rows }
  let x = rect.x + space.inset
  if (layout.onePane) {
    // Back to the chat list: the ‹ and the air around it, the whole header's height.
    put(ctx, rect.x + 1, rect.y, g.back, s.style(BG.glass, TONE.fg, BOLD), band)
    hit(touch, rect.x, rect.y, 3, rows, "header.back")
    x = rect.x + 3
  }
  const titleX = x
  avatarTile(ctx, x, rect.y, rows, chat, BG.glass, band)
  x += 5
  // The right side, from the edge in: the menu, media, then search.
  let right = rect.x + rect.columns - Math.max(1, space.inset - 1)
  right = iconButton(ctx, right, rect.y, rows, g.kebab, TONE.fg, BG.glass, "ui.chatMenu", band) - 1
  right = iconButton(ctx, right, rect.y, rows, g.media, TONE.dim, BG.glass, "ui.media", band) - 1
  const searchColumns = searchWidth(ctx, rect.columns)
  if (searchColumns && right - searchColumns - 1 > x + 12) {
    const start = right - searchColumns
    const label = searchColumns >= 20 ? "Search messages" : "Search"
    const field = { x: start, y: rect.y, columns: searchColumns, rows: 1 }
    fill(ctx, { x: start + 1, y: rect.y, columns: searchColumns - 2, rows: 1 }, s.style(BG.chip, TONE.dim))
    if (s.gutters === "caps" && !ui.prefs.ascii) {
      put(ctx, start, rect.y, g.capLeft, s.cap(BG.chip, BG.glass), field)
      put(ctx, start + searchColumns - 1, rect.y, g.capRight, s.cap(BG.chip, BG.glass), field)
    } else if (ui.prefs.ascii) {
      put(ctx, start, rect.y, "[", s.style(BG.glass, TONE.dim), field)
      put(ctx, start + searchColumns - 1, rect.y, "]", s.style(BG.glass, TONE.dim), field)
    }
    const after = put(ctx, start + 1, rect.y, g.search, s.style(BG.chip, TONE.dim), field)
    put(ctx, after + 1, rect.y, clip(label, searchColumns - 5), s.style(BG.chip, TONE.tertiary), field)
    hit(touch, start, rect.y, searchColumns, rows, "ui.find")
    right = start - 1
  } else {
    right = iconButton(ctx, right, rect.y, rows, g.search, TONE.dim, BG.glass, "ui.find", band) - 1
  }
  if (client.isUncertain(chat) && right - x > 24) {
    const label = "Check last send"
    const start = right - capsuleWidth(label)
    capsule(ctx, start, rect.y, label, { fill: BG.chip, tone: TONE.warning, flags: BOLD, on: BG.glass }, band)
    hit(touch, start, rect.y, capsuleWidth(label), rows, "ui.checkSend")
    right = start - 1
  }
  // The title opens the chat's details: its avatar, name and subtitle.
  hit(touch, titleX, rect.y, Math.max(1, right - titleX), rows, "header.title")
  const nameRoom = { x, y: rect.y, columns: Math.max(1, right - x - 1), rows: 1 }
  const end = put(ctx, x, rect.y, clip(chat.name || chat.jid, nameRoom.columns), s.style(BG.glass, TONE.fg, BOLD), nameRoom)
  const sub = subtitle(ctx, chat)
  if (sub.text) {
    if (rows >= 2) {
      put(ctx, x, rect.y + 1, clip(sub.text, nameRoom.columns), s.style(BG.glass, sub.tone, sub.flags), { x, y: rect.y + 1, columns: nameRoom.columns, rows: 1 })
    } else if (right - end > 6) {
      put(ctx, end + 2, rect.y, clip(sub.text, right - end - 3), s.style(BG.glass, sub.tone, sub.flags), nameRoom)
    }
  }
}

/** The strip above the composer: a reply, an edit, staged files or a voice note. */
function stripText(ctx: Ctx) {
  const draft = ctx.client.state.draft
  const g = ctx.g
  if (draft.edit) {
    return { title: "Editing message", text: clip(draft.edit.text, 200), tone: TONE.warning }
  }
  if (draft.voice) {
    return { title: "Voice note recorded", text: `Enter reviews${g.dot}/cancel discards`, tone: TONE.accent }
  }
  if (draft.paths.length) {
    return { title: `${draft.paths.length} attachment${draft.paths.length === 1 ? "" : "s"}`, text: draft.paths.map((path) => path.split("/").pop()).join(", "), tone: TONE.info }
  }
  if (draft.reply) {
    const reply = draft.reply
    const who = reply.from_me ? "You" : reply.sender || "Message"
    // Coloured as the sender is everywhere else: by identity.
    const tone = senderTone(reply.sender_jid || (reply.from_me ? "You" : who), ctx.s.tokens.senders.length)
    return { title: `Replying to ${who}`, text: clip(reply.text || reply.filename || "attachment", 200), tone }
  }
  return null
}

function drawStrip(ctx: Ctx, rect: Rect) {
  const { s, g, ui } = ctx
  const strip = stripText(ctx)
  fill(ctx, rect, s.style(BG.glass, TONE.fg))
  if (!strip) {
    return
  }
  const inset = composerInset(rect.columns)
  const x = rect.x + inset + 1
  // Closing it: × as a button, the strip's whole height.
  const closeX = rect.x + rect.columns - inset - 3
  put(ctx, closeX + 1, rect.y, g.close, s.style(BG.glass, TONE.dim, BOLD), rect)
  hit(ui.touch, closeX, rect.y, 3, rect.rows, "strip.cancel")
  const room = { x, y: rect.y, columns: Math.max(1, closeX - x - 1), rows: rect.rows }
  for (let row = 0; row < rect.rows; row++) {
    put(ctx, x, rect.y + row, g.quote, s.style(BG.glass, strip.tone), rect)
  }
  const textX = x + 2
  const textRoom = { x: textX, y: rect.y, columns: Math.max(1, room.x + room.columns - textX), rows: rect.rows }
  if (rect.rows >= 2) {
    put(ctx, textX, rect.y, clip(strip.title, textRoom.columns), s.style(BG.glass, strip.tone, BOLD), textRoom)
    put(ctx, textX, rect.y + 1, clip(strip.text, textRoom.columns), s.style(BG.glass, TONE.dim), textRoom)
  } else {
    const end = put(ctx, textX, rect.y, clip(strip.title, textRoom.columns), s.style(BG.glass, strip.tone, BOLD), textRoom)
    if (end + 2 < textRoom.x + textRoom.columns) {
      put(ctx, end + 2, rect.y, clip(strip.text, textRoom.x + textRoom.columns - end - 2), s.style(BG.glass, TONE.dim), textRoom)
    }
  }
}

function composerPlaceholder(ctx: Ctx, chat: Chat) {
  const state = ctx.client.state
  if (state.uncertain) {
    return { text: "Sending paused: check the chat, then /reviewed", tone: TONE.warning }
  }
  if (!state.keysReady) {
    return { text: `Loading keyboard settings${ctx.g.ellipsis}`, tone: TONE.tertiary }
  }
  if (state.draft.voice) {
    return { text: "Voice note ready · Enter reviews before sending", tone: TONE.tertiary }
  }
  if (chat.new_contact) {
    return { text: `First message to ${chat.name}`, tone: TONE.tertiary }
  }
  return { text: `Message ${chat.name}`, tone: TONE.tertiary }
}

/** Columns between the composer's edge and its buttons: one, two on wider screens. */
function composerInset(width: number) {
  return width >= 60 ? 2 : 1
}

/** Where the composer's parts go in a composer `width` wide: buttons, the field and send. */
function composerParts(width: number) {
  const inset = composerInset(width)
  const attach = inset
  const emoji = attach + 3
  const field = emoji + 4
  const send = width - inset - 5
  return { attach, emoji, field, fieldColumns: Math.max(4, send - 1 - field), send }
}

/** Columns the composer's text wraps at in a composer `width` wide: the field, less its caps and padding. */
function composerColumns(width: number) {
  return Math.max(1, composerParts(width).fieldColumns - 4)
}

/** Rows the composer's text needs at a width. */
function composerLines(ctx: Ctx, chat: Chat | undefined, columns: number) {
  if (!chat) {
    return 1
  }
  const editor = composerFor(ctx.ui, chatKey(chat), ctx.client.state.draft.text)
  if (!editor.value) {
    return 1
  }
  return layoutRows(editor.value, composerColumns(columns)).length
}

function drawComposer(ctx: Ctx, rect: Rect, chat: Chat, focused: boolean) {
  const { s, g, client, ui } = ctx
  fill(ctx, rect, s.style(BG.glass, TONE.fg))
  const editor = composerFor(ui, chatKey(chat), client.state.draft.text)
  const parts = composerParts(rect.columns)
  const last = rect.y + rect.rows - 1
  // Attach and emoji, on the last row with the send button, as in the native app.
  iconButton(ctx, rect.x + parts.attach + 3, last, 1, g.attach, TONE.dim, BG.glass, "ui.attach", rect)
  iconButton(ctx, rect.x + parts.emoji + 3, last, 1, g.emoji, TONE.dim, BG.glass, "ui.emoji", rect)
  // Send when there is something to send, the microphone when there isn't.
  const state = client.state
  const ready = !!(editor.value.trim() || state.draft.paths.length || state.draft.voice) && !state.busy && !state.uncertain
  const sendX = rect.x + parts.send
  if (state.busy) {
    const step = pace(ctx, MOTION.spinner)
    capsule(ctx, sendX, last, ` ${g.spinner[step % g.spinner.length]} `, { fill: BG.chip, tone: TONE.dim, on: BG.glass }, rect)
  } else if (ready || state.uncertain) {
    capsule(ctx, sendX, last, ` ${g.send} `, ready ? { fill: BG.accentFill, tone: TONE.onAccent, flags: BOLD, on: BG.glass } : { fill: BG.chip, tone: TONE.tertiary, on: BG.glass }, rect)
  } else {
    capsule(ctx, sendX, last, ` ${g.mic} `, { fill: BG.accentFill, tone: TONE.onAccent, flags: BOLD, on: BG.glass }, rect)
  }
  hit(ui.touch, sendX - 1, rect.y, Math.max(3, rect.x + rect.columns - sendX + 1), rect.rows, ready || state.busy || state.uncertain ? "composer.send" : "ui.record")
  // The field: a capsule, its rows rounded as a bubble's when it grows.
  const fieldX = rect.x + parts.field
  const fieldRect = { x: fieldX, y: rect.y, columns: parts.fieldColumns, rows: rect.rows }
  roundedBlock(ctx, fieldRect, BG.chip, BG.glass, rect)
  const columns = composerColumns(rect.columns)
  const textX = fieldX + 2
  const textRect = { x: textX, y: rect.y, columns, rows: rect.rows }
  if (!editor.value) {
    hit(ui.touch, fieldX, rect.y, parts.fieldColumns, rect.rows, "composer", 0, "", NOHOVER | NOPRESS, columns)
    const placeholder = composerPlaceholder(ctx, chat)
    put(ctx, textX, rect.y, clip(placeholder.text, columns), s.style(BG.chip, placeholder.tone, placeholder.tone === TONE.warning ? BOLD : 0), textRect)
    if (focused) {
      ctx.frame.cursor = { x: textX, y: rect.y }
    }
    return
  }
  const { row, column, rows } = cursorPosition(editor.value, editor.cursor, columns)
  const visible = rect.rows
  const first = Math.max(0, Math.min(row - visible + 1, rows.length - visible))
  const top = row < first ? row : first
  // A tap puts the cursor at the cell: the hit knows the first row shown and the wrap width.
  hit(ui.touch, fieldX, rect.y, parts.fieldColumns, rect.rows, "composer", top, "", NOHOVER | NOPRESS, columns)
  const range = selection(editor)
  const plain = s.style(BG.chip, TONE.fg)
  const chosen = s.style(BG.accentFill, TONE.onAccent, BOLD)
  for (let index = 0; index < visible; index++) {
    const line = rows[top + index]
    if (!line) {
      break
    }
    const y = rect.y + index
    let at = line.start
    let cx = textX
    while (at < line.end) {
      const packed = clusterAt(editor.value, at)
      const end = clusterEnd(packed)
      const inSelection = range && at >= range.start && at < range.end
      put(ctx, cx, y, editor.value.slice(at, end), inSelection ? chosen : plain, textRect)
      cx += clusterWidth(packed)
      at = end
    }
  }
  if (top > 0) {
    put(ctx, fieldX + parts.fieldColumns - 2, rect.y, g.up, s.style(BG.chip, TONE.tertiary), rect)
  }
  if (top + visible < rows.length) {
    put(ctx, fieldX + parts.fieldColumns - 2, rect.y + visible - 1, g.down, s.style(BG.chip, TONE.tertiary), rect)
  }
  if (focused) {
    ctx.frame.cursor = { x: textX + column, y: rect.y + (row - top) }
  }
}

/** One button of the composer's hint: its words, and what a tap on them does. */
interface HintPart {
  text: string
  /** The hint's action, for `pointer.ts`; "" for words that aren't a button. */
  does: string
}

// The hint's parts by width and settings, kept: they change only with those.
const hintMemo = { key: "", text: "", parts: [] as HintPart[], tone: TONE.tertiary as number }

/** The composer's hint, the longest that fits: review, how to add a line, how to go back. */
function hintText(ctx: Ctx, focused: boolean, room: number): { text: string; parts: HintPart[]; tone: number } {
  const state = ctx.client.state
  const chat = state.selected
  const uncertain = !!chat && ctx.client.isUncertain(chat)
  const key = `${room}|${focused ? 1 : 0}|${state.enterSends ? 1 : 0}|${uncertain ? 1 : 0}|${ctx.g.dot}|${state.shortcuts === hintShortcuts ? 1 : 0}`
  if (hintMemo.key === key && state.shortcuts === hintShortcuts) {
    return hintMemo
  }
  hintShortcuts = state.shortcuts
  hintMemo.key = key
  hintMemo.tone = TONE.dim
  if (uncertain) {
    const text = room >= 46 ? "Sending paused · check the chat, then /reviewed"
      : room >= 29 ? "Check chat, then /reviewed" : "Paused · /reviewed"
    hintMemo.text = text
    hintMemo.parts = [{ text, does: "" }]
    hintMemo.tone = TONE.warning
    return hintMemo
  }
  const bindings = terminalBindings("send", state.shortcuts, state.enterSends)
  const send = bindings[0]
  const newline = ["Enter", "Shift+Enter", "Alt+Enter", "Ctrl+J"].find((key) => !bindings.includes(key))
  const review = { text: send ? `${send} to review` : "Tap to review", does: "send" }
  const line = { text: newline ? `${newline} adds a line` : "New line", does: "newline" }
  const back = { text: "Esc goes back", does: "back" }
  const options = [[review, line, back], [review, line], [review]]
  hintMemo.text = ""
  hintMemo.parts = []
  for (const parts of options) {
    const text = parts.map((item) => item.text).join(ctx.g.dot)
    if (widthOf(text) <= room) {
      hintMemo.text = text
      hintMemo.parts = parts
      break
    }
  }
  return hintMemo
}

let hintShortcuts: unknown = null

// The draft's length in graphemes, counted when the draft changes, not every frame.
const countMemo = { text: "", count: 0 }

function draftLength(text: string) {
  if (countMemo.text === text) {
    return countMemo.count
  }
  let count = 0
  for (let at = 0; at < text.length; ) {
    at = clusterEnd(clusterAt(text, at))
    count++
  }
  countMemo.text = text
  countMemo.count = count
  return count
}

/** Reuse the hint row while browsing. Never show a shortcut for an unbound action. */
function navigationHint(ctx: Ctx, room: number) {
  const state = ctx.client.state
  const parts: HintPart[] = []
  let left = room
  function add(key: string | undefined, label: string, does: string) {
    if (!key) return
    const text = key + " " + label
    const width = widthOf(text) + (parts.length ? widthOf(ctx.g.dot) : 0)
    if (width > left) return
    parts.push({ text, does })
    left -= width
  }
  const binding = (id: string) => terminalBindings(id, state.shortcuts, state.enterSends)[0]
  if (state.focus === "messages") {
    if (ctx.client.message()) {
      add(binding("reply"), "Reply", "reply")
      add("F2", "Actions", "messageActions")
    }
    add(binding("compose"), "Write", "write")
    add(binding("search"), "Find", "find")
  }
  return { parts, tone: TONE.dim }
}

/** The row under the field: how to send, while the field has the keys. */
function drawHint(ctx: Ctx, rect: Rect, focused: boolean) {
  const { s, client, g } = ctx
  fill(ctx, rect, s.style(BG.glass, TONE.fg))
  const state = client.state
  const chat = state.selected
  const count = draftLength(state.draft.text)
  const counter = count > LIMIT - 600 ? `${count}/${LIMIT}` : ""
  const uncertain = !!chat && client.isUncertain(chat)
  const x0 = rect.x + (uncertain ? 1 : composerParts(rect.columns).field + 2)
  if (counter) {
    putRight(ctx, rect.x + rect.columns - composerInset(rect.columns), rect.y, counter, s.style(BG.glass, count >= LIMIT ? TONE.danger : TONE.warning), rect)
  }
  if (!uncertain && ctx.layout.sheet && ctx.ui.drawer.open) return
  const room = rect.x + rect.columns - x0 - (counter ? widthOf(counter) + 2 : 0) - 2
  const hint = focused || uncertain ? hintText(ctx, focused, room) : navigationHint(ctx, room)
  const style = s.style(BG.glass, hint.tone, hint.tone === TONE.warning ? BOLD : 0)
  // Each part is a button over its words and the air beside them, up to the dots between.
  let x = x0
  for (let index = 0; index < hint.parts.length; index++) {
    const item = hint.parts[index]!
    if (index) {
      x = put(ctx, x, rect.y, g.dot, style, rect)
    }
    const start = x
    const split = item.does && !item.text.startsWith("Tap ") ? item.text.indexOf(" ") : -1
    if (split > 0) {
      x = put(ctx, x, rect.y, item.text.slice(0, split), s.style(BG.glass, TONE.accent, BOLD), rect)
      x = put(ctx, x, rect.y, item.text.slice(split), style, rect)
    } else x = put(ctx, x, rect.y, item.text, style, rect)
    if (item.does) {
      hit(ctx.ui.touch, start - 1, rect.y, x - start + 2, 1, "hint", 0, item.does)
    }
  }
}

/** Quick capsules on a short screen while writing: a new line, a command, a mention. */
function drawAccessory(ctx: Ctx, rect: Rect) {
  const { s, ui } = ctx
  fill(ctx, rect, s.style(BG.glass, TONE.fg))
  const chat = ctx.client.state.selected
  let x = rect.x + composerParts(rect.columns).field
  const button = (label: string, does: string) => {
    if (x + capsuleWidth(label) > rect.x + rect.columns - 1) {
      return
    }
    const start = x
    x = capsule(ctx, x, rect.y, label, { fill: BG.chip, tone: TONE.dim, on: BG.glass }, rect)
    hit(ui.touch, start, rect.y, Math.max(3, x - start), 1, "hint", 0, does)
    x += 1
  }
  button(ui.prefs.ascii ? "newline" : "⏎ newline", "newline")
  button(" / ", "slash")
  if (chat && isGroup(chat)) {
    button(" @ ", "mention")
  }
}

/** Columns needed by the smallest layout. */
const NEED = { columns: 40, rows: 12 }

function drawHome(ctx: Ctx, rect: Rect) {
  const { s, client, ui, g } = ctx
  fill(ctx, rect, s.style(BG.app, TONE.fg))
  const state = client.state
  if (state.chatsReady && !state.chats.length && !state.chatsError) {
    drawOnboarding(ctx, rect)
    return
  }
  const logo = rect.rows >= 18 && !ui.prefs.ascii ? LOGO : []
  const title = state.chatsError ? "Local chats could not load" : state.chatsReady ? "Choose a chat" : `Loading local chats${g.ellipsis}`
  const detail = state.chatsError ? clip(state.chatsError, rect.columns - 4) : client.demo ? `Synthetic demo${g.dot}nothing reaches WhatsApp` : `Local history${g.dot}nothing here sends a read receipt`
  // Show live shortcut overrides only where the complete pair of actions fits.
  const withKeys = HOME_ACTIONS.map((item) => {
    const key = item.binding ? terminalBindings(item.binding, state.shortcuts)[0] : item.key
    return { ...item, label: key ? item.label + "  " + key : item.label }
  })
  const fits = (row: { label: string }[]) => row.reduce((sum, item) => sum + capsuleWidth(item.label) + 2, -2) <= rect.columns - 4
  const capsules = fits(withKeys.slice(0, 2)) && fits(withKeys.slice(2)) ? withKeys : HOME_ACTIONS
  const twoRows = !fits(capsules)
  const height = logo.length + (logo.length ? 2 : 0) + (twoRows ? 6 : 4)
  let y = rect.y + Math.max(0, Math.floor((rect.rows - height) / 2))
  const faint = s.style(BG.app, TONE.faint)
  for (const line of logo) {
    put(ctx, centred(rect, widthOf(line)), y, line, faint, rect)
    y++
  }
  if (logo.length) {
    y += 2
  }
  put(ctx, centred(rect, widthOf(title)), y, clip(title, rect.columns - 2), s.style(BG.app, state.chatsError ? TONE.danger : TONE.fg, BOLD), rect)
  put(ctx, centred(rect, widthOf(detail)), y + 1, clip(detail, rect.columns - 2), s.style(BG.app, TONE.dim), rect)
  y += 3
  // The actions, as capsules: on one row where they fit, else two.
  const rowsOf = twoRows ? [capsules.slice(0, 2), capsules.slice(2)] : [capsules]
  for (const row of rowsOf) {
    let width = 0
    for (const item of row) {
      width += capsuleWidth(item.label) + 2
    }
    let x = centred(rect, width - 2)
    for (const item of row) {
      const start = x
      x = capsule(ctx, x, y, item.label, { fill: BG.chip, tone: TONE.fg, on: BG.app }, rect)
      hit(ui.touch, start, y, x - start, 1, "home", 0, item.does)
      x += 2
    }
    y += 2
  }
}

const HOME_ACTIONS: { label: string; does: string; binding?: string; key?: string }[] = [
  { label: "Find a chat", does: "finder", binding: "switchChat" },
  { label: "New chat", does: "new", binding: "newChat" },
  { label: "Commands", does: "commands", key: "Ctrl+P" },
  { label: "Settings", does: "settings" },
]

// A speech bubble, in half-blocks: the home screen's quiet mark.
const LOGO = [
  " ▗▄▄████████▄▄▖ ",
  "▐██████████████▌",
  "▐██████████████▌",
  " ▝▀▜█▛▀▀▀▀▀▀▀▀▘ ",
  "   ▝▘           ",
]

const ONBOARDING = [
  "On your phone, open WhatsApp → Settings → Linked devices → Link a device.",
  "In OmaWhatsApp, choose Show QR code: a terminal opens with the code.",
  "Scan it with the phone. Your chats fill in here by themselves.",
]

const STAYS = [
  "Your chats and media are kept in a local copy, readable even offline.",
  "Messages go only to WhatsApp itself: there is no OmaWhatsApp server or account.",
  "It is a linked device, like WhatsApp Web: your phone stays the main one.",
]

/** No chats yet: the native app's steps, to read. It never links or runs setup from here. */
function drawOnboarding(ctx: Ctx, rect: Rect) {
  const { s, g } = ctx
  const width = Math.min(rect.columns - 4, 72)
  const card = { x: centred(rect, width), y: rect.y, columns: width, rows: rect.rows }
  const lines: { text: string; tone: number; flags: number; mark?: string; markTone?: number }[] = [
    { text: "Link your WhatsApp", tone: TONE.fg, flags: BOLD },
    { text: "WhatsApp on your Omarchy desktop, kept on this computer.", tone: TONE.dim, flags: 0 },
    { text: "", tone: TONE.fg, flags: 0 },
  ]
  ONBOARDING.forEach((text, index) => lines.push({ text, tone: TONE.fg, flags: 0, mark: String(index + 1), markTone: TONE.accent }))
  lines.push({ text: "", tone: TONE.fg, flags: 0 }, { text: "WHAT STAYS ON THIS COMPUTER", tone: TONE.tertiary, flags: 0 })
  for (const text of STAYS) {
    lines.push({ text, tone: TONE.dim, flags: 0, mark: g.ticks.sent!, markTone: TONE.success })
  }
  // Wrapped to the card: each line keeps its mark in a column of its own.
  const rows: { text: string; tone: number; flags: number; mark: string; markTone: number; indent: number }[] = []
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!
    const indent = index > 2 ? 3 : 0
    const room = Math.max(8, width - indent)
    let current = ""
    let first = true
    for (const word of line.text.split(" ")) {
      const next = current ? current + " " + word : word
      if (widthOf(next) > room && current) {
        rows.push({ text: current, tone: line.tone, flags: line.flags, mark: first ? line.mark ?? "" : "", markTone: line.markTone ?? TONE.dim, indent })
        first = false
        current = clip(word, room)
      } else {
        current = clip(next, room)
      }
    }
    rows.push({ text: current, tone: line.tone, flags: line.flags, mark: first ? line.mark ?? "" : "", markTone: line.markTone ?? TONE.dim, indent })
  }
  let y = rect.y + Math.max(0, Math.floor((rect.rows - rows.length) / 2))
  for (const row of rows) {
    if (y >= rect.y + rect.rows) {
      break
    }
    if (row.mark) {
      put(ctx, card.x, y, row.mark, s.style(BG.app, row.markTone, BOLD), card)
    }
    put(ctx, card.x + row.indent, y, row.text, s.style(BG.app, row.tone, row.flags), card)
    y++
  }
}

function drawTooSmall(ctx: Ctx, rect: Rect) {
  const { s, g, ui } = ctx
  fill(ctx, rect, s.style(BG.app, TONE.fg))
  const screen = ctx.layout.screen
  const title = "Make the terminal larger"
  const size = `${screen.columns}${g.times}${screen.rows}${g.dot}needs ${NEED.columns}${g.times}${NEED.rows}`
  const y = rect.y + Math.max(0, Math.floor(rect.rows / 2) - 2)
  put(ctx, centred(rect, widthOf(title)), y, clip(title, rect.columns), s.style(BG.app, TONE.fg, BOLD), rect)
  put(ctx, centred(rect, widthOf(size)), y + 1, clip(size, rect.columns), s.style(BG.app, TONE.dim), rect)
  // How far each side is from what's needed, as two meters.
  const width = Math.min(rect.columns - 4, 24)
  if (width >= 6 && y + 3 < rect.y + rect.rows) {
    const x = centred(rect, width)
    meter(ctx, { x, y: y + 3, columns: width, rows: 1 }, screen.columns / NEED.columns)
    if (y + 4 < rect.y + rect.rows) {
      meter(ctx, { x, y: y + 4, columns: width, rows: 1 }, screen.rows / NEED.rows)
    }
  }
  void ui
}

function meter(ctx: Ctx, rect: Rect, value: number) {
  const { s, ui } = ctx
  const share = Math.max(0, Math.min(1, value))
  if (ui.prefs.ascii) {
    const filled = Math.round(rect.columns * share)
    put(ctx, rect.x, rect.y, "#".repeat(filled) + ".".repeat(rect.columns - filled), s.style(BG.app, share >= 1 ? TONE.success : TONE.dim), rect)
    return
  }
  drawMeter(ctx.frame, rect, share, { style: s.style(BG.app, share >= 1 ? TONE.success : TONE.accent), track: s.style(BG.app, TONE.hairline) })
}

export { composerColumns, composerInset, composerLines, composerParts, composerPlaceholder, draftLength, drawAccessory, drawComposer, drawHeader, drawHint, drawHome, drawStrip, drawTooSmall, hintText, isGroup, stripText, subtitle }
export type { HintPart }
