import type { Backend, Chat, Message, Reply } from "./model.ts"
import { avatarsRoot } from "./media.ts"

// Synthetic data only: every name, number and message here is invented, and
// nothing in this file ever reaches WhatsApp, an account or the clipboard.

export const demoChats: Chat[] = [
  { jid: "studio@g.us", account: "work", name: "Omarchy Lab", preview: "The terminal is looking good.", unread: 3, kind: "group" },
  { jid: "friend@example.invalid", account: "personal", name: "Sam Rivera", preview: "Coffee after work?", unread: 1 },
  { jid: "design@g.us", account: "work", name: "Design team", preview: "Keep it simple and quick.", unread: 0, kind: "group" },
]

const BASE: Message[] = [
  { id: "demo-1", sender: "Sam", from_me: false, text: "A native terminal client, with the same local history and account controls.", timestamp: 1800000000 },
  { id: "demo-2", sender: "You", from_me: true, text: "Exactly. Quick to open, easy to use from the keyboard.", timestamp: 1800000100 },
  { id: "demo-3", sender: "Robin", from_me: false, text: "Try Tab to move between panes. F2 opens message actions.", timestamp: 1800000200 },
  { id: "demo-4", sender: "Sam", from_me: false, text: "The terminal is looking good.", timestamp: 1800000300 },
]

const DAY = 86400
const HOUR = 3600

/** A voice note's honest samples: the demo has them, the helper never does. */
function samples(count: number) {
  const out: number[] = []
  for (let index = 0; index < count; index++) {
    out.push(Math.round((0.15 + 0.85 * Math.abs(Math.sin(index * 0.55) * Math.cos(index * 0.21))) * 100) / 100)
  }
  return out
}

/** The rich corpus: every card, tick and state the terminal draws, over several days. */
function richChats(now: number): Chat[] {
  const today = anchor(now)
  return [
    { jid: "studio@g.us", account: "work", name: "Omarchy Lab", preview: "ship it tonight? I can cut the release after dinner.", unread: 3, kind: "group", pinned: true, mentioned: true, last_sender: "Riya Patel", timestamp: today + 14 * HOUR + 32 * 60, last_message_id: "lab-21", members: 4 },
    { jid: "friend@example.invalid", account: "personal", name: "Sam Rivera", preview: "See you at 7", unread: 0, kind: "dm", last_from_me: true, last_status: "read", timestamp: today + 13 * HOUR + 5 * 60, last_message_id: "sam-3", avatar_path: demoAvatar(0) },
    { jid: "design@g.us", account: "work", name: "Design team", preview: "[image]", unread: 1, kind: "group", last_sender: "Alex Kim", last_media_type: "image", timestamp: today + 11 * HOUR + 47 * 60, last_message_id: "design-2", avatar_path: demoAvatar(3) },
    { jid: "priya@example.invalid", account: "work", name: "Priya Shah", preview: "", unread: 0, kind: "dm", last_media_type: "audio", timestamp: today - DAY + 19 * HOUR, last_message_id: "priya-1", avatar_path: demoAvatar(1) },
    { jid: "bench-chat@g.us", account: "work", name: "Lab bench", preview: "Benchmarks are green again.", unread: 12, kind: "group", muted: true, last_sender: "Sam Rivera", timestamp: today - 3 * DAY + 10 * HOUR, last_message_id: "bench-1" },
    { jid: "ops@example.invalid", account: "work", name: "Lab Ops", preview: "Rack 3 is back online.", unread: 0, kind: "dm", timestamp: today - 9 * DAY, last_message_id: "ops-1", avatar_path: demoAvatar(2) },
    { jid: "archive@g.us", account: "personal", name: "Old project", preview: "Archived for later.", unread: 0, kind: "group", archived: true, timestamp: today - 40 * DAY, last_message_id: "old-1" },
  ]
}

/**
 * Where the corpus's "today" starts: the newest message lands five minutes before now, so the
 * demo reads as a live conversation at any hour.
 */
function anchor(now: number) {
  return now - 14 * HOUR - 37 * 60
}

