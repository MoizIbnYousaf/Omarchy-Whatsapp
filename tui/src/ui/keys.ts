import type { Key } from "tui"
import { apply as applyFormat } from "../../shared/FormatModel.js"
import { chatKey } from "../core/model.ts"
import { editorKey, effectiveAliases, matches, type Alias } from "../core/shortcuts.ts"
import * as act from "./commands.ts"
import { unreadIndex } from "./timeline.ts"
import { openMenu } from "./menus.ts"
import { syncComposer, openFind, openFinder, openReact, pasteClipboard, requestQuit } from "./dialogs.ts"
import type { Ctx } from "./ctx.ts"
import { edit as editText, insert, remove, replaceAll, selection } from "./editor.ts"
import { composerFor } from "./state.ts"
import { railChats, railCursor } from "./rail.ts"
import { lastVisible } from "./commands.ts"
import { slashKeys } from "./slash.ts"
import { findKeys, stepFind } from "./find.ts"

// Keys by where the focus is: the chat rail, the timeline, the composer and
// the find bar, then the app's window keys for whatever none of them took.
// Bindings come from the shared catalog and the user's saved overrides.

const plain = (key: Key) => !key.ctrl && !key.alt
const char = (key: Key, text: string) => key.name === "char" && plain(key) && key.text === text

function is(ctx: Ctx, id: string, key: Key) {
  const state = ctx.client.state
  return matches(id, key, state.shortcuts, state.enterSends)
}

/** A vim-style alias, maybe two keys long; "pending" while its first key waits for a second. */
function alias(ctx: Ctx, key: Key, where: "rail" | "timeline"): string | "pending" | null {
  const { ui } = ctx
  // Shift with a letter is the capital, whatever the terminal reported.
  const typed = key.name === "char" && plain(key) ? (key.shift && /^[a-z]$/.test(key.text) ? key.text.toUpperCase() : key.text) : ""
  if (!typed) {
    ui.chord.pending = ""
    return null
  }
  const now = ui.timers.now()
  const pending = ui.chord.pending && now - ui.chord.at < 800 ? ui.chord.pending : ""
  const state = ctx.client.state
  const fits = (item: Alias) => item.context === where || item.context === "panes" || item.context === "normal"
  const active = effectiveAliases(state.shortcuts, state.enterSends).active.filter(fits)
  const resolve = (candidate: string) => {
    const exact = active.find((item) => item.keys === candidate)
    const longer = active.some((item) => item.keys.startsWith(candidate + " "))
    if (longer && !exact) {
      ui.chord = { pending: candidate, at: now }
      if (ui.timers) ui.timers.setTimeout(() => ctx.redraw(), 820)
      return "pending" as const
    }
    return exact ? exact.action : null
  }
  ui.chord.pending = ""
  if (pending) {
    const result = resolve(pending + " " + typed)
    if (result) return result
  }
  return resolve(typed)
}

/** Aliases that mean the same in the rail and the timeline. */
function sharedAlias(ctx: Ctx, action: string) {
  switch (action) {
    case "nextUnread":
      void act.nextChat(ctx, 1, (chat) => chat.unread > 0)
      return true
    case "previousUnread":
      void act.nextChat(ctx, -1, (chat) => chat.unread > 0)
      return true
    case "nextMention":
      void act.nextChat(ctx, 1, (chat) => chat.mentioned === true)
      return true
    case "drawer":
      act.toggleDrawer(ctx)
      return true
    case "help":
      act.open(ctx, "help")
      return true
    case "palette":
      act.open(ctx, "commands")
      return true
  }
  return false
}

// The rail.

function moveRail(ctx: Ctx, to: number) {
  const chats = railChats(ctx)
  if (!chats.length) return
  const index = Math.max(0, Math.min(chats.length - 1, to))
  const chat = chats[index]!
  ctx.ui.rail.cursor = chatKey(chat)
  ctx.ui.rail.free = false
  // A short pause on a chat loads its history ahead of opening it.
  const { ui } = ctx
  if (ui.rail.prefetchTimer) ui.timers.clearTimeout(ui.rail.prefetchTimer)
  ui.rail.prefetchTimer = ui.timers.setTimeout(() => {
    ui.rail.prefetchTimer = null
    void ctx.client.prefetch(chat)
  }, 150)
  ctx.redraw()
}

