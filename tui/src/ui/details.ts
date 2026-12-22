import { widthOf, type Rect } from "tui"
import { BOLD } from "../core/format.ts"
import { chatKey, grownFrom, type Chat, type Message } from "../core/model.ts"
import { clip, initials } from "../core/text.ts"
import { glyphKind } from "./cards.ts"
import * as act from "./commands.ts"
import { centred, fill, put, putRight, type Ctx } from "./ctx.ts"
import { openFind } from "./dialogs.ts"
import type { DetailsMode } from "./layout.ts"
import { onAct } from "./pointer.ts"
import { DISC, DISC_COLUMNS, DISC_ROWS, drawRoundRgb } from "./round.ts"
import { avatarTile, avatarTone, isGroupChat, roundedBlock } from "./shapes.ts"
import type { Glyphs } from "./glyphs.ts"
import { drawAvatar } from "./images.ts"
import { insert } from "./editor.ts"
import { BG, chipOver, TONE } from "./tokens.ts"
import { hit } from "./touch.ts"

// The chat's details, as the native app's side panel: its avatar large, its
// name and what it is, four actions, then its media, starred messages,
// members and identity. Beside the chat on a wide screen, a side sheet over
// it on a desktop one, the whole screen on one pane, where a swipe right or ‹
// closes it. It scrolls on its own; nothing in it writes without a review.

/** The details' scroll and what they show, kept per chat while it stays open. */
const view = { chat: "", offset: 0, rows: 0, height: 0, identity: false }

// What the loaded history holds, counted when it changes: media, links, documents, starred, and
// the newest of each kind for a tap to open.
const counts = { messages: null as readonly Message[] | null, media: 0, links: 0, docs: 0, starred: 0, newestMedia: -1, newestDoc: -1 }
const URL_LIKE = /\bhttps?:\/\/|\bwww\./i

/** Adds one message to the counts; `at` is its index, for the newest of each kind. */
function countOne(message: Message, at: number, newest: boolean) {
  if (message.starred) {
    counts.starred++
  }
  if (message.revoked) {
    return
  }
  if (message.media_type) {
    const kind = glyphKind(message)
    if (kind === "document") {
      counts.docs++
      if (newest || counts.newestDoc < 0) counts.newestDoc = at
    } else if (kind !== "voice") {
      counts.media++
      if (newest || counts.newestMedia < 0) counts.newestMedia = at
    }
  }
  if (message.text && URL_LIKE.test(message.text)) {
    counts.links++
  }
}

/** Whether every message of `previous` is in `messages`, `shift` places on: a star or an edit replaces one. */
function same(previous: readonly Message[], messages: readonly Message[], shift: number) {
  // The model knows when it only put an older page before: then nothing old changed.
  const grew = shift > 0 ? grownFrom(messages) : undefined
  if (grew && grew.from === previous && grew.before === shift) return true
  for (let at = 0; at < previous.length; at++) {
    if (messages[at + shift] !== previous[at]) {
      return false
    }
  }
  return true
}

/**
 * The counts of `messages`. An older page put before what was counted, or new messages after it,
 * counts only what was added: on a 50,000-message chat a page costs its own messages, not the chat.
 */
function mediaOf(messages: readonly Message[]) {
  const previous = counts.messages
  if (previous === messages) {
    return counts
  }
  counts.messages = messages
  const added = previous ? messages.length - previous.length : 0
  if (previous && previous.length > 0 && added > 0) {
    const last = previous.length - 1
    if (messages[added] === previous[0] && messages[messages.length - 1] === previous[last] && same(previous, messages, added)) {
      // Older messages before: the old indices move up by what was added.
      if (counts.newestDoc >= 0) counts.newestDoc += added
      if (counts.newestMedia >= 0) counts.newestMedia += added
      for (let at = added - 1; at >= 0; at--) countOne(messages[at]!, at, false)
      return counts
    }
    if (messages[0] === previous[0] && messages[last] === previous[last] && same(previous, messages, 0)) {
      // Newer messages after: they are the newest of their kinds.
      for (let at = previous.length; at < messages.length; at++) countOne(messages[at]!, at, true)
      return counts
    }
  }
  counts.media = 0
  counts.links = 0
  counts.docs = 0
  counts.starred = 0
  counts.newestMedia = -1
  counts.newestDoc = -1
  for (let at = messages.length - 1; at >= 0; at--) {
    countOne(messages[at]!, at, false)
  }
  return counts
}

