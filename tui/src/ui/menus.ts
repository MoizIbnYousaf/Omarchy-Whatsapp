import { Listbox, type Key, type ListboxItem, type Rect } from "tui"
import { BOLD } from "../core/format.ts"
import { chatKey } from "../core/model.ts"
import { clip } from "../core/text.ts"
import * as act from "./commands.ts"
import { fill, put, putRight, type Ctx } from "./ctx.ts"
import { openFind, openReact, registerDialog, type Dialog } from "./dialogs.ts"
import type { SheetOptions } from "./glass.ts"
import { insert } from "./editor.ts"
import { capsule, sheetBody } from "./glass.ts"
import { onAct } from "./pointer.ts"
import { composerFor } from "./state.ts"
import { BG, TONE } from "./tokens.ts"
import { hit } from "./touch.ts"

// The popovers the native app opens from a long press, the header's ⋮, the
// rail's account dot and the composer's emoji button: short lists on a glass
// sheet, each row a button. Nothing here writes on its own: every WhatsApp
// write goes through the action panel's review, as from the keyboard.

interface MenuItem {
  label: string
  /** Its key, dim at the row's end: only where the screen is wide enough for keys. */
  key: string
  tone: number
  run: (ctx: Ctx) => void
}

const item = (label: string, key: string, run: (ctx: Ctx) => void, tone: number = TONE.fg): MenuItem => ({ label, key, tone, run })

/** What can be done with the message under the cursor: the native app's context menu. */
function contextItems(ctx: Ctx): MenuItem[] {
  const message = ctx.client.message()
  if (!message) {
    return []
  }
  const own = message.from_me && !message.media_type && !message.revoked
  const items: MenuItem[] = [
    item("Reply", "r", (c) => act.reply(c)),
    item("React", "+", (c) => openReact(c)),
    item("Forward", "f", (c) => void c.client.forward()),
    item("Copy text", "y", (c) => void act.copyCurrent(c)),
    item(ctx.client.state.selectedIds.includes(message.id) ? "Unselect" : "Select", "v", (c) => c.client.toggleSelection()),
  ]
  if (own) {
    items.push(item("Edit", "e", (c) => act.edit(c)))
  }
  items.push(item(message.starred ? "Unstar" : "Star", "s", (c) => act.openFeatures(c, message.starred ? "unstar" : "star")))
  if (message.media_type) {
    items.push(item("Open attachment", "o", (c) => act.openMedia(c, c.client.state.selectedMessage)))
  }
  if (message.poll) {
    items.push(item("Vote", "", (c) => act.openFeatures(c, "vote")))
  }
  if (message.buttons?.length) {
    items.push(item("Choose an option", "", (c) => act.openFeatures(c, "select")))
  }
  items.push(item("Delete for me", "d d", (c) => act.openFeatures(c, "delete-me"), TONE.danger))
  if (message.from_me && !message.revoked) {
    items.push(item("Delete for everyone", "", (c) => act.openFeatures(c, "delete-everyone"), TONE.danger))
  }
  return items
}

/** The header's ⋮: what the native app's chat menu holds. */
function chatItems(ctx: Ctx): MenuItem[] {
  const chat = ctx.client.state.selected
  if (!chat) {
    return []
  }
  return [
    item(ctx.ui.drawer.open ? "Hide details" : "Chat details", "F4", (c) => act.toggleDrawer(c)),
    item("Search messages", "Ctrl+F", (c) => openFind(c)),
    item("Media, links and docs", "", (c) => {
      const at = act.newestMedia(c)
      if (at >= 0) {
        act.openMedia(c, at)
      } else {
        c.client.notice("No media in the loaded history.")
      }
    }),
    item(chat.unread ? "Mark as read" : "Mark as unread", "", (c) => act.openFeatures(c, chat.unread ? "read" : "unread")),
    item(chat.pinned ? "Unpin chat" : "Pin chat", "", (c) => act.openFeatures(c, chat.pinned ? "unpin" : "pin")),
    item(chat.muted ? "Unmute" : "Mute", "", (c) => act.openFeatures(c, chat.muted ? "unmute" : "mute")),
    item(chat.archived ? "Unarchive" : "Archive", "", (c) => act.openFeatures(c, chat.archived ? "unarchive" : "archive")),
    item("Export chat", "", (c) => act.openFeatures(c, "export")),
    item("All actions…", "F6", (c) => act.openFeatures(c)),
    item("All commands…", "Ctrl+P", (c) => act.open(c, "commands")),
  ]
}