/**
 * A contact picture the demo has: a name in the helper's avatar cache that no file is behind
 * (sixty-four zeros and a digit). The demo draws it from code; nothing reads the path.
 */
function demoAvatar(index: number) {
  return `${avatarsRoot(process.env) || "/synthetic/omawhatsapp/avatars"}/${String(index).padStart(64, "0")}.png`
}

/** Riya's six-picture moodboard in Design team: one album, its caption on the last. */
function moodboard(timestamp: number): Message[] {
  const out: Message[] = []
  for (let index = 0; index < 6; index++) {
    out.push({
      id: `design-a${index + 1}`, sender: "Riya Patel", sender_jid: "riya@example.invalid", from_me: false, text: index === 5 ? "Moodboard for the rail refresh" : "",
      timestamp, media_type: "image", mime_type: "image/jpeg", filename: `moodboard-${index + 1}.jpg`, file_size: 180_000 + index * 37_000,
      album_id: "album-moodboard", album_index: index, album_count: 6,
    })
  }
  return out
}

/**
 * What each demo picture draws (see synthetic.ts), by message id: the demo has no files, only
 * seeds. Media not named here draws a picture of its kind.
 */
export const DEMO_PICTURES: Record<string, string> = {
  "lab-6": "screenshot:0", "lab-7": "screenshot:2", "lab-8": "screenshot:4",
  "lab-p1": "landscape:0", "lab-p2": "screenshot:0", "lab-p3": "portrait:0", "lab-p4": "poster", "lab-p5": "sticker",
  "design-a1": "album:0", "design-a2": "album:1", "design-a3": "album:2", "design-a4": "album:3", "design-a5": "album:4", "design-a6": "album:5",
  "design-2": "screenshot:3",
}

/** Demo media that is not on this computer yet: it shows a Download button, as WhatsApp's would. */
export const DEMO_REMOTE = new Set(["design-2"])