/** Moves the details' content `step` rows: positive scrolls down. */
function scrollDetails(ctx: Ctx, step: number) {
  view.offset = Math.max(0, Math.min(Math.max(0, view.height - view.rows), view.offset + step))
  ctx.redraw()
}

function subtitleOf(chat: Chat) {
  if (isGroupChat(chat)) {
    return chat.members ? `Group · ${chat.members} members` : "Group"
  }
  return chat.phone || chat.jid.split("@")[0] || ""
}

/** The native panel's actions: icon over label, as tiles. */
interface ActionTile {
  does: string
  icon: (g: Glyphs, chat: Chat) => string
  label: (chat: Chat) => string
}

const ACTIONS: readonly ActionTile[] = [
  { does: "mute", icon: (g) => g.muted, label: (chat) => (chat.muted ? "Unmute" : "Mute") },
  { does: "pin", icon: (g) => g.pinned, label: (chat) => (chat.pinned ? "Unpin" : "Pin") },
  { does: "unread", icon: (g) => g.unheard, label: (chat) => (chat.unread ? "Read" : "Unread") },
  { does: "search", icon: (g) => g.search, label: () => "Search" },
  { does: "export", icon: (g) => g.save, label: () => "Export" },
]

/** The three count tiles: media, links and documents. */
const COUNTS = [
  { does: "media", label: "Media", icon: (g: Glyphs) => g.imageTile },
  { does: "links", label: "Links", icon: (g: Glyphs) => g.arrow },
  { does: "docs", label: "Docs", icon: (g: Glyphs) => g.document },
] as const

// The panel's text, built when the chat, its history or the width changes: frames reuse it.
const text = { chat: null as Chat | null, messages: null as readonly Message[] | null, inner: 0, identity: false, name: "", sub: "", account: "", starred: "", members: "", jid: "", accountLine: "", countText: ["", "", ""] }

function textFor(ctx: Ctx, chat: Chat, inner: number) {
  const messages = ctx.client.state.messages
  if (text.chat === chat && text.messages === messages && text.inner === inner) {
    return text
  }
  const client = ctx.client
  const media = mediaOf(messages)
  text.chat = chat
  text.messages = messages
  text.inner = inner
  text.name = clip(chat.name || chat.jid, inner)
  text.sub = clip(subtitleOf(chat), inner)
  text.account = chat.account_label || client.state.accounts.length > 1 ? clip(chat.account_label || chat.account, inner) : ""
  text.starred = media.starred ? `${media.starred} starred message${media.starred === 1 ? "" : "s"}` : ""
  text.members = isGroupChat(chat) && chat.members ? `${chat.members} members` : ""
  text.jid = clip(chat.jid, inner)
  text.accountLine = clip(`Account ${chat.account}`, inner)
  text.countText[0] = String(media.media)
  text.countText[1] = String(media.links)
  text.countText[2] = String(media.docs)
  return text
}

// Rects reused frame after frame.
const bar: Rect = { x: 0, y: 0, columns: 0, rows: 1 }
const body: Rect = { x: 0, y: 0, columns: 0, rows: 0 }
const box: Rect = { x: 0, y: 0, columns: 0, rows: 0 }

/**
 * The details, as the native panel: a title bar (Group info or Contact info, and ×), the avatar
 * large, the name and what the chat is, a row of action tiles, a hairline, then Media, links and
 * docs as three count tiles, the starred messages, members and identity. Its content scrolls.
 */
