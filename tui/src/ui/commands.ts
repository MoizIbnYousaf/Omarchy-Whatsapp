import { features, stateReason, unavailableReason, type Feature, type FeatureContext } from "../core/features.ts"
import { chatKey, type Chat, type ChatView, type Focus, type Modal } from "../core/model.ts"
import { bindings } from "../core/shortcuts.ts"
import type { Ctx } from "./ctx.ts"
import { adopt, createEditor } from "./editor.ts"
import { imageModeOf, viewable } from "./images.ts"
import { emptyFeature, TABS, type Tab } from "./state.ts"
import { isHidden, stepCursor } from "./timeline.ts"

// What keys, the palette and the mouse do, as named operations on the Client
// and the view state. Every write still goes through the Client's own review.

export function focusTo(ctx: Ctx, focus: Focus) {
  const state = ctx.client.state
  if (focus === "compose" && !state.selected) focus = "chats"
  if ((focus === "messages" || focus === "find") && !state.selected) focus = "chats"
  ctx.client.set({ focus })
  ctx.redraw()
}

export function open(ctx: Ctx, modal: Modal) {
  const { ui, client } = ctx
  ui.list = { index: 0, offset: 0, modal }
  ui.field = createEditor()
  client.openModal(modal)
  ctx.redraw()
}

/**
 * Opens the attachment of the message at `index`: the one door every tap, key and menu goes
 * through, so the media viewer can take over from the details dialog in one place.
 */
export function openMedia(ctx: Ctx, index: number) {
  const { client } = ctx
  if (index >= 0 && index < client.state.messages.length && index !== client.state.selectedMessage) client.set({ selectedMessage: index })
  // A picture on this computer opens in the viewer wherever pictures draw; anything else, and
  // every picture where they don't, opens its details.
  const message = client.state.messages[index]
  if (message && imageModeOf(ctx) !== "off" && viewable(ctx, message)) {
    // The viewer finds the picture by its id; -2 tells it it was just opened.
    const viewer = ctx.ui.viewer
    viewer.id = message.id
    viewer.index = -1
    viewer.from = -2
    viewer.slide.set(0)
    viewer.bars.set(1)
    open(ctx, "viewer")
    return
  }
  open(ctx, "media")
}

export function close(ctx: Ctx) {
  ctx.client.closeModal()
  ctx.ui.list = { index: 0, offset: 0, modal: ctx.client.state.modal ?? "" }
  ctx.redraw()
}

export function featureContext(ctx: Ctx): FeatureContext {
  const state = ctx.client.state
  const message = ctx.client.message()
  const selected = ctx.client.selectedMessages()
  return {
    account: state.selected?.account || state.account || state.accounts[0]?.account || state.chats[0]?.account || "",
    ...(state.selected ? { chat: { ...state.selected } } : {}),
    ...(message ? { message: { ...message } } : {}),
    ...(selected.length ? { messages: selected.map((item) => ({ ...item })) } : {}),
  }
}

/** Opens the action panel, on a feature's first step when one is named. */
export function openFeatures(ctx: Ctx, id = "") {
  const fsm = emptyFeature()
  fsm.context = featureContext(ctx)
  ctx.ui.panels.feature = fsm
  open(ctx, "features")
  if (id) {
    const feature = features.find((item) => item.id === id)
    fsm.origin = "direct"
    if (feature) chooseFeature(ctx, feature)
  }
}

export function chooseFeature(ctx: Ctx, feature: Feature) {
  const fsm = ctx.ui.panels.feature
  const reason = unavailableReason(feature, fsm.context ?? featureContext(ctx)) || stateReason(feature, fsm.context ?? featureContext(ctx))
  if (reason) {
    fsm.error = `${feature.title} ${reason}.`
    ctx.redraw()
    return
  }
  fsm.feature = feature
  fsm.values = {}
  fsm.step = 0
  fsm.error = ""
  fsm.result = null
  fsm.review = !feature.fields?.length
  ctx.ui.field = createEditor(defaultValue(feature, 0))
  ctx.redraw()
}

