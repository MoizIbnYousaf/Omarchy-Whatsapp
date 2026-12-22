import { Tabs, widthOf, type ListboxItem, type Rect } from "tui"
import { previewParts } from "../../shared/AccountModel.js"
import { BOLD, ITALIC } from "../core/format.ts"
import { chatKey, type Chat } from "../core/model.ts"
import { clip } from "../core/text.ts"
import { railStamp } from "../core/time.ts"
import { centred, fill, put, putFit, putRight, type Ctx } from "./ctx.ts"
import { capsule, capsuleWidth, field, segmented } from "./glass.ts"
import { move, spaceOf } from "./look.ts"
import { BOTTOM, roundsOn, TOP } from "./round.ts"
import { avatarTile, avatarTone, iconButton, isGroupChat, roundedRow } from "./shapes.ts"
import { TABS, type Tab } from "./state.ts"
import { setView } from "./commands.ts"
import { BG, TONE } from "./tokens.ts"
import { area, hit, LONG } from "./touch.ts"

// The chat list, as the native app draws it: a "Chats" title with its icon
// buttons, the search capsule, the views as a segmented control, the account
// chips, then PINNED and RECENT entries of two rows each: an avatar tile, the
// name and time, then the preview with its badges. The cursor's entry sits in
// a selected capsule that glides from entry to entry.

function railChats(ctx: Ctx) {
  return ctx.client.filteredChats()
}

/** The chat the rail's cursor is on: its remembered key, else the open chat, else the first. */
function railCursor(ctx: Ctx, chats: readonly Chat[]) {
  const { ui, client } = ctx
  let index = ui.rail.cursor ? indexOfKey(chats, ui.rail.cursor) : -1
  if (index < 0 && client.state.selected) {
    index = indexOfKey(chats, chatKey(client.state.selected))
  }
  if (index < 0) {
    index = chats.length ? 0 : -1
  }
  return index
}

function indexOfKey(chats: readonly Chat[], key: string) {
  for (let index = 0; index < chats.length; index++) {
    if (chatKey(chats[index]!) === key) {
      return index
    }
  }
  return -1
}

// The segments shown this frame and the views they stand for, reused frame after frame.
const segments: { label: string; count?: number }[] = []
const segmentViews: number[] = []
const tabItems: ListboxItem[] = TABS.map((tab) => ({ value: tab.id, label: tab.label }))
let tabsApi: { open: (value: string) => boolean; move: (key: import("tui").Key) => boolean } | null = null

/** The view a segment's tap stands for, by its place among the segments drawn. */
function railTabAt(index: number) {
  const view = segmentViews[index]
  return view === undefined ? null : TABS[view] ?? null
}

/** The views' Tabs api from the last frame: what Shift+Left and Shift+Right move through. */
function railTabs() {
  return tabsApi
}

const SHORT: Record<string, string> = { reply: "Reply", archived: "Archive", groups: "Groups" }

/** The segments that fit `room` columns: full words, then short ones, then a window around the active one. */
function fitSegments(ctx: Ctx, room: number) {
  const counts = ctx.client.viewCounts()
  const view = ctx.client.state.chatView
  segments.length = 0
  segmentViews.length = 0
  let active = 0
  for (let short = 0; short < 2; short++) {
    segments.length = 0
    segmentViews.length = 0
    active = 0
    let width = 2
    for (let index = 0; index < TABS.length; index++) {
      const tab = TABS[index]!
      if (!tab.segment || (tab.id === "archived" && counts.archived === 0 && view !== "archived")) {
        continue
      }
      const count = tab.id === "unread" ? counts.unread : tab.id === "reply" ? counts.reply : tab.id === "archived" ? counts.archived : 0
      const label = short ? SHORT[tab.id] ?? tab.label : tab.label
      if (tab.id === view) {
        active = segments.length
      }
      segments.push(count ? { label, count } : { label })
      segmentViews.push(index)
      width += widthOf(label) + (count ? 1 + String(count).length : 0) + 1
    }
    if (width <= room) {
      return active
    }
  }
  // Still too wide: a window of segments around the active one.
  while (segments.length > 1 && segmentsWidth() > room) {
    if (active > 0 && (segments.length - 1 - active < active || active === segments.length - 1)) {
      segments.shift()
      segmentViews.shift()
      active--
    } else {
      segments.pop()
      segmentViews.pop()
    }
  }
  return active
}