function richMessages(now: number): Map<string, Message[]> {
  const today = anchor(now)
  const yesterday = today - DAY
  const twoDays = today - 2 * DAY
  const at = (day: number, hour: number, minute: number) => day + hour * HOUR + minute * 60
  const lab: Message[] = [
    { id: "lab-1", sender: "Alex Kim", sender_jid: "alex@example.invalid", from_me: false, text: "Morning! The *new rail* is in review. Notes: https://example.invalid/notes", timestamp: at(twoDays, 9, 12) },
    { id: "lab-2", sender: "You", from_me: true, text: "Looking now. `git switch rail` works.", timestamp: at(twoDays, 9, 20), status: "played" },
    { id: "lab-3", sender: "Riya Patel", sender_jid: "riya@example.invalid", from_me: false, text: "", timestamp: at(twoDays, 10, 2), revoked: true },
    { id: "lab-4", sender: "Alex Kim", sender_jid: "alex@example.invalid", from_me: false, text: "Pushed the new theme loader. Ghostty picks it up live now.", timestamp: at(yesterday, 18, 2), reactions: [{ emoji: "👍" }, { emoji: "👍", from_me: true }, { emoji: "🎉" }] },
    { id: "lab-5", sender: "You", from_me: true, text: "Nice. Testing tonight.", timestamp: at(yesterday, 18, 10), status: "read", starred: true },
    { id: "lab-p1", sender: "Alex Kim", sender_jid: "alex@example.invalid", from_me: false, text: "Sunset from the roof, wallpaper candidate", timestamp: at(yesterday, 18, 12), media_type: "image", mime_type: "image/jpeg", filename: "roof-sunset.jpg", file_size: 1_840_000 },
    { id: "lab-p2", sender: "You", from_me: true, text: "", timestamp: at(yesterday, 18, 13), media_type: "image", mime_type: "image/png", filename: "rail-mock.png", file_size: 312_000, status: "read" },
    { id: "lab-p3", sender: "Riya Patel", sender_jid: "riya@example.invalid", from_me: false, text: "Headshot for the contributors page", timestamp: at(yesterday, 18, 14), media_type: "image", mime_type: "image/jpeg", filename: "riya.jpg", file_size: 640_000 },
    { id: "lab-p4", sender: "You", from_me: true, text: "Rail animation walkthrough", timestamp: at(yesterday, 18, 15), media_type: "video", mime_type: "video/mp4", filename: "rail-walkthrough.mp4", file_size: 4_200_000, duration: 42000, status: "delivered" },
    { id: "lab-p5", sender: "Alex Kim", sender_jid: "alex@example.invalid", from_me: false, text: "", timestamp: at(yesterday, 18, 16), media_type: "sticker", mime_type: "image/webp", filename: "sticker.webp", file_size: 24_000 },
    { id: "lab-6", sender: "Sam Rivera", sender_jid: "sam@example.invalid", from_me: false, text: "", timestamp: at(yesterday, 18, 20), media_type: "image", mime_type: "image/png", filename: "rail-dark.png", file_size: 248000, album_id: "album-1", album_index: 0, album_count: 3 },
    { id: "lab-7", sender: "Sam Rivera", sender_jid: "sam@example.invalid", from_me: false, text: "", timestamp: at(yesterday, 18, 20), media_type: "image", mime_type: "image/png", filename: "rail-light.png", file_size: 251000, album_id: "album-1", album_index: 1, album_count: 3 },
    { id: "lab-8", sender: "Sam Rivera", sender_jid: "sam@example.invalid", from_me: false, text: "Three screenshots of the rail", timestamp: at(yesterday, 18, 21), media_type: "image", mime_type: "image/png", filename: "rail-narrow.png", file_size: 199000, album_id: "album-1", album_index: 2, album_count: 3, media_unavailable: true },
    { id: "lab-9", sender: "You", from_me: true, text: "Spec attached.", timestamp: at(yesterday, 19, 0), media_type: "document", mime_type: "application/pdf", filename: "terminal-spec.pdf", file_size: 1280000, status: "delivered" },
    { id: "lab-10", sender: "You", from_me: true, text: "And the edited summary is in the doc.", timestamp: at(yesterday, 19, 4), edited: true, status: "sent" },
    { id: "lab-11", sender: "Riya Patel", sender_jid: "riya@example.invalid", from_me: false, text: "Meet here for the demo", timestamp: at(yesterday, 20, 15), latitude: 52.52, longitude: 13.405, location_name: "Lab café", location_address: "1 Example Street" },
    { id: "lab-12", sender: "Alex Kim", sender_jid: "alex@example.invalid", from_me: false, text: "", timestamp: at(yesterday, 20, 30), contacts: [{ name: "Lab Ops", phone: "+1 555 0142" }] },
    { id: "lab-13", sender: "You", from_me: true, text: "Uploading the build log…", timestamp: at(yesterday, 21, 0), status: "pending" },
    { id: "lab-14", sender: "You", from_me: true, text: "This one did not go through.", timestamp: at(yesterday, 21, 1), status: "error" },
    { id: "lab-15", sender: "Alex Kim", sender_jid: "alex@example.invalid", from_me: false, text: "Which build should ship?", timestamp: at(today, 9, 5), buttons: ["Nightly", "Stable", "Both"] },
    { id: "lab-16", sender: "You", from_me: true, text: "Stable, then nightly after the bench run.", timestamp: at(today, 9, 6), status: "read", quoted_id: "lab-15", quoted_sender: "Alex Kim", quoted_text: "Which build should ship?" },
    { id: "lab-17", sender: "Riya Patel", sender_jid: "riya@example.invalid", from_me: false, text: "Release notes draft:\n- faster rail\n- live themes\n> keyboard first", timestamp: at(today, 14, 0) },
    { id: "lab-18", sender: "Riya Patel", sender_jid: "riya@example.invalid", from_me: false, text: "ship it tonight? I can cut the release after dinner.", timestamp: at(today, 14, 30) },
    { id: "lab-19", sender: "Riya Patel", sender_jid: "riya@example.invalid", from_me: false, text: "", timestamp: at(today, 14, 31), poll: { question: "Release name?", selectable: 1, options: [{ text: "Aurora", votes: 2, mine: true }, { text: "Basalt", votes: 1 }] } },
    { id: "lab-20", sender: "Sam Rivera", sender_jid: "sam@example.invalid", from_me: false, text: "", timestamp: at(today, 14, 31), media_type: "audio", mime_type: "audio/ogg", file_size: 21000, forwarded: true, waveform: samples(24), duration: 14000 },
    { id: "lab-21", sender: "Alex Kim", sender_jid: "alex@example.invalid", from_me: false, text: "@You can you check the 80×24 layout? 👩‍💻 中文 names fit too.", timestamp: at(today, 14, 32) },
  ]
  const sam: Message[] = [
    { id: "sam-1", sender: "Sam Rivera", from_me: false, text: "Coffee after work?", timestamp: at(today, 12, 40) },
    { id: "sam-2", sender: "You", from_me: true, text: "Yes! Usual place?", timestamp: at(today, 12, 41), status: "read" },
    { id: "sam-3", sender: "You", from_me: true, text: "See you at 7", timestamp: at(today, 13, 5), status: "read" },
  ]
  const design: Message[] = [
    { id: "design-1", sender: "Alex Kim", sender_jid: "alex@example.invalid", from_me: false, text: "Keep it simple and quick.", timestamp: at(today, 11, 40) },
    ...moodboard(at(today, 11, 44)),
    { id: "design-2", sender: "Alex Kim", sender_jid: "alex@example.invalid", from_me: false, text: "", timestamp: at(today, 11, 47), media_type: "image", mime_type: "image/jpeg", filename: "mockup.jpg", file_size: 512000 },
  ]
  const priya: Message[] = [
    { id: "priya-1", sender: "Priya Shah", from_me: false, text: "", timestamp: at(yesterday, 19, 0), media_type: "audio", mime_type: "audio/ogg", file_size: 64000, duration: 42000 },
  ]
  const bench: Message[] = [{ id: "bench-1", sender: "Sam Rivera", sender_jid: "sam@example.invalid", from_me: false, text: "Benchmarks are green again.", timestamp: today - 3 * DAY + 10 * HOUR }]
  const ops: Message[] = [{ id: "ops-1", sender: "Lab Ops", from_me: false, text: "Rack 3 is back online.", timestamp: today - 9 * DAY }]
  const old: Message[] = [{ id: "old-1", sender: "You", from_me: true, text: "Archived for later.", timestamp: today - 40 * DAY, status: "read" }]
  return new Map([["studio@g.us", lab], ["friend@example.invalid", sam], ["design@g.us", design], ["priya@example.invalid", priya], ["bench-chat@g.us", bench], ["ops@example.invalid", ops], ["archive@g.us", old]])
}