function searchKeys(ctx: Ctx, key: Key) {
  const { client } = ctx
  const query = client.state.query
  if (key.name === "escape") {
    client.set({ query: "", focus: "chats" })
    return true
  }
  if (key.name === "enter" || key.name === "down" || key.name === "tab") {
    client.set({ focus: "chats" })
    if (key.name === "enter") {
      const chats = railChats(ctx)
      const chat = chats[railCursor(ctx, chats)]
      if (chat) void act.openChat(ctx, chat)
    }
    return key.name !== "tab"
  }
  if (key.name === "paste") {
    client.set({ query: (query + key.text.replace(/\s+/g, " ")).slice(0, 120) })
    ctx.ui.rail.offset = 0
    return true
  }
  if (key.name === "backspace") {
    client.set({ query: Array.from(query).slice(0, -1).join(""), ...(query ? {} : { focus: "chats" }) })
    return true
  }
  if (key.ctrl && key.name === "char" && (key.text === "w" || key.text === "u")) {
    client.set({ query: key.text === "w" ? query.replace(/\S+\s*$/, "") : "" })
    return true
  }
  if (key.name === "char" && plain(key)) {
    client.set({ query: (query + key.text).slice(0, 120) })
    ctx.ui.rail.cursor = ""
    ctx.ui.rail.offset = 0
    return true
  }
  return false
}

export function railKeys(ctx: Ctx, key: Key): boolean {
  const { client } = ctx
  if (client.state.focus === "search") return searchKeys(ctx, key)
  const chats = railChats(ctx)
  const cursor = railCursor(ctx, chats)
  if (is(ctx, "next", key) || (char(key, "j"))) return moveRail(ctx, cursor + 1), true
  if (is(ctx, "previous", key) || char(key, "k")) return moveRail(ctx, cursor - 1), true
  if (is(ctx, "pageDown", key)) return moveRail(ctx, cursor + Math.max(1, Math.floor(ctx.layout.rail ? ctx.layout.rail.rows / ctx.ui.rail.railRows : 5) - 1)), true
  if (is(ctx, "pageUp", key)) return moveRail(ctx, cursor - Math.max(1, Math.floor(ctx.layout.rail ? ctx.layout.rail.rows / ctx.ui.rail.railRows : 5) - 1)), true
  if (key.name === "home") return moveRail(ctx, 0), true
  if (key.name === "end") return moveRail(ctx, chats.length - 1), true
  if (is(ctx, "openChat", key)) {
    const chat = chats[cursor]
    if (chat) void act.openChat(ctx, chat)
    return true
  }
  // Typing a letter searches, as in WhatsApp: only j, k, g and G move instead, and c writes. A chord already
  // started (g i, ] u) takes its second key.
  const chordOpen = ctx.ui.chord.pending && ctx.ui.timers.now() - ctx.ui.chord.at < 800
  if (key.name === "char" && plain(key) && /^\p{L}$/u.test(key.text) && !/^[jkgGc]$/.test(key.text) && !chordOpen) {
    ctx.ui.chord.pending = ""
    client.set({ focus: "search", query: key.text })
    ctx.ui.rail.cursor = ""
    ctx.ui.rail.offset = 0
    return true
  }
  if (key.name === "paste") {
    client.set({ focus: "search", query: key.text.replace(/\s+/g, " ").trim().slice(0, 120) })
    ctx.ui.rail.cursor = ""
    ctx.ui.rail.offset = 0
    return true
  }
  if (is(ctx, "compose", key)) {
    const chat = chats[cursor]
    if (chat) void act.openChat(ctx, chat, "compose")
    return true
  }
  if (is(ctx, "search", key)) {
    client.set({ focus: "search" })
    return true
  }
  if (is(ctx, "back", key)) {
    // Esc clears what narrows the list; with nothing to clear it does nothing.
    if (client.state.query) client.set({ query: "" })
    else if (client.state.chatView !== "all") act.setView(ctx, "all")
    return true
  }
  if (is(ctx, "panelNext", key) || (key.name === "tab" && !key.shift && !key.ctrl && !key.alt)) {
    // Tab from the list goes to the chat's composer, at once: the chat under the cursor opens
    // on its newest message, ready to write, as a tap on it does.
    const chat = chats[cursor]
    if (chat && (!client.state.selected || chatKey(chat) !== chatKey(client.state.selected))) void act.openChat(ctx, chat, "compose")
    else if (client.state.selected) act.focusTo(ctx, "compose")
    return true
  }
  if (key.shift && (key.name === "left" || key.name === "right")) return act.cycleView(ctx, key.name === "right" ? 1 : -1), true
  // Left is already as far left as it goes.
  if (is(ctx, "panelPrevious", key)) return true
  if (is(ctx, "dropdownRefresh", key)) return void ctx.client.refresh(), true
  if (is(ctx, "dropdownCompose", key)) {
    const chat = chats[cursor]
    if (chat) void act.openChat(ctx, chat, "compose")
    return true
  }
  if (is(ctx, "expand", key)) return client.native("Open the full native app. Your terminal draft stays here."), true
  const action = alias(ctx, key, "rail")
  if (action === "pending") return true
  if (action) {
    switch (action) {
      case "first":
        return moveRail(ctx, 0), true
      case "last":
        return moveRail(ctx, chats.length - 1), true
      case "tabNext":
        return act.cycleView(ctx, 1), true
      case "tabPrevious":
        return act.cycleView(ctx, -1), true
      default:
        if (sharedAlias(ctx, action)) return true
    }
  }
  return false
}