export function defaultValue(feature: Feature, step: number) {
  const field = feature.fields?.[step]
  if (!field) return ""
  if (field.type === "boolean") return "no"
  return field.choices?.[0] ?? ""
}

export function setView(ctx: Ctx, view: Tab | ChatView) {
  ctx.client.set({ chatView: view as ChatView })
  ctx.ui.rail.offset = 0
  ctx.redraw()
}

/** The next or previous view tab; it stops at the ends instead of wrapping around. */
export function cycleView(ctx: Ctx, step: number) {
  const at = Math.max(0, TABS.findIndex((tab) => tab.id === ctx.client.state.chatView))
  const next = TABS[Math.max(0, Math.min(TABS.length - 1, at + step))]!
  if (next.id !== ctx.client.state.chatView) setView(ctx, next.id)
}

/** Opens a chat: the composer gets the keys, as in WhatsApp. */
export async function openChat(ctx: Ctx, chat: Chat, focus: Focus = "compose") {
  const { ui, client } = ctx
  const key = chatKey(chat)
  ui.rail.cursor = key
  ui.timeline.chat = key
  toLatest(ctx)
  ui.find = { open: false, value: "", hits: [], at: 0, submitted: false, timer: null }
  const choosing = client.choose(chat)
  client.set({ focus })
  ctx.redraw()
  await choosing
  // The history arrived: the chat still opens on its newest message, unless the
  // user scrolled it themselves while it loaded.
  if (ui.timeline.chat === key && ui.timeline.offset === 0) toLatest(ctx)
  ctx.redraw()
}

/** Follows the newest message: no scroll offset, no coasting fling, no stale anchor. */
function toLatest(ctx: Ctx) {
  const { ui } = ctx
  ui.timeline.follow = true
  ui.timeline.offset = 0
  ui.timeline.cursorId = ""
  ui.timeline.anchorId = ""
  ui.timeline.cursorTop = false
  ui.anchor.id = ""
  ui.anchor.row = 0
  const touch = ui.touch
  if (touch.flingKind === "timeline") {
    touch.fling.set(0)
    touch.flingKind = ""
    touch.flingDone = 0
  }
}

/** Moves the message cursor, loading older history at the top. */
export function moveCursor(ctx: Ctx, step: number) {
  const { client, ui } = ctx
  const messages = client.state.messages
  if (!messages.length) return
  const from = client.state.selectedMessage < 0 ? messages.length - 1 : client.state.selectedMessage
  const next = stepCursor(messages, from, step)
  if (next === from && step < 0 && client.state.hasMore && !client.state.loading) void loadOlder(ctx)
  client.set({ selectedMessage: next })
  ui.timeline.follow = next === lastVisible(ctx)
  ctx.redraw()
}

export function lastVisible(ctx: Ctx) {
  const messages = ctx.client.state.messages
  let at = messages.length - 1
  while (at > 0 && isHidden(messages, at)) at--
  return at
}

export async function loadOlder(ctx: Ctx) {
  const { client } = ctx
  if (!client.state.hasMore || client.state.loading) return
  const before = client.state.messages.length
  await client.loadMessages(true)
  if (client.state.messages.length > before) client.notice(`Loaded ${client.state.messages.length - before} older messages`)
  ctx.redraw()
}

export function jumpTo(ctx: Ctx, index: number) {
  const { client, ui } = ctx
  const messages = client.state.messages
  if (index < 0 || index >= messages.length) return
  let at = index
  while (at > 0 && isHidden(messages, at)) at--
  client.set({ selectedMessage: at })
  ui.timeline.follow = at === lastVisible(ctx)
  ui.timeline.flashId = messages[at]!.id
  ui.timeline.flash.set(1)
  ui.timeline.flash.to(0)
  ctx.redraw()
}

export function first(ctx: Ctx) {
  const messages = ctx.client.state.messages
  if (messages.length) jumpTo(ctx, 0)
}

export function last(ctx: Ctx) {
  const { client, ui } = ctx
  if (!client.state.messages.length) return
  client.set({ selectedMessage: lastVisible(ctx) })
  ui.timeline.follow = true
  ui.timeline.offset = 0
  ctx.redraw()
}