function drawDetails(ctx: Ctx, rect: Rect, chat: Chat, mode: DetailsMode) {
  const { s, g, ui } = ctx
  const key = chatKey(chat)
  if (view.chat !== key) {
    view.chat = key
    view.offset = 0
    view.identity = false
  }
  const surface = mode === "beside" ? BG.rail : BG.sheet
  fill(ctx, rect, s.style(surface, TONE.fg))
  // The title bar, pinned: the way back on one pane, the close button everywhere.
  bar.x = rect.x
  bar.y = rect.y
  bar.columns = rect.columns
  fill(ctx, bar, s.style(BG.glass, TONE.fg))
  const title = isGroupChat(chat) ? "Group info" : "Contact info"
  let tx = rect.x + 2
  if (mode === "full") {
    put(ctx, rect.x + 1, rect.y, g.back, s.style(BG.glass, TONE.fg, BOLD), bar)
    tx = rect.x + 3
  }
  put(ctx, tx, rect.y, title, s.style(BG.glass, TONE.fg, BOLD), bar)
  put(ctx, rect.x + rect.columns - 2, rect.y, g.close, s.style(BG.glass, TONE.dim, BOLD), bar)
  if (mode === "full") {
    hit(ui.touch, rect.x, rect.y, Math.min(16, rect.columns), 1, "ui.closeDetails")
  }
  hit(ui.touch, rect.x + rect.columns - 4, rect.y, 4, 1, "ui.closeDetails")
  body.x = rect.x
  body.y = rect.y + 1
  body.columns = rect.columns
  body.rows = Math.max(0, rect.rows - 1)
  view.rows = body.rows
  const pad = rect.columns >= 30 ? 2 : 1
  const inner = Math.max(1, rect.columns - pad * 2)
  const words = textFor(ctx, chat, inner)
  const media = mediaOf(ctx.client.state.messages)
  const visible = (at: number, rows: number) => at >= body.y && at + rows <= body.y + body.rows
  let y = body.y + 1 - view.offset
  // The hero: a large avatar where there is room (a tall screen), the name and what the chat is.
  const big = body.rows >= 20 && inner >= HERO_COLUMNS + 2
  const heroRows = big ? HERO_ROWS : 2
  if (visible(y, heroRows)) {
    if (big) heroAvatar(ctx, centred(body, HERO_COLUMNS), y, chat, surface, body)
    else avatarTile(ctx, centred(body, 4), y, 2, chat, surface, body)
  }
  y += heroRows + 1
  if (visible(y, 1)) put(ctx, centred(body, widthOf(words.name)), y, words.name, s.style(surface, TONE.fg, BOLD), body)
  y++
  if (visible(y, 1)) put(ctx, centred(body, widthOf(words.sub)), y, words.sub, s.style(surface, TONE.dim), body)
  y++
  if (words.account) {
    if (visible(y, 1)) {
      const index = Math.max(0, accountIndex(ctx, chat.account))
      put(ctx, centred(body, widthOf(words.account)), y, words.account, s.style(surface, s.accountTone(index)), body)
    }
    y++
  }
  y++
  // The action tiles: icon over label on a raised fill, as many to a row as fit, centred.
  const tileWidth = 8
  const perRow = Math.max(1, Math.min(ACTIONS.length, Math.floor((inner + 1) / (tileWidth + 1))))
  for (let start = 0; start < ACTIONS.length; start += perRow) {
    const count = Math.min(perRow, ACTIONS.length - start)
    let x = centred(body, count * (tileWidth + 1) - 1)
    if (visible(y, 2)) {
      for (let index = start; index < start + count; index++) {
        const action = ACTIONS[index]!
        tile(ctx, x, y, tileWidth, action.icon(g, chat), action.label(chat), TONE.accent, surface)
        hit(ui.touch, x, y, tileWidth, 2, "ui.details", 0, action.does)
        x += tileWidth + 1
      }
    }
    y += 3
  }
  if (visible(y, 1)) hairline(ctx, rect.x + pad, y, inner, surface)
  y += 2
  // Media, links and docs: three count tiles across the width.
  if (visible(y, 1)) put(ctx, rect.x + pad, y, "Media, links and docs", s.style(surface, TONE.dim), body)
  y++
  const third = Math.max(4, Math.floor((inner - 2) / 3))
  if (visible(y, 2)) {
    for (let index = 0; index < COUNTS.length; index++) {
      const item = COUNTS[index]!
      const x = rect.x + pad + index * (third + 1)
      tile(ctx, x, y, third, `${item.icon(g)} ${words.countText[index]}`, item.label, TONE.fg, surface, TONE.dim)
      hit(ui.touch, x, y, third, 2, "ui.details", 0, item.does)
    }
  }
  y += 3
  if (words.starred) {
    if (visible(y, 1)) {
      const after = put(ctx, rect.x + pad, y, g.star, s.style(surface, TONE.accent), body)
      put(ctx, after + 1, y, words.starred, s.style(surface, TONE.fg), body)
      hit(ui.touch, rect.x, y, rect.columns, 1, "ui.details", 0, "starred")
    }
    y += 2
  }
  if (visible(y, 1)) hairline(ctx, rect.x + pad, y, inner, surface)
  y += 2
  if (words.members) {
    if (visible(y, 1)) {
      put(ctx, rect.x + pad, y, "Members", s.style(surface, TONE.dim), body)
      putRight(ctx, rect.x + rect.columns - pad, y, words.members, s.style(surface, TONE.fg), body)
      hit(ui.touch, rect.x, y, rect.columns, 1, "ui.details", 0, "members")
    }
    y += 2
  }
  // Who this chat is, for checking: hidden until asked, as the native app does.
  if (visible(y, 1)) {
    put(ctx, rect.x + pad, y, view.identity ? "Hide identity" : "Show identity", s.style(surface, TONE.info), body)
    hit(ui.touch, rect.x, y, rect.columns, 1, "ui.details", 0, "identity")
  }
  y++
  if (view.identity) {
    if (visible(y, 1)) put(ctx, rect.x + pad, y, words.jid, s.style(surface, TONE.dim), body)
    y++
    if (visible(y, 1)) put(ctx, rect.x + pad, y, words.accountLine, s.style(surface, TONE.tertiary), body)
    y++
  }
  view.height = y + view.offset - body.y + 1
  view.offset = Math.max(0, Math.min(view.offset, Math.max(0, view.height - view.rows)))
}