const LARGE_COUNT = 50000
const PAGE = 160

/** The demo's large chat: 50,000 messages made on demand, newest last, served in pages of 160. */
function largeMessage(index: number, now: number): Message {
  const from_me = index % 5 === 0
  return {
    id: `bench-${index}`,
    sender: from_me ? "You" : index % 3 ? "Riya Patel" : "Alex Kim",
    from_me,
    text: `Synthetic benchmark message ${index + 1}: ${"lorem ipsum ".repeat(1 + (index % 7))}`.trim(),
    timestamp: now - (LARGE_COUNT - index) * 60,
    ...(from_me ? { status: "read" } : {}),
  }
}

function matchesKind(message: Message, kind: string) {
  if (!kind) return true
  if (kind === "docs") return message.media_type === "document"
  if (kind === "links") return /https?:\/\/|www\./i.test(message.text)
  return !!message.media_type
}

export interface DemoOptions {
  /** The full corpus with every card; the first three chats and four messages otherwise. */
  rich?: boolean
  /** Adds `bench@example.invalid` with 50,000 messages. */
  large?: boolean
  /** Unix seconds the corpus is laid out around. */
  now?: () => number
}

export class DemoBackend implements Backend {
  private messages = new Map<string, Message[]>()
  private chats: Chat[]
  private large: boolean
  private now: () => number
  /** When a new message is stamped: now, or after the fixed basic corpus (1800000000…) it joins. */
  private stamp: () => number
  private sent = 0
  /** Shared settings the demo saved, in memory only. */
  private settings: Record<string, unknown> = { shortcuts: {}, enter_sends: true }