/** The rail's link dot: which account the list shows, and how each is. Linking stays in the native app. */
function accountItems(ctx: Ctx): MenuItem[] {
  const state = ctx.client.state
  const items: MenuItem[] = [item(state.account ? "All accounts" : "All accounts  ✓", "", (c) => c.client.set({ account: "" }))]
  for (const account of state.accounts) {
    const on = state.account === account.account
    const how = account.error ? " · needs attention" : account.ready ? "" : " · syncing"
    items.push(item(`${account.account}${how}${on ? "  ✓" : ""}`, "", (c) => c.client.set({ account: account.account }), account.error ? TONE.warning : TONE.fg))
  }
  items.push(item("Account and sync status", "", (c) => act.openFeatures(c, "status")))
  return items
}

const EMOJI = ["👍", "❤️", "😂", "😮", "😢", "🙏", "🎉", "🔥", "👏", "😊", "😍", "🤔", "👀", "✅", "🙌", "💯", "😅", "🤝", "👌", "🚀"]

/** Puts an emoji into the open chat's draft, at its cursor. */
function insertEmoji(ctx: Ctx, emoji: string) {
  const chat = ctx.client.state.selected
  if (!chat) {
    return
  }
  const editor = composerFor(ctx.ui, chatKey(chat), ctx.client.state.draft.text)
  if (insert(editor, emoji, ctx.now)) {
    ctx.client.draft(editor.value)
  }
  act.close(ctx)
  act.focusTo(ctx, "compose")
}

// The open menu's items and Listbox props, kept between frames: an agent reads them through tui's Listbox.
const listProps: { id: string; label: string; items: readonly ListboxItem[]; highlighted: string; onHighlight: (value: string) => void } = {
  id: "menu",
  label: "Menu",
  items: [],
  highlighted: "0",
  onHighlight: () => {},
}

/** A menu's width: the native popovers' 220 px. */
const MENU_COLUMNS = 36
const anchorRect: Rect = { x: 0, y: 0, columns: MENU_COLUMNS, rows: 1 }
const HIGHLIGHT = Array.from({ length: 32 }, (_, index) => String(index))

/**
 * Where a menu opened from a control hangs: under it (or over it, near the bottom), its right
 * edge on the control's right edge when the control is in the right half of the screen, as the
 * native popovers are anchored. One pane and short screens keep the bottom sheet.
 */
function anchorOf(ctx: Ctx): SheetOptions {
  const from = ctx.ui.menu.anchor
  const screen = ctx.layout.screen
  if (!from || ctx.layout.onePane || screen.rows < 20) {
    return {}
  }
  const columns = Math.min(MENU_COLUMNS, screen.columns - 2)
  const right = from.x + from.columns > screen.columns / 2
  anchorRect.x = right ? from.x + from.columns - columns : from.x
  anchorRect.y = from.y
  anchorRect.columns = columns
  anchorRect.rows = from.rows
  return { placement: "anchor", anchor: anchorRect, width: columns }
}

/**
 * A menu's items, built when what they depend on changes rather than every frame: the open
 * menu, the chat, its messages and the cursor, the selection, the details and the accounts.
 */