function segmentsWidth() {
  let width = 2
  for (const item of segments) {
    width += widthOf(item.label) + (item.count ? 1 + String(item.count).length : 0) + 1
  }
  return width
}

/** Where the list's rows begin and how its entries are spaced, this frame. */
interface RailRows {
  entry: number
  gap: number
}

const railRows: RailRows = { entry: 2, gap: 0 }

function drawRail(ctx: Ctx, rect: Rect, focused: boolean) {
  const { client, ui, s, g } = ctx
  const state = client.state
  const touch = ui.touch
  fill(ctx, rect, s.style(BG.rail, TONE.fg))
  const space = spaceOf(ctx.layout.screen.columns, ctx.layout.screen.rows, ui.prefs.density)
  const inset = space.inset
  const inner = { x: rect.x + inset, y: rect.y, columns: Math.max(1, rect.columns - inset * 2), rows: rect.rows }
  const rows = ctx.layout.screen.rows
  const airy = rows >= 30
  const roomy = rows >= 26
  const tall = space.headerRows
  let y = rect.y
  // The title, its status and its buttons: commands, new chat, settings and hiding the list.
  const titleRow = { x: inner.x, y, columns: inner.columns, rows: 1 }
  let right = rect.x + rect.columns - Math.max(0, inset - 1)
  if (!ctx.layout.onePane) {
    right = iconButton(ctx, right, y, tall, g.hide, TONE.dim, BG.rail, "ui.hideRail", titleRow) - 1
  }
  right = iconButton(ctx, right, y, tall, g.settings, TONE.dim, BG.rail, "ui.settings", titleRow) - 1
  right = iconButton(ctx, right, y, tall, g.newChat, TONE.dim, BG.rail, "ui.newChat", titleRow) - 1
  // Every command, a tap away; holding it opens the keys. It gives way to the DEMO capsule on a
  // tight rail, where the chat menu's "All commands…" and Ctrl+P still reach the palette.
  const titleEnd = inner.x + widthOf("Chats") + 1 + widthOf(g.radioOn)
  if (titleEnd + (client.demo ? 2 + capsuleWidth("DEMO") : 1) <= right - 4) {
    right = iconButton(ctx, right, y, tall, g.menu, TONE.dim, BG.rail, "status.menu", titleRow, 0, "", LONG) - 1
  }
  let x = put(ctx, inner.x, y, "Chats", s.style(BG.rail, TONE.fg, BOLD), titleRow)
  // The link dot: green while synced, quiet otherwise. A tap lists the accounts.
  const dotX = x + 1
  x = put(ctx, dotX, y, g.radioOn, s.style(BG.rail, client.demo || state.online ? TONE.success : TONE.tertiary), titleRow)
  hit(touch, inner.x - 1, y, x - inner.x + 2, tall, "ui.accounts")
  if (client.demo && x + 2 + capsuleWidth("DEMO") <= right) {
    capsule(ctx, x + 1, y, "DEMO", { fill: BG.chip, tone: TONE.warning, flags: BOLD, on: BG.rail }, titleRow)
  }
  y += tall
  // Search: a capsule, its key at the end where there's room.
  const searching = state.focus === "search"
  const searchRect = { x: inner.x, y, columns: inner.columns, rows: 1 }
  field(ctx, searchRect, state.query, state.query.length, "Search chats", g.search, searching && focused, "rail.search", BG.rail)
  if (state.query) {
    const clearX = inner.x + inner.columns - 4
    put(ctx, clearX + 1, y, g.close, s.style(BG.chip, TONE.fg, BOLD), searchRect)
    hit(touch, clearX, y, 4, 1, "rail.clear")
  } else if (!searching && !ctx.layout.onePane && inner.columns >= 24) {
    putRight(ctx, inner.x + inner.columns - 2, y, "/", s.style(BG.chip, TONE.tertiary), searchRect)
  }
  y += airy ? 2 : 1
  // The views: a segmented control, its state and agent through tui's Tabs.
  const active = fitSegments(ctx, inner.columns)
  const segmentRow = { x: inner.x, y, columns: inner.columns, rows: 1 }
  tabProps.value = state.chatView
  tabCtx = ctx
  Tabs.Root(ctx.frame, tabProps, (root) => {
    tabsApi = root.api
    segmented(ctx, segmentRow, segments, active, "rail.tab", ui.glide.tabs)
  })
  y += 1
  // The account chips, where there are several accounts and the rows to spare.
  if (state.accounts.length > 1 && rows >= 16) {
    y += airy ? 1 : 0
    drawAccountChips(ctx, { x: inner.x, y, columns: inner.columns, rows: 1 })
    y += 1
  }
  if (roomy) {
    y++
  }
  // The entries.
  const list = { x: rect.x, y, columns: rect.columns, rows: Math.max(0, rect.y + rect.rows - y) }
  drawEntries(ctx, list, focused && !searching)
}