  constructor(options: DemoOptions = {}) {
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000))
    this.large = options.large === true
    this.stamp = options.rich ? this.now : () => Math.max(1800000400, this.now())
    if (options.rich) {
      this.chats = richChats(this.now())
      this.messages = richMessages(this.now())
    } else {
      this.chats = demoChats.map((chat) => ({ ...chat }))
      for (const chat of demoChats) this.messages.set(chat.jid, BASE.map((message) => ({ ...message })))
    }
    if (this.large) {
      this.chats.push({ jid: "bench@example.invalid", account: "work", name: "Benchmark", preview: "Synthetic benchmark message 50000", unread: 0, kind: "dm", timestamp: this.now() - 60, last_message_id: `bench-${LARGE_COUNT - 1}` })
    }
  }

  async call(command: string, payload: Record<string, unknown> = {}): Promise<Reply> {
    if (command === "status") return { ok: true, authenticated: true, online: true }
    // The demo has no app lock: nothing in it is private.
    if (command === "app-lock") return { ok: true, kind: "app-lock", app_lock_enabled: false, app_lock_locked: false, app_lock_retry_after: 0 }
    if (command === "settings") {
      const update = payload.settings
      if (update && typeof update === "object" && !Array.isArray(update)) this.settings = { ...this.settings, ...(update as Record<string, unknown>) }
      return { ok: true, ...this.settings }
    }
    if (command === "launch") return { ok: true, launched: false }
    if (command === "contacts-search") {
      const query = String(payload.query ?? "").toLowerCase()
      const people = [
        { jid: "friend@example.invalid", name: "Sam Rivera", phone: "+1 555 0100", has_chat: true },
        { jid: "ops-new@example.invalid", name: "Lab Ops", phone: "+1 555 0142", has_chat: false },
      ]
      return { ok: true, people: query ? people.filter((person) => person.name.toLowerCase().includes(query) || person.phone.includes(query)) : people.slice(0, 1) }
    }
    if (command === "members") {
      return { ok: true, members: [{ jid: "riya@example.invalid", name: "Riya Patel" }, { jid: "sam@example.invalid", name: "Sam Rivera" }, { jid: "alex@example.invalid", name: "Alex Kim" }] }
    }
    if (command === "paste") return { ok: true, kind: "text", text: "Synthetic pasted text" }
    if (command === "chats") return { ok: true, chats: this.chats.map((chat) => this.withTyping(chat)), accounts: [{ account: "work", ready: true }, { account: "personal", ready: true }] }
    const jid = String(payload.jid ?? "")
    if (command === "messages") {
      // The helper's paging contract: before is { ts, id }, the oldest message already loaded.
      const before = payload.before
      if (before !== undefined && !isCursor(before)) return { ok: false, error: "before must be { ts, id }." }
      return this.page(jid, String(payload.query ?? ""), String(payload.kind ?? ""), before)
    }
    const messages = this.messages.get(jid) ?? []
    const chat = this.chats.find((item) => item.jid === jid && (!payload.account || item.account === payload.account))
    if (command === "chat-action" && chat) {
      const action = String(payload.action ?? "")
      const flags: Record<string, Partial<Chat>> = {
        pin: { pinned: true }, unpin: { pinned: false }, mute: { muted: true }, unmute: { muted: false },
        archive: { archived: true }, unarchive: { archived: false }, read: { unread: 0, mentioned: false }, unread: { unread: Math.max(1, chat.unread) },
      }
      if (action === "remove-local") {
        this.chats = this.chats.filter((item) => item !== chat)
        this.messages.delete(jid)
        return { ok: true, summary: `Removed ${chat.name} from local history (demo).` }
      }
      if (!flags[action]) return { ok: false, error: "Unknown chat action." }
      Object.assign(chat, flags[action])
      const done: Record<string, string> = { pin: "pinned", unpin: "unpinned", mute: "muted", unmute: "unmuted", archive: "archived", unarchive: "unarchived", read: "marked read", unread: "marked unread" }
      return { ok: true, summary: `${chat.name} ${done[action]} (demo).` }
    }
    if (command === "star") {
      const message = messages.find((item) => item.id === payload.id)
      if (!message) return { ok: false, error: "That message is not in the demo." }
      message.starred = payload.starred !== false
      return { ok: true, summary: `${message.starred ? "Starred" : "Unstarred"} the message (demo).` }
    }
    if (command === "delete") {
      const message = messages.find((item) => item.id === payload.id)
      if (!message) return { ok: false, error: "That message is not in the demo." }
      if (payload.for_me === false) {
        message.revoked = true
        message.text = ""
      } else messages.splice(messages.indexOf(message), 1)
      return { ok: true, summary: payload.for_me === false ? "Deleted for everyone (demo)." : "Deleted for you (demo)." }
    }
    if (command === "forward") {
      const source = messages.find((item) => item.id === payload.id)
      const target = this.messages.get(String(payload.to_jid ?? ""))
      if (source && target) target.push({ ...source, id: `demo-fwd-${target.length + 1}`, sender: "You", from_me: true, timestamp: this.stamp(), status: "sent", forwarded: true, reactions: [] })
      return { ok: true, message_id: "demo-only" }
    }
    if (command === "send" || command === "files") {
      this.sent++
      messages.push({ id: `demo-${messages.length + 1}`, sender: "You", from_me: true, text: String(command === "files" ? payload.caption ?? "" : payload.text ?? ""), timestamp: this.stamp(), media_type: command === "files" ? "document" : "", status: "sent" })
    }
    if (command === "edit") {
      const message = messages.find((item) => item.id === payload.id)
      if (message) {
        message.text = String(payload.text)
        message.edited = true
      }
    }
    if (command === "react") {
      // Your reaction replaces your old one; everyone else's stay.
      const message = messages.find((item) => item.id === payload.id)
      if (message) {
        const others = (message.reactions ?? []).filter((reaction) => !reaction.from_me)
        message.reactions = payload.emoji ? [...others, { emoji: String(payload.emoji), from_me: true }] : others
      }
    }
    return { ok: true, message_id: "demo-only" }
  }

  /** A typing indicator, from data: it toggles every 20 s in the rich demo's first chat. */
  private withTyping(chat: Chat) {
    if (chat.jid === "studio@g.us" && this.chats.length > 3 && Math.floor(this.now() / 20) % 2 === 1) return { ...chat, typing: "Alex" }
    return chat
  }

  private page(jid: string, query: string, kind: string, before: { ts: number; id: string } | undefined) {
    if (jid === "bench@example.invalid" && this.large) {
      const now = this.now()
      let end = LARGE_COUNT
      if (before) {
        const index = /^bench-(\d+)$/.exec(before.id)
        end = index ? Number(index[1]) : Math.max(0, Math.min(LARGE_COUNT, LARGE_COUNT - Math.ceil((now - before.ts) / 60)))
      }
      const start = Math.max(0, end - PAGE)
      const messages: Message[] = []
      for (let index = start; index < end; index++) messages.push(largeMessage(index, now))
      // Newest first, as the helper answers.
      const page = (query ? messages.filter((message) => message.text.toLowerCase().includes(query.toLowerCase())) : messages).reverse()
      return { ok: true, messages: page, has_more: start > 0 }
    }
    const all = (this.messages.get(jid) ?? []).filter((message) => message.text.toLowerCase().includes(query.toLowerCase()) && matchesKind(message, kind))
    // Older than the cursor by (time, position): two messages in one second still page apart.
    const order = new Map((this.messages.get(jid) ?? []).map((message, index) => [message.id, index]))
    const at = before ? order.get(before.id) ?? -1 : -1
    const older = !before ? all : all.filter((message) => message.timestamp < before.ts || (message.timestamp === before.ts && at >= 0 && (order.get(message.id) ?? 0) < at))
    const slice = older.slice(-PAGE)
    // Newest first, as the helper answers (`ORDER BY ts DESC`): the Client turns it around.
    return { ok: true, messages: slice.map((message) => ({ ...message })).reverse(), has_more: older.length > slice.length }
  }
}

function isCursor(value: unknown): value is { ts: number; id: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const cursor = value as Record<string, unknown>
  return typeof cursor.ts === "number" && Number.isFinite(cursor.ts) && typeof cursor.id === "string"
}