/** A tile two rows tall: `top` (an icon, or icon and count) over `label`, centred on a raised fill. */
function tile(ctx: Ctx, x: number, y: number, columns: number, top: string, label: string, topTone: number, surface: number, labelTone: number = TONE.fg) {
  const { s } = ctx
  box.x = x
  box.y = y
  box.columns = columns
  box.rows = 2
  const fillSurface = chipOver(surface)
  roundedBlock(ctx, box, fillSurface, surface, body)
  const fitTop = clip(top, columns - 2)
  const fitLabel = clip(label, columns - 2)
  put(ctx, x + Math.max(1, Math.floor((columns - widthOf(fitTop)) / 2)), y, fitTop, s.style(fillSurface, topTone), box)
  put(ctx, x + Math.max(1, Math.floor((columns - widthOf(fitLabel)) / 2)), y + 1, fitLabel, s.style(fillSurface, labelTone), box)
}

/** A hairline across the panel: the native panel's 8% divider. */
function hairline(ctx: Ctx, x: number, y: number, columns: number, surface: number) {
  const { s, g, ui } = ctx
  const rule = ui.prefs.ascii ? "-" : g.rule
  const style = s.style(surface, TONE.hairline)
  for (let at = 0; at < columns; at++) {
    put(ctx, x + at, y, rule, style, body)
  }
}