// The views' props, changed in place each frame: an agent reads and opens them through tui's Tabs.
const tabProps: { id: string; label: string; items: readonly ListboxItem[]; value: string; onValueChange: (value: string) => void } = {
  id: "views",
  label: "Chat views",
  items: tabItems,
  value: "all",
  onValueChange: (value) => {
    const ctx = tabCtx
    if (ctx) {
      setView(ctx, value as Tab)
    }
  },
}
let tabCtx: Ctx | null = null

function drawAccountChips(ctx: Ctx, row: Rect) {
  const { client, s, g, ui } = ctx
  const state = client.state
  let x = row.x
  const chip = (label: string, on: boolean, dotTone: number, arg: number) => {
    const start = x
    const width = capsuleWidth(label)
    if (start + width > row.x + row.columns - 4) {
      return false
    }
    x = capsule(ctx, x, row.y, label, { fill: on ? BG.chipOn : BG.chip, tone: on ? TONE.fg : TONE.dim, flags: on ? BOLD : 0, on: BG.rail }, row)
    if (dotTone >= 0 && !ui.prefs.ascii) {
      put(ctx, start + 1, row.y, g.radioOn, s.style(on ? BG.chipOn : BG.chip, dotTone), row)
    }
    hit(ui.touch, start, row.y, x - start, 1, "ui.account", arg)
    x += 1
    return true
  }
  chip("All", !state.account, -1, -1)
  // Keep the selected account visible even when it lives beyond the first row.
  const active = state.accounts.findIndex((account) => account.account === state.account)
  let shown = 0
  for (let step = 0; step < state.accounts.length; step++) {
    const index = active < 0 || step > active ? step : step === 0 ? active : step - 1
    const account = state.accounts[index]!
    const room = Math.min(14, row.x + row.columns - x - 8)
    if (room < 4 || !chip(`${g.radioOn} ${clip(account.account, room)}`, index === active, s.accountTone(index), index)) break
    shown++
  }
  const hidden = state.accounts.length - shown
  const more = hidden ? "+" + Math.min(hidden, 99) : g.attach
  const plusX = row.x + row.columns - 3
  put(ctx, plusX + (hidden ? 0 : 1), row.y, more, s.style(BG.rail, hidden ? TONE.accent : TONE.dim, BOLD), row)
  hit(ui.touch, plusX, row.y, 3, 1, "ui.accounts")
}

// What each entry shows, worked out once per chat and width, not every frame.
interface EntryText {
  chat: Chat | null
  width: number
  minute: number
  draft: string
  multi: boolean
  name: string
  stamp: string
  lead: string
  leadTone: number
  leadFlags: number
  account: string
  who: string
  kind: string
  preview: string
  count: string
}