// The timeline.

export function timelineKeys(ctx: Ctx, key: Key): boolean {
  const { client, ui } = ctx
  const state = client.state
  const page = Math.max(1, Math.floor(ui.timeline.rows / 3))
  if (is(ctx, "next", key) || char(key, "j")) return act.moveCursor(ctx, 1), true
  if (is(ctx, "previous", key) || char(key, "k")) return act.moveCursor(ctx, -1), true
  if (is(ctx, "pageDown", key)) return act.moveCursor(ctx, page), true
  if (is(ctx, "pageUp", key)) {
    if (state.selectedMessage <= 0 || ui.timeline.offset >= ui.timeline.total - ui.timeline.rows) void act.loadOlder(ctx)
    act.moveCursor(ctx, -page)
    return true
  }
  if (key.name === "home") return act.first(ctx), void act.loadOlder(ctx), true
  if (key.name === "end") return act.last(ctx), true
  if (is(ctx, "openChat", key) || key.name === "f2") {
    if (client.message()) act.open(ctx, "actions")
    return true
  }
  if (is(ctx, "openMedia", key)) {
    if (client.message()?.media_type) act.openMedia(ctx, state.selectedMessage)
    else client.toggleSelection()
    return true
  }
  if (is(ctx, "reply", key)) return act.reply(ctx), true
  // u: up to the first unread message, while the divider is in the loaded history.
  if (char(key, "u") && unreadIndex(ctx) >= 0) return act.jumpTo(ctx, unreadIndex(ctx)), true
  if (is(ctx, "compose", key)) return act.focusTo(ctx, "compose"), true
  if (is(ctx, "search", key)) return openFind(ctx), true
  if (is(ctx, "back", key)) {
    if (ui.find.hits.length || ui.find.value) ui.find = { open: false, value: "", hits: [], at: 0, submitted: false, timer: null }
    else if (state.selectedIds.length) client.set({ selectedIds: [] })
    else if (ui.drawer.open) act.toggleDrawer(ctx)
    else if (state.searchMessages || state.messageKind) {
      client.set({ searchMessages: "", messageKind: "" })
      void client.loadMessages()
    } else act.focusTo(ctx, ui.prefs.escapeTarget === "timeline" ? "compose" : "chats")
    return true
  }
  // A chord already started (g i, g q) takes its second key.
  const chordOpen = !!ui.chord.pending && ui.timers.now() - ui.chord.at < 800
  if (!chordOpen && (char(key, "v") || char(key, "x"))) return client.toggleSelection(), true
  // i and a write, as in vim's insert and append.
  if (!chordOpen && (char(key, "i") || char(key, "a"))) {
    ui.chord.pending = ""
    return act.focusTo(ctx, "compose"), true
  }
  if (is(ctx, "panelPrevious", key)) return act.focusTo(ctx, "chats"), true
  if (is(ctx, "panelNext", key)) return act.focusTo(ctx, "compose"), true
  const action = alias(ctx, key, "timeline")
  if (action === "pending") return true
  if (action) {
    const message = client.message()
    switch (action) {
      case "first":
        act.first(ctx)
        void act.loadOlder(ctx)
        return true
      case "last":
        return act.last(ctx), true
      case "halfPageUp":
        return act.moveCursor(ctx, -page), true
      case "halfPageDown":
        return act.moveCursor(ctx, page), true
      case "edit":
        return act.edit(ctx), true
      case "react":
        if (message) openReact(ctx)
        return true
      case "forward":
        if (message) client.forward()
        return true
      case "copy":
        return void act.copyCurrent(ctx), true
      case "star":
        if (message) act.openFeatures(ctx, message.starred ? "unstar" : "star")
        return true
      case "deleteForMe":
        if (message) act.openFeatures(ctx, "delete-me")
        return true
      case "openMedia":
        if (message?.media_type) act.openMedia(ctx, state.selectedMessage)
        return true
      case "nextHit":
      case "previousHit":
        return stepFind(ctx, action === "nextHit" ? -1 : 1), true
      case "unreadDivider": {
        const index = state.messages.findIndex((item) => item.id === state.unreadAnchor)
        if (index >= 0) act.jumpTo(ctx, index)
        else client.notice("No unread divider in this chat.")
        return true
      }
      case "jumpQuoted": {
        const index = message?.quoted_id ? state.messages.findIndex((item) => item.id === message.quoted_id) : -1
        if (index >= 0) act.jumpTo(ctx, index)
        else client.notice(message?.quoted_id ? "The quoted message is older than the loaded history." : "This message quotes nothing.")
        return true
      }
      default:
        if (sharedAlias(ctx, action)) return true
    }
  }
  return false
}