function cachedItems(build: (ctx: Ctx) => MenuItem[]) {
  let list: MenuItem[] = []
  let entries: ListboxItem[] = []
  const deps: unknown[] = []
  const check = (ctx: Ctx) => {
    const state = ctx.client.state
    const now = [state.modal, state.selected, state.messages, state.selectedMessage, state.selectedIds, ctx.ui.drawer.open, state.accounts, state.account, state.chats]
    let same = deps.length === now.length
    for (let index = 0; same && index < now.length; index++) {
      same = deps[index] === now[index]
    }
    if (!same) {
      deps.length = 0
      for (const value of now) {
        deps.push(value)
      }
      list = build(ctx)
      entries = list.map((entry, index) => ({ value: String(index), label: entry.label }))
    }
  }
  return {
    items: (ctx: Ctx) => {
      check(ctx)
      return list
    },
    entries: (ctx: Ctx) => {
      check(ctx)
      return entries
    },
  }
}

function menuDialog(title: string, build: (ctx: Ctx) => MenuItem[]): Dialog {
  const cache = cachedItems(build)
  const items = cache.items
  return {
    title,
    columns: MENU_COLUMNS,
    // Its rows, and a row of air under them on a bottom sheet, which has no lower edge.
    rows: (ctx) => items(ctx).length + (ctx.layout.onePane || ctx.layout.screen.rows < 20 ? 1 : 0),
    sheet: { placement: "auto" },
    sheetFor: anchorOf,
    draw(ctx, rect) {
      const list = items(ctx)
      const menu = ctx.ui.menu
      menu.index = Math.max(0, Math.min(list.length - 1, menu.index))
      listProps.label = title
      listProps.items = cache.entries(ctx)
      listProps.highlighted = HIGHLIGHT[menu.index] ?? String(menu.index)
      Listbox.Root(ctx.frame, listProps, () => {
        drawRows(ctx, rect, list, menu.index)
      })
    },
    keys(ctx, key) {
      return menuKeys(ctx, key, items(ctx))
    },
    tapRow(ctx, index) {
      runAt(ctx, items(ctx), index)
    },
    items: (ctx) => cache.entries(ctx),
  }
}

function drawRows(ctx: Ctx, rect: Rect, list: readonly MenuItem[], at: number) {
  const { s, ui } = ctx
  const keys = ctx.layout.screen.columns >= 80
  for (let index = 0; index < list.length && index < rect.rows; index++) {
    const entry = list[index]!
    const y = rect.y + index
    const on = index === at
    const surface = on ? BG.selected : BG.sheet
    const row = { x: rect.x, y, columns: rect.columns, rows: 1 }
    fill(ctx, row, s.style(surface, TONE.fg))
    if (on) {
      put(ctx, rect.x, y, ctx.g.gutter, s.style(surface, TONE.accent), row)
    }
    put(ctx, rect.x + 2, y, clip(entry.label, rect.columns - 4), s.style(surface, entry.tone, on ? BOLD : 0), row)
    if (keys && entry.key) {
      putRight(ctx, rect.x + rect.columns - 1, y, entry.key, s.style(surface, TONE.tertiary), row)
    }
    hit(ui.touch, rect.x, y, rect.columns, 1, "menu.row", index)
  }
}

function menuKeys(ctx: Ctx, key: Key, list: readonly MenuItem[]) {
  const menu = ctx.ui.menu
  if (key.name === "escape") {
    act.close(ctx)
    return true
  }
  if (key.name === "up" || (key.name === "char" && key.text === "k" && !key.ctrl)) {
    menu.index = (menu.index - 1 + list.length) % Math.max(1, list.length)
    return true
  }
  if (key.name === "down" || key.name === "tab" || (key.name === "char" && key.text === "j" && !key.ctrl)) {
    menu.index = (menu.index + 1) % Math.max(1, list.length)
    return true
  }
  if (key.name === "home") {
    menu.index = 0
    return true
  }
  if (key.name === "end") {
    menu.index = Math.max(0, list.length - 1)
    return true
  }
  if (key.name === "enter" || (key.name === "char" && key.text === " ")) {
    runAt(ctx, list, menu.index)
    return true
  }
  return true
}