const entryCache = new WeakMap<Chat, EntryText>()

function entryText(ctx: Ctx, chat: Chat, width: number) {
  const { client, ui, g } = ctx
  const minute = Math.floor(ctx.now / 60000)
  const editor = ui.composers.get(chatKey(chat))
  const draft = editor && editor.value.trim() && !(client.state.selected && chatKey(client.state.selected) === chatKey(chat)) ? editor.value : ""
  const multi = client.state.accounts.length > 1 && !client.state.account
  let entry = entryCache.get(chat)
  if (entry && entry.chat === chat && entry.width === width && entry.minute === minute && entry.draft === draft && entry.multi === multi) {
    return entry
  }
  if (!entry) {
    entry = { chat: null, width: 0, minute: 0, draft: "", multi: false, name: "", stamp: "", lead: "", leadTone: TONE.dim, leadFlags: 0, account: "", who: "", kind: "", preview: "", count: "" }
    entryCache.set(chat, entry)
  }
  entry.chat = chat
  entry.width = width
  entry.minute = minute
  entry.draft = draft
  entry.multi = multi
  entry.stamp = railStamp(chat.timestamp, new Date(ctx.now), client.state.timeFormat)
  entry.name = clip(chat.name || chat.jid, Math.max(1, width - widthOf(entry.stamp) - 1))
  entry.count = chat.unread > 99 ? "99+" : chat.unread > 0 ? String(chat.unread) : ""
  entry.lead = ""
  entry.leadTone = TONE.dim
  entry.leadFlags = 0
  entry.account = ""
  entry.who = ""
  entry.kind = ""
  if (chat.typing) {
    entry.lead = `typing${g.ellipsis}`
    entry.leadTone = TONE.accent
    entry.leadFlags = ITALIC
    entry.preview = ""
    return entry
  }
  if (draft) {
    entry.lead = "Draft: "
    entry.leadTone = TONE.draft
    entry.leadFlags = ITALIC
    entry.preview = clip(draft, 200)
    return entry
  }
  if (chat.new_contact) {
    entry.lead = "New chat "
    entry.leadTone = TONE.info
    entry.leadFlags = ITALIC
    entry.preview = clip(chat.phone || chat.preview, 200)
    return entry
  }
  const parts = previewParts(chat)
  const kind = parts.kind ? g.kinds[parts.kind === "image" ? "photo" : parts.kind === "audio" ? "voice" : parts.kind] ?? "" : ""
  entry.kind = kind ? kind + " " : ""
  entry.account = multi ? chat.account_label || chat.account : ""
  if (chat.last_from_me) {
    const tick = g.ticks[chat.last_status || "sent"] ?? g.ticks.sent!
    entry.who = tick + " "
  } else if (isGroupChat(chat) && chat.last_sender) {
    entry.who = clip(chat.last_sender.split(" ")[0]!, 12) + ": "
  }
  entry.preview = clip(parts.text || chat.preview, 200)
  return entry
}