// The composer.

function formatSelection(ctx: Ctx, kind: string) {
  const chat = ctx.client.state.selected
  if (!chat) return
  const editor = composerFor(ctx.ui, chatKey(chat), ctx.client.state.draft.text)
  const range = selection(editor) ?? { start: editor.cursor, end: editor.cursor }
  const result = applyFormat(editor.value, range.start, range.end, kind)
  if (!result) return
  replaceAll(editor, result.text, ctx.now, { start: result.start, end: result.selectEnd })
  ctx.client.draft(editor.value)
}

/**
 * The draft to its review, or a / command run: what Enter does in the composer, and the send
 * button. Nothing is sent here; the review's own confirmation sends.
 */
export function submitComposer(ctx: Ctx) {
  const { client, ui } = ctx
  const state = client.state
  const chat = state.selected
  if (!chat || state.busy) return
  const editor = composerFor(ui, chatKey(chat), state.draft.text)
  if (editor.value !== state.draft.text) client.draft(editor.value)
  if (!state.keysReady && !editor.value.startsWith("/")) {
    client.notice("Keyboard settings are still loading; sending waits for them.", true)
    return
  }
  if (!editor.value.trim() && !state.draft.paths.length && !state.draft.voice) {
    client.notice("Nothing to send yet: type a message first.")
    return
  }
  void client.submit().then(() => {
    syncComposer(ctx)
    if (client.state.modal === "confirm") ui.list = { index: 0, offset: 0, modal: "confirm" }
    ctx.redraw()
  })
}