/** Opens or closes the chat's details; closed by hand on a wide screen, they stay closed there. */
export function toggleDrawer(ctx: Ctx) {
  const { ui } = ctx
  if (!ctx.client.state.selected) return
  setDetails(ctx, !ui.drawer.open)
}

export function setDetails(ctx: Ctx, open: boolean) {
  const { ui } = ctx
  if (ui.drawer.open === open) return
  ui.drawer.open = open
  ui.details.auto = false
  // Closed by hand, they stay closed until opened by hand; opened by hand, they open by themselves again.
  ui.details.dismissed = !open
  if (ui.prefs.reduceMotion) ui.drawer.x.set(open ? 1 : 0)
  else ui.drawer.x.to(open ? 1 : 0)
  ctx.redraw()
}

/** Hides the chat list beside the conversation, as Ctrl+B does; shows it again. */
export function toggleRail(ctx: Ctx) {
  const state = ctx.client.state
  ctx.client.set({ sidebar: !state.sidebar, ...(state.sidebar && (state.focus === "chats" || state.focus === "search") && state.selected ? { focus: "compose" as Focus } : {}) })
  ctx.redraw()
}

/** The newest attachment in the open chat, for the header's media button; -1 when there is none. */
export function newestMedia(ctx: Ctx) {
  const messages = ctx.client.state.messages
  for (let at = messages.length - 1; at >= 0; at--) {
    const message = messages[at]!
    if (message.media_type && !message.revoked) return at
  }
  return -1
}

/** The chat after or before the open one that has unread messages or a mention. */
export async function nextChat(ctx: Ctx, step: number, test: (chat: Chat) => boolean) {
  const chats = ctx.client.filteredChats()
  if (!chats.length) return
  const current = ctx.client.state.selected ? chats.findIndex((chat) => chatKey(chat) === chatKey(ctx.client.state.selected!)) : -1
  for (let offset = 1; offset <= chats.length; offset++) {
    const chat = chats[(current + step * offset + chats.length * 2) % chats.length]!
    if (test(chat)) return openChat(ctx, chat, "messages")
  }
  ctx.client.notice("No other chat matches.")
}

/** Starts the composer on a fresh draft for an action that needs it, from the message cursor. */
export function reply(ctx: Ctx) {
  if (!ctx.client.message()) return
  ctx.client.action("reply")
  ctx.redraw()
}

export function edit(ctx: Ctx) {
  const message = ctx.client.message()
  if (!message) return
  if (!message.from_me || message.media_type || message.revoked) {
    ctx.client.notice("Only your own text messages can be edited.", true)
    return
  }
  ctx.client.action("edit")
  const chat = ctx.client.state.selected
  if (chat) {
    const editor = ctx.ui.composers.get(chatKey(chat))
    if (editor) adopt(editor, ctx.client.state.draft.text)
  }
  ctx.redraw()
}

/** Keys of an action as the user sees them: the first binding, or "". */
export function keyOf(ctx: Ctx, id: string) {
  return bindings(id, ctx.client.state.shortcuts, ctx.client.state.enterSends)[0] ?? ""
}

export async function copyCurrent(ctx: Ctx) {
  await ctx.client.copy()
  ctx.redraw()
}

/** Selects the whole draft: Ctrl+Shift+A, or the palette. */
export function selectAllComposer(ctx: Ctx) {
  const chat = ctx.client.state.selected
  if (!chat) return
  const editor = ctx.ui.composers.get(chatKey(chat))
  if (!editor) return
  editor.anchor = 0
  editor.cursor = editor.value.length
  focusTo(ctx, "compose")
}

/** Back to the previous view, or to All, as a toggle: what u and Ctrl+U do. */
let viewBeforeUnread: ChatView = "all"
export function toggleUnread(ctx: Ctx) {
  const view = ctx.client.state.chatView
  if (view === "unread") setView(ctx, viewBeforeUnread === "unread" ? "all" : viewBeforeUnread)
  else {
    viewBeforeUnread = view
    setView(ctx, "unread")
  }
}

/** Clipboard text for the terminal's own OSC 52, when wl-copy is missing. */
export function osc52(ctx: Ctx) {
  return (text: string) => ctx.frame.copy(text)
}