function drawEntries(ctx: Ctx, list: Rect, focused: boolean) {
  const { client, ui, s, g, layout } = ctx
  const state = client.state
  const touch = ui.touch
  const chats = railChats(ctx)
  const cursor = railCursor(ctx, chats)
  if (cursor >= 0) {
    ui.rail.cursor = chatKey(chats[cursor]!)
  }
  const space = spaceOf(layout.screen.columns, layout.screen.rows, ui.prefs.density)
  railRows.entry = 2
  railRows.gap = space.entryGap
  const step = railRows.entry + railRows.gap
  ui.rail.railRows = step
  area(touch, list, "rail")
  if (!chats.length) {
    drawEmptyRail(ctx, list)
    ui.rail.count = 0
    ui.rail.visible = 1
    return
  }
  // Sections, as the native app has them: PINNED, then RECENT, in the plain list only.
  const sections = state.chatView === "all" && !state.query && chats[0]!.pinned === true && chats.some((chat) => !chat.pinned)
  const labelRows = sections ? 2 : 0
  const visible = Math.max(1, Math.floor((list.rows - labelRows + railRows.gap) / step))
  ui.rail.visible = visible
  ui.rail.count = chats.length
  // The cursor stays in view, unless a finger or the wheel scrolled the list away from it.
  if (cursor >= 0 && !ui.rail.free) {
    if (cursor < ui.rail.offset) {
      ui.rail.offset = cursor
    }
    if (cursor >= ui.rail.offset + visible) {
      ui.rail.offset = cursor - visible + 1
    }
  }
  ui.rail.offset = Math.max(0, Math.min(ui.rail.offset, Math.max(0, chats.length - visible)))
  const openKey = state.selected ? chatKey(state.selected) : ""
  const multi = state.accounts.length > 1
  const bottom = list.y + list.rows
  // Where each visible entry starts, for the selection's glide.
  let y = list.y
  let cursorY = -1
  const tops = entryTops
  tops.length = 0
  for (let index = ui.rail.offset; index < chats.length; index++) {
    const chat = chats[index]!
    if (sections && (index === 0 || (chat.pinned !== true && chats[index - 1]!.pinned === true))) {
      if (y >= bottom) {
        break
      }
      put(ctx, list.x + space.inset, y, chat.pinned ? "PINNED" : "RECENT", s.style(BG.rail, TONE.tertiary), list)
      y++
    }
    if (y + 1 >= bottom) {
      break
    }
    tops.push(y)
    if (index === cursor) {
      cursorY = y
    }
    y += step
  }
  // The selection capsule glides to the cursor's entry.
  const bar = ui.rail.bar
  if (cursorY >= 0) {
    if (bar.target !== cursorY) {
      if (Math.abs(bar.value - cursorY) > list.rows) {
        bar.set(cursorY)
      } else {
        move(ui, bar, cursorY)
      }
    }
  }
  const glideY = cursorY >= 0 ? Math.round(bar.update(ctx.frame)) : -10
  for (let slot = 0; slot < tops.length; slot++) {
    const index = ui.rail.offset + slot
    const chat = chats[index]!
    const top = tops[slot]!
    const key = chatKey(chat)
    drawEntry(ctx, { x: list.x, y: top, columns: list.columns, rows: 2 }, chat, glideY, index === cursor && focused, key === openKey, multi, list)
    // The whole entry, its air row included: a tap opens it, a hold opens it with its actions.
    hit(touch, list.x, top, list.columns, Math.min(step, bottom - top), "rail.chat", index, key, LONG)
  }
}

const entryTops: number[] = []