/** The hero avatar: the picture at 12×5 where one draws, else the initials on a rounded tile of the identity colour. */
function heroAvatar(ctx: Ctx, x: number, y: number, chat: Chat, surface: number, clipRect: Rect) {
  const { s, ui } = ctx
  box.x = x
  box.y = y
  box.columns = HERO_COLUMNS
  box.rows = HERO_ROWS
  if (drawAvatar(ctx, box, chat, surface)) {
    return
  }
  const tone = avatarTone(ctx, chat)
  const pill = s.pill(tone)
  const letters = lettersOf(chat)
  const lettersX = x + Math.floor((HERO_COLUMNS - widthOf(letters)) / 2)
  const lettersY = y + Math.floor(HERO_ROWS / 2)
  // Where corners are images it is a circle, as the picture is.
  if (drawRoundRgb(ctx, x, y, DISC, s.rgbOf(pill), s.rgbOf(s.style(surface, TONE.fg)), clipRect)) {
    put(ctx, lettersX, lettersY, letters, pill, clipRect)
    return
  }
  const edge = s.style(surface, tone)
  const caps = !ui.prefs.ascii && s.gutters === "caps"
  const last = HERO_ROWS - 1
  for (let row = 0; row <= last; row++) {
    const at = y + row
    if (caps && (row === 0 || row === last)) {
      // Half rows top and bottom, with rounded corners: the tile reads as a soft square.
      put(ctx, x, at, row === 0 ? "▗" : "▝", edge, clipRect)
      for (let column = 1; column < HERO_COLUMNS - 1; column++) put(ctx, x + column, at, row === 0 ? "▄" : "▀", edge, clipRect)
      put(ctx, x + HERO_COLUMNS - 1, at, row === 0 ? "▖" : "▘", edge, clipRect)
      continue
    }
    for (let column = 0; column < HERO_COLUMNS; column++) put(ctx, x + column, at, " ", pill, clipRect)
  }
  put(ctx, lettersX, lettersY, letters, pill, clipRect)
}

const HERO_COLUMNS = DISC_COLUMNS
const HERO_ROWS = DISC_ROWS
const heroLetters = new WeakMap<Chat, string>()

function lettersOf(chat: Chat) {
  let letters = heroLetters.get(chat)
  if (letters === undefined) {
    letters = initials(chat.name || chat.jid)
    heroLetters.set(chat, letters)
  }
  return letters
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

onAct("ui.details", (ctx, target) => {
  const chat = ctx.client.state.selected
  if (!chat) {
    return
  }
  if (target.act === "ui.detailsMedia") {
    act.openMedia(ctx, target.arg)
    return
  }
  const closeSheet = () => {
    if (ctx.layout.detailsMode !== "beside") {
      act.setDetails(ctx, false)
    }
  }
  switch (target.text) {
    case "mute":
      act.openFeatures(ctx, chat.muted ? "unmute" : "mute")
      return
    case "pin":
      act.openFeatures(ctx, chat.pinned ? "unpin" : "pin")
      return
    case "export":
      act.openFeatures(ctx, "export")
      return
    case "links":
      // The loaded messages with a link in them, through find.
      closeSheet()
      openFind(ctx)
      if (insert(ctx.ui.findEditor, "http", ctx.now)) {
        ctx.ui.find.value = ctx.ui.findEditor.value
      }
      ctx.redraw()
      return
    case "docs": {
      const at = mediaOf(ctx.client.state.messages).newestDoc
      if (at >= 0) {
        act.openMedia(ctx, at)
      } else {
        ctx.client.notice("No documents in the loaded history.")
      }
      return
    }
    case "message":
      closeSheet()
      act.focusTo(ctx, "compose")
      return
    case "unread":
      act.openFeatures(ctx, chat.unread ? "read" : "unread")
      return
    case "search":
      closeSheet()
      openFind(ctx)
      return
    case "media": {
      const at = mediaOf(ctx.client.state.messages).newestMedia
      if (at >= 0) {
        act.openMedia(ctx, at)
      } else {
        ctx.client.notice("No media in the loaded history.")
      }
      return
    }
    case "starred":
      ctx.client.notice(mediaOf(ctx.client.state.messages).starred ? "Starred messages are marked ★ in the timeline." : "No starred messages in the loaded history.")
      return
    case "members":
      void ctx.client.mentionMembers().then(() => ctx.redraw())
      return
    case "identity":
      view.identity = !view.identity
      ctx.redraw()
      return
  }
})

export { drawDetails, mediaOf as mediaCounts, scrollDetails }