function runAt(ctx: Ctx, list: readonly MenuItem[], index: number) {
  const entry = list[index]
  if (!entry) {
    return
  }
  ctx.ui.menu.index = 0
  act.close(ctx)
  entry.run(ctx)
  ctx.redraw()
}

/** Emoji a row of the grid holds as last drawn: what Up and Down move by. */
let emojiPerRow = 6

const EMOJI_SHEET: SheetOptions = { placement: "auto", scrim: "none" }

const emojiDialog: Dialog = {
  title: "Emoji",
  columns: MENU_COLUMNS,
  // As many rows as the grid takes at the sheet's width: no empty rows under the last emoji.
  rows: (ctx) => Math.ceil(EMOJI.length / Math.max(1, Math.floor((sheetBody(ctx, MENU_COLUMNS, EMOJI_SHEET) - 2) / 5))),
  sheet: EMOJI_SHEET,
  sheetFor: anchorOf,
  draw(ctx, rect) {
    const { s, ui } = ctx
    const perRow = Math.max(1, Math.floor((rect.columns - 2) / 5))
    emojiPerRow = perRow
    const menu = ui.menu
    menu.index = Math.max(0, Math.min(EMOJI.length - 1, menu.index))
    for (let index = 0; index < EMOJI.length; index++) {
      const x = rect.x + 1 + (index % perRow) * 5
      const y = rect.y + Math.floor(index / perRow)
      if (y >= rect.y + rect.rows) {
        break
      }
      const on = index === menu.index
      capsule(ctx, x, y, ` ${EMOJI[index]} `, { fill: on ? BG.chipOn : BG.sheet, tone: TONE.fg, on: BG.sheet }, rect)
      hit(ui.touch, x, y, 5, 1, "menu.emoji", index)
    }
    void s
  },
  keys(ctx, key) {
    const menu = ctx.ui.menu
    const perRow = emojiPerRow
    if (key.name === "escape") {
      act.close(ctx)
      return true
    }
    if (key.name === "left") menu.index = Math.max(0, menu.index - 1)
    else if (key.name === "right") menu.index = Math.min(EMOJI.length - 1, menu.index + 1)
    else if (key.name === "up") menu.index = Math.max(0, menu.index - perRow)
    else if (key.name === "down") menu.index = Math.min(EMOJI.length - 1, menu.index + perRow)
    else if (key.name === "enter") insertEmoji(ctx, EMOJI[menu.index]!)
    return true
  },
  items: () => EMOJI.map((emoji, index) => ({ value: String(index), label: emoji })),
}

registerDialog("context", menuDialog("Message", contextItems))
registerDialog("chatMenu", menuDialog("Chat", chatItems))
registerDialog("accounts", menuDialog("Accounts", accountItems))
registerDialog("emoji", emojiDialog)

onAct("menu.", (ctx, target) => {
  const kind = ctx.client.state.modal ?? ""
  if (target.act === "menu.emoji") {
    insertEmoji(ctx, EMOJI[target.arg] ?? "")
    return
  }
  const list = kind === "context" ? contextItems(ctx) : kind === "chatMenu" ? chatItems(ctx) : kind === "accounts" ? accountItems(ctx) : []
  runAt(ctx, list, target.arg)
})

/** Opens a menu on its first row, hanging from the control it was opened from, if any. */
function openMenu(ctx: Ctx, kind: "context" | "chatMenu" | "accounts" | "emoji", from: Rect | null = null) {
  const menu = ctx.ui.menu
  menu.index = 0
  menu.anchor = from ? { x: from.x, y: from.y, columns: from.columns, rows: from.rows } : null
  act.open(ctx, kind)
}

export { accountItems, chatItems, contextItems, EMOJI, openMenu }
export type { MenuItem }