function drawEntry(ctx: Ctx, rect: Rect, chat: Chat, glideY: number, focusMark: boolean, open: boolean, multi: boolean, clipRect: Rect) {
  const { s, g, ui, layout } = ctx
  const space = spaceOf(layout.screen.columns, layout.screen.rows, ui.prefs.density)
  // The selection capsule, inset a column each side, on the rows the glide has reached.
  const capX = rect.x + 1
  const capColumns = rect.columns - 2
  for (let row = 0; row < 2; row++) {
    const y = rect.y + row
    const covered = y === glideY || y === glideY + 1
    if (!covered) {
      continue
    }
    fill(ctx, { x: capX + 1, y, columns: capColumns - 2, rows: 1 }, s.style(BG.selected, TONE.fg))
    // Rounded caps need a column of air each side; on a phone the avatar and the time take it,
    // and a cap left over would sit alone at the end of the preview.
    if (s.gutters === "caps" && !ui.prefs.ascii && space.inset >= 2) {
      const top = y === glideY
      if (roundsOn(ctx)) {
        const corner = top ? TOP : BOTTOM
        roundedRow(ctx, capX, y, capColumns, corner, corner, BG.selected, BG.rail, clipRect)
        continue
      }
      put(ctx, capX, y, top ? g.capTopLeft : g.capBottomLeft, s.cap(BG.selected, BG.rail), clipRect)
      put(ctx, capX + capColumns - 1, y, top ? g.capTopRight : g.capBottomRight, s.cap(BG.selected, BG.rail), clipRect)
    } else {
      fill(ctx, { x: capX, y, columns: 1, rows: 1 }, s.style(BG.selected, TONE.fg))
      fill(ctx, { x: capX + capColumns - 1, y, columns: 1, rows: 1 }, s.style(BG.selected, TONE.fg))
    }
  }
  const surfaceOf = (y: number) => (y === glideY || y === glideY + 1 ? BG.selected : BG.rail)
  const top = surfaceOf(rect.y)
  const second = surfaceOf(rect.y + 1)
  // The account stripe, or the focus mark on the entry the keys are on.
  if (focusMark) {
    put(ctx, rect.x, rect.y, g.gutter, s.style(BG.rail, TONE.accent), clipRect)
    put(ctx, rect.x, rect.y + 1, g.gutter, s.style(BG.rail, TONE.accent), clipRect)
  } else if (multi) {
    const index = accountIndex(ctx, chat.account)
    const tone = s.accountTone(Math.max(0, index))
    put(ctx, rect.x, rect.y, g.gutter, s.style(BG.rail, tone), clipRect)
    put(ctx, rect.x, rect.y + 1, g.gutter, s.style(BG.rail, tone), clipRect)
  }
  const avatarX = rect.x + space.inset
  avatarTile(ctx, avatarX, rect.y, layout.short ? 1 : 2, chat, top, clipRect)
  if (layout.short && second !== top) {
    put(ctx, avatarX, rect.y + 1, "    ", s.style(second, TONE.fg), clipRect)
  }
  const x = avatarX + 5
  const right = rect.x + rect.columns - space.inset
  const width = Math.max(1, right - x)
  const text = entryText(ctx, chat, width)
  const unread = chat.unread > 0
  const row1 = { x, y: rect.y, columns: width, rows: 1 }
  const row2 = { x, y: rect.y + 1, columns: width, rows: 1 }
  // Line one: the name, bold only while unread, and the time.
  let stampX = right
  if (text.stamp) {
    stampX = putRight(ctx, right, rect.y, text.stamp, s.style(top, unread && !chat.muted ? TONE.accent : TONE.tertiary, unread && !chat.muted ? BOLD : 0), row1)
  }
  putFit(ctx, x, rect.y, text.name, s.style(top, open ? TONE.accent : TONE.fg, unread || open ? BOLD : 0), row1, stampX - (text.stamp ? 1 : 0))
  // Line two: the badges on the right, a cell apart, then the preview in what's left.
  let badgeX = right
  if (text.count) {
    const muted = chat.muted === true
    const start = badgeX - capsuleWidth(text.count)
    capsule(ctx, start, rect.y + 1, text.count, { fill: muted ? BG.chip : BG.accentFill, tone: muted ? TONE.dim : TONE.onAccent, flags: BOLD, on: second }, row2)
    badgeX = start - 1
  }
  if (chat.mentioned) {
    const start = badgeX - capsuleWidth(g.mention)
    capsule(ctx, start, rect.y + 1, g.mention, { fill: BG.tint, tone: TONE.accent, flags: BOLD, on: second }, row2)
    badgeX = start - 1
  }
  if (chat.pinned && width >= 20 && (width >= 28 || !chat.mentioned)) {
    badgeX = putRight(ctx, badgeX, rect.y + 1, g.pinned, s.style(second, TONE.accent), row2) - 1
  }
  if (chat.muted) {
    badgeX = putRight(ctx, badgeX, rect.y + 1, g.muted, s.style(second, TONE.tertiary), row2) - 1
  }
  if (ctx.client.isUncertain(chat)) {
    badgeX = putRight(ctx, badgeX, rect.y + 1, "!", s.style(second, TONE.warning, BOLD), row2) - 1
  }
  const room = { x, y: rect.y + 1, columns: Math.max(0, badgeX - x - (badgeX < right ? 1 : 0)), rows: 1 }
  // The preview's parts in turn, the one that runs out of room ending in an ellipsis, as the native rows elide.
  const end = room.x + room.columns
  let px = x
  if (text.lead) {
    px = putFit(ctx, px, rect.y + 1, text.lead, s.style(second, text.leadTone, text.leadFlags), room, end)
  }
  // Keep the account visible. On crowded rows spend the remaining cells on
  // the message itself before repeating the group sender or media label.
  if (text.account) {
    const limit = Math.max(4, room.columns - widthOf(g.dot) - 5)
    const account = clip(text.account, limit)
    px = putFit(ctx, px, rect.y + 1, account + g.dot, s.style(second, TONE.tertiary), room, end)
  }
  if (text.who && (chat.last_from_me || !text.preview || end - px >= widthOf(text.who) + 5)) {
    const tick = ctx.client.state.chats && chat.last_from_me
    const tone = tick && (chat.last_status === "read" || chat.last_status === "played") ? TONE.info : TONE.dim
    px = putFit(ctx, px, rect.y + 1, text.who, s.style(second, chat.last_status === "error" && chat.last_from_me ? TONE.danger : tone), room, end)
  }
  if (text.kind && (!text.preview || end - px >= widthOf(text.kind) + 4)) {
    px = putFit(ctx, px, rect.y + 1, text.kind, s.style(second, TONE.dim), room, end)
  }
  if (text.preview) {
    // A cell is too little for any of the words: it says they are there.
    if (end - px === 1 && px > x) {
      put(ctx, px, rect.y + 1, g.ellipsis, s.style(second, TONE.dim), room)
    } else {
      putFit(ctx, px, rect.y + 1, text.preview, s.style(second, TONE.dim), room, end)
    }
  }
}