export function composerKeys(ctx: Ctx, key: Key): boolean {
  const { client, ui } = ctx
  const state = client.state
  const chat = state.selected
  if (!chat) return false
  const editor = composerFor(ui, chatKey(chat), state.draft.text)
  if (editor.value !== state.draft.text) syncComposer(ctx)
  // An Enter that waited for the rest of its read: more input came, so it was a newline.
  if (ui.pendingEnter) {
    ui.pendingEnter = false
    if (insert(editor, "\n", ctx.now)) client.draft(editor.value)
  }
  // The / command list, while the draft is a lone "/word": arrows choose, Tab completes.
  if (!key.ctrl && !key.alt && !key.shift && slashKeys(ctx, key.name, (text) => {
    replaceAll(editor, text, ctx.now, { start: text.length, end: text.length })
    client.draft(editor.value)
  })) return true
  const mode = editorKey(key, state.shortcuts, state.enterSends)
  // An Enter in the same read as a paste is part of what was pasted: a newline, never a send.
  if (mode === "pending" && ui.pastedRead) {
    if (insert(editor, "\n", ctx.now)) client.draft(editor.value)
    return true
  }
  if (mode === "pending") {
    ui.pendingEnter = true
    // Keys of one read are handled in one go; this runs after the last of them.
    queueMicrotask(() => {
      if (!ui.pendingEnter) return
      ui.pendingEnter = false
      composerKeys(ctx, { ...key, alone: true })
      ctx.redraw()
    })
    return true
  }
  if (mode === "submit") return submitComposer(ctx), true
  if (mode === "newline") {
    if (insert(editor, "\n", ctx.now)) client.draft(editor.value)
    return true
  }
  if (key.name === "paste") {
    // Until this read is handled, an Enter after the paste is pasted text too.
    if (!ui.pastedRead) {
      ui.pastedRead = true
      queueMicrotask(() => {
        ui.pastedRead = false
      })
    }
    // Pasted text is text: it never sends, and control characters never reach the draft.
    const clean = key.text.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "")
    if (insert(editor, clean, ctx.now)) client.draft(editor.value)
    return true
  }
  if (is(ctx, "paste", key)) return pasteClipboard(ctx), true
  if (key.name === "f5") return void client.mentionMembers().then(() => ctx.redraw()), true
  if (is(ctx, "bold", key)) return formatSelection(ctx, "bold"), true
  if (is(ctx, "italic", key) || (key.alt && key.name === "char" && key.text === "i")) return formatSelection(ctx, "italic"), true
  if (is(ctx, "strike", key)) return formatSelection(ctx, "strike"), true
  if (is(ctx, "mono", key) || (key.alt && key.name === "char" && key.text === "m")) return formatSelection(ctx, "mono"), true
  if (key.name === "escape") {
    if (selection(editor)) {
      editor.anchor = -1
      return true
    }
    if (state.draft.reply || state.draft.edit) {
      const wasEdit = !!state.draft.edit
      client.set({ draft: { ...state.draft, reply: undefined, edit: undefined, ...(wasEdit ? { text: "" } : {}) } })
      if (wasEdit) syncComposer(ctx)
      return true
    }
    act.focusTo(ctx, "messages")
    return true
  }
  if (char(key, "@") && (chat.kind === "group" || chat.jid.endsWith("@g.us")) && !state.draft.paths.length && !state.draft.voice && !state.draft.edit && (editor.value === "" || /\s$/.test(editor.value.slice(0, editor.cursor)))) {
    void client.mentionMembers().then(() => ctx.redraw())
    ui.list = { index: 0, offset: 0, modal: "mentions" }
    return true
  }
  const columns = Math.max(1, (ctx.layout.composer?.columns ?? 40) - 4)
  const before = editor.value
  const result = editText(editor, key, columns, ctx.now)
  if (result.copy !== undefined) {
    const cut = result.cut
    void client.copySelection(result.copy).then((copied) => {
      // Cut removes the text only once the clipboard has it, and only if it hasn't changed since.
      if (copied && cut && editor.value === cut.value) {
        remove(editor, cut.start, cut.end, ctx.now)
        client.draft(editor.value)
      }
      ctx.redraw()
    })
  }
  if (editor.value !== before) client.draft(editor.value)
  if (result.handled) return true
  if (result.edge === "up") {
    if (!editor.value) {
      // Up in an empty composer edits the last message you sent, as in WhatsApp desktop.
      const own = [...state.messages].reverse().find((message) => message.from_me && !message.media_type && !message.revoked)
      if (own) {
        client.set({ selectedMessage: state.messages.indexOf(own) })
        act.edit(ctx)
        return true
      }
    }
    act.focusTo(ctx, "messages")
    return true
  }
  if (result.edge === "down") return true
  // Ctrl+C with nothing selected falls through to quitting.
  return false
}

