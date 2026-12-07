import { acceptMediaPath } from "./media.ts"
import { type Partial, safe, safeLine } from "./safe.ts"
import type { Account, Chat, Message, Person, Reaction, Signature } from "./model.ts"

// Total validators for the helper's replies. Input is `unknown` (parsed JSON);
// every string passes through `safe`, every number must be finite, every list
// is capped, and anything malformed is dropped rather than trusted.

type Bag = Record<string, unknown>

const LIMITS = { chats: 500, messages: 160, people: 80, members: 1024, reactions: 64, options: 32, contacts: 16, buttons: 12, waveform: 256 }

function isBag(value: unknown): value is Bag {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function str(value: unknown, limit = 4096) {
  return typeof value === "string" ? safe(value, limit) : typeof value === "number" && Number.isFinite(value) ? String(value) : ""
}

/**
 * An identifier the terminal will hand back to the helper as a write target (a chat's JID, a
 * message's id): taken exactly as sent or not at all. One with a control, format or separator
 * character, or longer than `limit`, is refused rather than cleaned, so a cleaned id can never
 * name a different chat or message that happens to exist.
 */
const NOT_IDENTIFIER = /[\p{C}\p{Z}\s]/u
export function exactId(value: unknown, limit: number) {
  const text = typeof value === "string" ? value : typeof value === "number" && Number.isSafeInteger(value) ? String(value) : ""
  return text && text.length <= limit && !NOT_IDENTIFIER.test(text) ? text : ""
}

function line(value: unknown, limit = 512) {
  return typeof value === "string" ? safeLine(value, limit) : ""
}

function num(value: unknown, fallback = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback
}

function optionalNum(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function bool(value: unknown) {
  return value === true
}

function list(value: unknown, limit: number) {
  return Array.isArray(value) ? value.slice(0, limit) : []
}

/** The helper's `partial` on a failed batch: only with at most 10 string paths and an integer count. */
export function readPartial(value: unknown): Partial | undefined {
  if (!isBag(value) || !Array.isArray(value.remaining_paths) || value.remaining_paths.length > 10) {
    return undefined
  }
  if (!value.remaining_paths.every((path) => typeof path === "string") || !Number.isInteger(value.sent_count)) {
    return undefined
  }
  return { remaining_paths: value.remaining_paths.map((path) => safe(path)), sent_count: num(value.sent_count) }
}

export function readChat(value: unknown): Chat | null {
  const jid = isBag(value) ? exactId(value.jid, 256) : ""
  if (!isBag(value) || !jid) {
    return null
  }
  const chat: Chat = {
    jid,
    account: line(value.account, 128),
    name: line(value.name, 256) || line(value.jid, 256),
    preview: line(value.preview, 1024),
    unread: Math.max(0, Math.floor(num(value.unread))),
  }
  const kind = line(value.kind, 32)
  if (kind) chat.kind = kind
  const label = line(value.account_label, 128)
  if (label) chat.account_label = label
  if (value.new_contact === true) chat.new_contact = true
  const sender = line(value.last_sender, 128)
  if (sender) chat.last_sender = sender
  if (value.last_from_me === true) chat.last_from_me = true
  const media = line(value.last_media_type, 32)
  if (media) chat.last_media_type = media
  const status = line(value.last_status, 16)
  if (status) chat.last_status = status
  const last = exactId(value.last_message_id, 128)
  if (last) chat.last_message_id = last
  const timestamp = optionalNum(value.timestamp)
  if (timestamp !== undefined) chat.timestamp = timestamp
  for (const flag of ["archived", "pinned", "muted", "mentioned"] as const) {
    if (value[flag] === true) chat[flag] = true
  }
  const notification = optionalNum(value.notification_unread)
  if (notification !== undefined) chat.notification_unread = notification
  const typing = line(value.typing, 128)
  if (typing) chat.typing = typing
  const members = optionalNum(value.members)
  if (members !== undefined) chat.members = Math.max(0, Math.floor(members))
  // Only one of the helper's own avatar cache files, checked before anything is cleaned: a path
  // that needed cleaning is not one.
  const avatar = acceptMediaPath(value.avatar_path, "avatar")
  if (avatar) chat.avatar_path = avatar
  return chat
}

function readReaction(value: unknown): Reaction | null {
  if (!isBag(value) || typeof value.emoji !== "string" || !value.emoji) {
    return null
  }
  const reaction: Reaction = { emoji: line(value.emoji, 32) }
  if (value.from_me === true) reaction.from_me = true
  const sender = line(value.sender, 128)
  if (sender) reaction.sender = sender
  return reaction
}

export function readMessage(value: unknown): Message | null {
  const id = isBag(value) ? exactId(value.id, 128) : ""
  if (!isBag(value) || !id) {
    return null
  }
  const message: Message = {
    id,
    text: str(value.text, 65536),
    sender: line(value.sender, 128),
    timestamp: num(value.timestamp),
    from_me: bool(value.from_me),
  }
  const strings = ["media_type", "mime_type", "filename", "quoted_sender", "quoted_media_type", "album_id", "location_name", "location_address", "status"] as const
  for (const key of strings) {
    const text = line(value[key], 512)
    if (text) message[key] = text
  }
  // Identifiers that name another message or person: exact or dropped, never cleaned.
  for (const key of ["sender_jid", "quoted_id", "quoted_sender_jid"] as const) {
    const id = exactId(value[key], key === "quoted_id" ? 128 : 256)
    if (id) message[key] = id
  }
  // A file's path is judged as the helper sent it, never cleaned first: a path with a control
  // character or a dot segment is refused whole, not turned into a different path that exists.
  const local = acceptMediaPath(value.local_path)
  if (local) message.local_path = local
  const quoted = str(value.quoted_text, 512)
  if (quoted) message.quoted_text = quoted
  for (const flag of ["media_unavailable", "edited", "forwarded", "starred", "revoked", "location_live", "played"] as const) {
    if (value[flag] === true) message[flag] = true
  }
  for (const key of ["file_size", "album_index", "album_count", "latitude", "longitude", "duration"] as const) {
    const number = optionalNum(value[key])
    if (number !== undefined) message[key] = number
  }
  const reactions = list(value.reactions, LIMITS.reactions).map(readReaction).filter((item) => item !== null)
  if (reactions.length) message.reactions = reactions
  const buttons = list(value.buttons, LIMITS.buttons).map((button) => (isBag(button) ? line(Object.values(button).filter((part) => typeof part === "string").join(" · "), 200) : line(button, 200))).filter(Boolean)
  if (buttons.length) message.buttons = buttons
  const contacts = list(value.contacts, LIMITS.contacts).filter(isBag).map((card) => ({ name: line(card.name, 128), phone: line(card.phone, 64) })).filter((card) => card.name || card.phone)
  if (contacts.length) message.contacts = contacts
  if (isBag(value.poll)) {
    const poll = value.poll
    const options = list(poll.options, LIMITS.options).filter(isBag).map((option) => ({ text: line(option.text, 256), votes: Math.max(0, Math.floor(num(option.votes))), mine: option.mine === true }))
    message.poll = { question: line(poll.question, 512), selectable: Math.max(0, Math.floor(num(poll.selectable, 1))), options }
  }
  const waveform = list(value.waveform, LIMITS.waveform).filter((sample) => typeof sample === "number" && Number.isFinite(sample)) as number[]
  if (waveform.length) message.waveform = waveform.map((sample) => Math.max(0, Math.min(1, sample)))
  return message
}

export function readChats(reply: Bag) {
  const chats = list(reply.chats, LIMITS.chats).map(readChat).filter((chat) => chat !== null)
  const accounts: Account[] = list(reply.accounts, 64).filter(isBag).map((account) => {
    const item: Account = { account: line(account.account, 128), ready: account.ready === true }
    const error = line(account.error, 256)
    if (error) item.error = error
    return item
  })
  return { chats, accounts }
}

/**
 * A page of messages, oldest first as the terminal keeps them. The helper's contract is newest
 * first (index 0 is the newest, as the desktop's bottom-to-top timeline reads it), so the page is
 * turned around here, once, at the boundary.
 */
export function readMessages(reply: Bag) {
  const messages = list(reply.messages, LIMITS.messages).map(readMessage).filter((message) => message !== null)
  return { messages: messages.reverse(), hasMore: reply.has_more === true }
}

export function readSettings(reply: Bag) {
  const shortcuts: Record<string, string[]> = {}
  if (isBag(reply.shortcuts)) {
    for (const id of Object.keys(reply.shortcuts)) {
      const keys = reply.shortcuts[id]
      if (Array.isArray(keys) && keys.length <= 3 && keys.every((key) => typeof key === "string" && key.length < 80)) {
        shortcuts[safe(id, 64)] = keys.map((key: string) => safe(key, 80))
      }
    }
  }
  const raw = isBag(reply.signature) ? reply.signature : {}
  const signature: Signature = { enabled: raw.enabled === true, name: line(raw.name, 80), position: raw.position === "bottom" ? "bottom" : "top" }
  const lines = optionalNum(reply.composer_max_lines)
  const time = line(reply.time_format, 8)
  return {
    shortcuts,
    enterSends: reply.enter_sends !== false,
    signature,
    composerMaxLines: lines !== undefined && lines >= 1 && lines <= 20 ? Math.floor(lines) : 0,
    timeFormat: time === "12h" || time === "24h" ? time : "auto",
    // The helper shows avatars unless told not to: only an explicit false turns them off.
    showAvatars: reply.show_avatars !== false,
  }
}

/** The shared app lock as a reply reports it (`app-lock`, `settings`, `status`). `known` is false when the reply says nothing of it. */
export function readAppLock(reply: Bag) {
  const timeout = optionalNum(reply.app_lock_timeout)
  return {
    known: typeof reply.app_lock_enabled === "boolean",
    enabled: reply.app_lock_enabled === true,
    locked: reply.app_lock_enabled === true && reply.app_lock_locked === true,
    retryAfter: Math.max(0, Math.min(3600, Math.ceil(num(reply.app_lock_retry_after)))),
    timeout: timeout === 0 || timeout === 1 || timeout === 15 || timeout === 60 ? timeout : undefined,
  }
}

export function readPeople(reply: Bag): Person[] {
  return list(reply.people, LIMITS.people).filter(isBag).filter((person) => exactId(person.jid, 256)).map((person) => ({
    jid: exactId(person.jid, 256),
    name: line(person.name, 128) || line(person.alias, 128) || line(person.phone, 64) || "Contact",
    phone: line(person.phone, 64),
    hasChat: person.has_chat === true,
  }))
}

export function readMembers(reply: Bag) {
  return list(reply.members, LIMITS.members).filter(isBag).filter((member) => exactId(member.jid, 256)).map((member) => ({
    jid: exactId(member.jid, 256),
    name: line(member.name, 128) || line(member.phone, 64) || "Member",
    role: line(member.role, 32),
  }))
}

export function readPaste(reply: Bag) {
  const kind = line(reply.kind, 16)
  if (kind === "text") {
    return { kind: "text" as const, text: str(reply.text, 65536) }
  }
  if ((kind === "image" || kind === "file") && typeof reply.path === "string") {
    return { kind: "file" as const, path: safe(reply.path), name: line(reply.name, 256) }
  }
  return { kind: "none" as const }
}

export function readVoiceDraft(reply: Bag) {
  return typeof reply.path === "string" && reply.path.startsWith("/") ? safe(reply.path) : ""
}

export function readLinkToken(reply: Bag) {
  return typeof reply.token === "string" && /^[-A-Za-z0-9_]{16,256}$/.test(reply.token) ? reply.token : ""
}

/** A reply of any other shape, for feature results: strings made safe, depth and size bounded. */
export function sanitizeTree(value: unknown, depth = 0): unknown {
  if (depth > 6) {
    return "…"
  }
  if (typeof value === "string") {
    return safe(value, 4096)
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0
  }
  if (typeof value === "boolean" || value === null) {
    return value
  }
  if (Array.isArray(value)) {
    return value.slice(0, 500).map((item) => sanitizeTree(item, depth + 1))
  }
  if (isBag(value)) {
    const out: Bag = {}
    for (const key of Object.keys(value).slice(0, 200)) {
      out[safe(key, 64)] = sanitizeTree(value[key], depth + 1)
    }
    return out
  }
  return ""
}

/**
 * Checks a successful reply's shape for the command that asked for it: "" when it holds what the
 * terminal reads, otherwise what's wrong. Nothing here trusts a field's type without checking it.
 */
export function shapeError(command: string, reply: Bag) {
  switch (command) {
    case "chats":
      return Array.isArray(reply.chats) ? "" : "chats is missing"
    case "messages":
      return Array.isArray(reply.messages) ? "" : "messages is missing"
    case "contacts-search":
      return reply.people === undefined || Array.isArray(reply.people) ? "" : "people is not a list"
    case "members":
      return reply.members === undefined || Array.isArray(reply.members) ? "" : "members is not a list"
    case "prepare-link":
      return readLinkToken(reply) ? "" : "token is invalid"
    case "voice-draft":
      return reply.path === undefined || typeof reply.path === "string" ? "" : "path is invalid"
    default:
      return ""
  }
}

export { isBag }