function accountIndex(ctx: Ctx, account: string) {
  const accounts = ctx.client.state.accounts
  for (let index = 0; index < accounts.length; index++) {
    if (accounts[index]!.account === account) {
      return index
    }
  }
  return 0
}

/** The list with nothing in it: why, and what to do about it, as a capsule to tap. */
function drawEmptyRail(ctx: Ctx, list: Rect) {
  const { client, s, g, ui } = ctx
  const state = client.state
  const room = Math.max(4, list.columns - 4)
  let title = ""
  let detail = ""
  let action = ""
  let does = ""
  if (state.chatsError) {
    title = "Local chats could not load"
    detail = clip(state.chatsError, room)
    action = "Try again"
    does = "retry"
  } else if (!state.chatsReady) {
    title = `Loading local chats${g.ellipsis}`
  } else if (state.query) {
    title = "No chats match"
    detail = `“${clip(state.query, room - 2)}”`
    action = "Clear search"
    does = "clear"
  } else if (state.chatView !== "all") {
    title = `Nothing in ${TABS.find((tab) => tab.id === state.chatView)?.label ?? state.chatView}`
    detail = "Other chats are in All"
    action = "Show all"
    does = "all"
  } else {
    title = "No local chats yet"
    detail = "Link and sync in OmaWhatsApp"
  }
  let y = list.y + Math.min(2, Math.max(0, list.rows - 5))
  put(ctx, centred(list, widthOf(title)), y, clip(title, room), s.style(BG.rail, state.chatsError ? TONE.danger : TONE.fg, BOLD), list)
  y += 1
  if (detail) {
    put(ctx, centred(list, widthOf(detail)), y, detail, s.style(BG.rail, TONE.dim), list)
    y += 1
  }
  if (action && y + 1 < list.y + list.rows) {
    y += 1
    const x = centred(list, capsuleWidth(action))
    const end = capsule(ctx, x, y, action, { fill: BG.chip, tone: TONE.fg, flags: BOLD, on: BG.rail }, list)
    hit(ui.touch, x - 1, y, end - x + 2, 1, "ui.railEmpty", 0, does)
  }
}

export { avatarTone, drawRail, railChats, railCursor, railRows, railTabAt, railTabs }