// The window: whatever no pane took.

export function globalKeys(ctx: Ctx, key: Key): boolean {
  const { client, ui } = ctx
  const state = client.state
  if (is(ctx, "quit", key) || (key.ctrl && key.name === "char" && key.text === "c")) return requestQuit(ctx), true
  if (is(ctx, "switchChat", key)) return openFinder(ctx, false), true
  if (is(ctx, "newChat", key)) return openFinder(ctx, true), true
  if (is(ctx, "find", key)) return openFind(ctx), true
  if ((key.ctrl && key.shift && key.name === "char" && key.text.toLowerCase() === "f") || key.name === "f3") return act.open(ctx, "globalSearch"), true
  if (is(ctx, "sidebar", key)) {
    if (ctx.layout.narrow) act.focusTo(ctx, state.focus === "chats" || state.focus === "search" ? "messages" : "chats")
    else client.set({ sidebar: !state.sidebar, ...(state.sidebar && (state.focus === "chats" || state.focus === "search") ? { focus: state.selected ? "messages" as const : "chats" as const } : {}) })
    return true
  }
  for (let index = 1; index <= 9; index++) {
    if (is(ctx, `chat${index}`, key)) {
      const chat = railChats(ctx)[index - 1]
      if (chat) void act.openChat(ctx, chat)
      return true
    }
  }
  if (is(ctx, "documents", key) || is(ctx, "photos", key)) {
    if (state.selected) act.open(ctx, "attach")
    else client.notice("Choose a chat first.", true)
    return true
  }
  if (is(ctx, "record", key)) return void client.startRecording().then(() => ctx.redraw()), true
  if (is(ctx, "panePrevious", key) || is(ctx, "paneUp", key)) return act.focusTo(ctx, state.focus === "compose" ? "messages" : "chats"), true
  if (is(ctx, "paneNext", key) || is(ctx, "paneDown", key)) return act.focusTo(ctx, state.focus === "chats" || state.focus === "search" ? "messages" : "compose"), true
  if (key.ctrl && key.name === "char" && key.text === "p") return act.open(ctx, "commands"), true
  if (key.ctrl && !key.shift && key.name === "char" && key.text === "g") return client.cycleAccount(), true
  if (key.ctrl && !key.shift && key.name === "char" && key.text === "u") return act.toggleUnread(ctx), true
  if (key.ctrl && key.shift && key.name === "char" && key.text.toLowerCase() === "a") return act.selectAllComposer(ctx), true
  if (key.name === "f1") return act.open(ctx, "help"), true
  if (key.name === "f4") return act.toggleDrawer(ctx), true
  if (key.name === "f5" || (key.ctrl && key.name === "char" && key.text === "r")) {
    void client.loadSettings()
    void client.refresh().then(() => client.notice("Refreshed local history"))
    return true
  }
  // F6: the message under the cursor's menu while the timeline has the keys, else every chat action.
  if (key.name === "f6") {
    if (state.focus === "messages" && client.message()) openMenu(ctx, "context")
    else act.openFeatures(ctx)
    return true
  }
  if (key.alt && (key.name === "up" || key.name === "down")) {
    void act.nextChat(ctx, key.name === "down" ? 1 : -1, () => true)
    return true
  }
  if (key.name === "escape") {
    if (ui.find.open) return findKeys(ctx, key)
    if (ui.drawer.open) return act.toggleDrawer(ctx), true
  }
  void lastVisible
  return false
}
