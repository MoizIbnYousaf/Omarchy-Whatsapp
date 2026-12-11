import { chatKey as sharedChatKey, filterChats, unreadAnchorId } from "../../shared/AccountModel.js"
import { parse as parsePresence, typingIn, type PresenceSnapshot } from "../../shared/PresenceModel.js"
import { signedText } from "../../shared/ComposerModel.js"
import { copyText } from "./clipboard.ts"
import { PROGRAMS } from "./programs.ts"
import { featurePayload, type Feature, type FeatureContext, resultLines } from "./features.ts"
import { Recorder, type RecorderLike } from "./recorder.ts"
import { BackendError, safe } from "./safe.ts"
import { createScheduler, type Priority, type Scheduler } from "./scheduler.ts"
import { sendPlan } from "./send-plan.ts"
import { isWrite } from "./classify.ts"
import {
  readChats,
  readLinkToken,
  readMembers,
  readMessages,
  readPaste,
  readPeople,
  readAppLock,
  readSettings,
  sanitizeTree,
} from "./validate.ts"

export interface Chat {
  jid: string
  account: string
  name: string
  preview: string
  unread: number
  kind?: string
  account_label?: string
  new_contact?: boolean
  last_sender?: string
  last_from_me?: boolean
  last_media_type?: string
  last_status?: string
  last_message_id?: string
  timestamp?: number
  archived?: boolean
  pinned?: boolean
  muted?: boolean
  mentioned?: boolean
  notification_unread?: number
  /** Who is typing now: the store's presence.json (as the desktop reads it), or the demo. */
  typing?: string
  members?: number
  phone?: string
  /** A local contact picture, when the helper has one: drawn in the avatar where images draw. */
  avatar_path?: string
}

export interface Reaction {
  emoji: string
  from_me?: boolean
  sender?: string
}

export interface Message {
  id: string
  text: string
  sender: string
  timestamp: number
  from_me: boolean
  sender_jid?: string
  media_type?: string
  mime_type?: string
  local_path?: string
  filename?: string
  file_size?: number
  media_unavailable?: boolean
  edited?: boolean
  forwarded?: boolean
  starred?: boolean
  revoked?: boolean
  status?: string
  quoted_id?: string
  quoted_sender?: string
  /** The quoted sender's identity, when known: what their colour comes from. */
  quoted_sender_jid?: string
  quoted_text?: string
  quoted_media_type?: string
  reactions?: Reaction[]
  buttons?: string[]
  album_id?: string
  album_index?: number
  album_count?: number
  latitude?: number
  longitude?: number
  location_name?: string
  location_address?: string
  location_live?: boolean
  contacts?: { name: string; phone: string }[]
  poll?: { question: string; selectable: number; options: { text: string; votes: number; mine?: boolean }[] }
  /** Voice samples, 0 to 1. Only the synthetic demo has them: the helper sends none. */
  waveform?: number[]
  /** Milliseconds, when known. */
  duration?: number
  /** A voice note you have listened to. */
  played?: boolean
}

export type Reply = { ok: boolean; error?: string; outcome?: string; [key: string]: unknown }

export interface Backend {
  call(command: string, payload?: Record<string, unknown>, signal?: AbortSignal): Promise<Reply>
  close?(): void
}

export interface Account {
  account: string
  ready: boolean
  error?: string
}

export interface Person {
  jid: string
  name: string
  phone: string
  hasChat: boolean
}

export interface Signature {
  enabled: boolean
  name: string
  position: string
}

export interface Mention {
  jid: string
  name: string
}

export interface Draft {
  text: string
  reply?: Message
  edit?: Message
  paths: string[]
  voice?: string
  mentions?: Mention[]
  /** Bumped on every change, unique across drafts: a send clears a draft only if it's unchanged. */
  rev: number
}

export type Modal =
  | "notice" | "mentions" | "record" | "shortcutEdit" | "features" | "help" | "actions" | "attach" | "react"
  | "confirm" | "quit" | "finder" | "media" | "native" | "forward" | "forwardNote" | "forwardConfirm"
  | "commands" | "globalSearch"
  | "viewer" | "settings" | "context" | "accounts" | "chatMenu" | "details" | "emoji"

export type ChatView = "all" | "archived" | "pinned" | "muted" | "groups" | "reply" | "unread"

export type Focus = "chats" | "messages" | "compose" | "search" | "find"

export interface State {
  accounts: Account[]
  chatsReady: boolean
  /** Why the chat list could not load, while it has never loaded: shown in the rail. */
  chatsError: string
  selectedIds: string[]
  chats: Chat[]
  messages: Message[]
  selected?: Chat
  selectedMessage: number
  query: string
  account: string
  chatView: ChatView
  messageKind: string
  focus: Focus
  draft: Draft
  loading: boolean
  busy: boolean
  notice: string
  noticeAt: number
  error: boolean
  hasMore: boolean
  modal: Modal | null
  modalStack: Modal[]
  searchMessages: string
  status: string
  syncedAt: number
  online: boolean
  uncertain: boolean
  shortcuts: Record<string, string[]>
  enterSends: boolean
  keysReady: boolean
  sidebar: boolean
  composerMaxLines: number
  timeFormat: string
  showAvatars: boolean
  signature?: Signature
  members: Mention[]
  recording: boolean
  recordingStarted: number
  reactionSource?: { chat: Chat; message: Message }
  nativeReason: string
  forwardSource?: { chat: Chat; message: Message; messages?: Message[] }
  forwardTarget?: Chat
  forwardTargets: Chat[]
  forwardNote: string
  /**
   * The terminal's own app lock: covered until the PIN is checked. Only when the shared lock is on
   * (and never in the demo); a helper too old to know the lock counts as off.
   */
  locked: boolean
  /** Whether the shared lock is turned on in Settings. */
  lockEnabled: boolean
  /** When a wrong-PIN wait ends, in the Client's clock; 0 when there is none. */
  lockRetryAt: number
  /** What the lock sheet says under the field: a wrong PIN, or a lock state it can't read. */
  lockNote: string
  /** A PIN is being checked. */
  unlocking: boolean
  /** The message the unread divider sits above, fixed when the chat opened. */
  unreadAnchor: string
}

export interface CacheEntry {
  messages: Message[]
  hasMore: boolean
  fetchedAt: number
}

export interface FeatureResult {
  lines: string[]
  error: string
  uncertain: boolean
}

let revisions = 0
const nextRev = () => ++revisions

export const emptyDraft = (): Draft => ({ text: "", paths: [], rev: nextRev() })

export const chatKey = (chat: Pick<Chat, "account" | "jid">) => String(sharedChatKey(chat.account, chat.jid))

export { BackendError, safe }

const CACHE_SIZE = 32

/** Chats in each view of the rail, for one account or all. */
export interface ViewCounts {
  all: number
  /** Chats with unread messages, out of the archive. */
  unread: number
  /** Unread messages in those chats, muted ones aside. */
  unreadMessages: number
  reply: number
  groups: number
  archived: number
  pinned: number
  muted: number
  /** Chats that mention you. */
  mentions: number
}

/** Every view's count in one pass, by the shared model's own rules for each view. */
function countViews(chats: readonly Chat[], account: string, out: ViewCounts) {
  out.all = out.unread = out.unreadMessages = out.reply = out.groups = out.archived = out.pinned = out.muted = out.mentions = 0
  for (const chat of chats) {
    if (account && chat.account !== account) continue
    if (chat.pinned) out.pinned++
    if (chat.muted) out.muted++
    if (chat.archived) {
      out.archived++
      continue
    }
    out.all++
    if (chat.unread > 0) {
      out.unread++
      if (!chat.muted) out.unreadMessages += chat.unread
    }
    if (chat.mentioned) out.mentions++
    if (chat.kind === "group") out.groups++
    if (chat.kind === "dm" && chat.last_from_me !== true && Number(chat.timestamp || 0) > 0) out.reply++
  }
}

/** An album's later items draw with its first: they are never a cursor's place. */
function hiddenAt(messages: readonly Message[], index: number) {
  const message = messages[index]
  return !!(message?.album_id && messages[index - 1]?.album_id === message.album_id)
}

/** The newest message a cursor can sit on: the last, or its album's first item. */
export function newestVisible(messages: readonly Message[]) {
  let at = messages.length - 1
  while (at > 0 && hiddenAt(messages, at)) at--
  return at
}

/** A signature of what the rail shows: unchanged chats need no redraw. */
function chatsSignature(chats: readonly Chat[], accounts: readonly Account[]) {
  let signature = ""
  for (const chat of chats) {
    signature += `${chat.account}\u0001${chat.jid}\u0001${chat.last_message_id ?? ""}\u0001${chat.unread}\u0001${chat.timestamp ?? 0}\u0001${chat.preview}\u0001${chat.name}\u0001${chat.archived ? 1 : 0}${chat.pinned ? 1 : 0}${chat.muted ? 1 : 0}${chat.mentioned ? 1 : 0}\u0001${chat.last_status ?? ""}\u0001${chat.typing ?? ""}\u0002`
  }
  for (const account of accounts) {
    signature += `${account.account}${account.ready ? 1 : 0}${account.error ?? ""}\u0003`
  }
  return signature
}

/** A signature of what the timeline shows. */
export function messagesSignature(messages: readonly Message[]) {
  let signature = ""
  for (const message of messages) {
    signature += `${message.id}\u0001${message.text.length}\u0001${message.text.slice(0, 16)}\u0001${message.edited ? 1 : 0}${message.revoked ? 1 : 0}${message.starred ? 1 : 0}\u0001${message.status ?? ""}\u0001`
    for (const reaction of message.reactions ?? []) signature += reaction.emoji + (reaction.from_me ? "!" : "")
    for (const option of message.poll?.options ?? []) signature += option.votes + (option.mine ? "!" : "") + ","
    signature += "\u0002"
  }
  return signature
}

export class Client {
  state: State = {
    accounts: [], chatsReady: false, chatsError: "", selectedIds: [], chats: [], messages: [], selectedMessage: -1, query: "", account: "",
    chatView: "all", messageKind: "", focus: "chats", draft: emptyDraft(), loading: false, busy: false,
    notice: "Loading local chats…", noticeAt: 0, error: false, hasMore: false, modal: null, modalStack: [], searchMessages: "",
    status: "Local history", syncedAt: 0, online: false, uncertain: false, shortcuts: {}, enterSends: true, keysReady: false,
    sidebar: true, composerMaxLines: 0, timeFormat: "auto", showAvatars: false, recording: false, recordingStarted: 0,
    members: [], nativeReason: "", forwardTargets: [], forwardNote: "", unreadAnchor: "",
    locked: false, lockEnabled: false, lockRetryAt: 0, lockNote: "", unlocking: false,
  }
  backend: Backend
  demo: boolean
  scheduler: Scheduler
  now: () => number = () => Date.now()
  /** Copies through the terminal (OSC 52) when wl-copy is missing. */
  osc52: ((text: string) => void) | undefined
  /** The clipboard program, by absolute path: never looked up on PATH. Tests point it at a stand-in. */
  clipboard: string = PROGRAMS.wlCopy
  interactiveLink: ((token: string) => Promise<void>) | undefined
  cache = new Map<string, CacheEntry>()
  private listeners = new Set<() => void>()
  private drafts = new Map<string, Draft>()
  private uncertainTargets = new Set<string>()
  private generation = 0
  private settingsGeneration = 0
  private read: AbortController | undefined
  private prefetching: AbortController | undefined
  private refreshing = false
  /** A store change came during a refresh: one more refresh runs as soon as it ends. */
  private refreshAgain = false
  /** Each store's presence snapshot (who is typing), by store directory. */
  private presence = new Map<string, PresenceSnapshot>()
  /** Which store each account lives in, from the helper's status reply. */
  private accountStores = new Map<string, string>()
  /** The wall clock in seconds, for presence times (wacli writes wall-clock seconds). */
  wallSeconds = () => Math.floor(Date.now() / 1000)
  /** The account stores the quick look watches, from the helper's status reply. */
  storeDirs: string[] = []
  private closed = false
  private chatSignature = ""
  private anchorFor = ""
  private recorder: RecorderLike
  private recordingChat: Chat | undefined
  private recordingReply: Message | undefined

  constructor(backend: Backend, demo = false, recorder?: RecorderLike) {
    this.backend = backend
    this.demo = demo
    this.recorder = recorder ?? new Recorder(backend)
    this.scheduler = createScheduler(2)
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Applies a change and tells subscribers, unless nothing in it differs. */
  set(patch: Partial<State>) {
    if (this.closed) return
    let changed = false
    for (const key of Object.keys(patch) as (keyof State)[]) {
      if (this.state[key] !== patch[key]) {
        changed = true
        break
      }
    }
    if (!changed) return
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }

  notice(text: string, error = false) {
    this.set({ notice: safe(text, 500), error, noticeAt: this.now() })
  }

  /** A read, through the scheduler: at most two at a time, the visible chat first. */
  readCall(command: string, payload: Record<string, unknown>, priority: Priority = "foreground", signal?: AbortSignal) {
    return this.scheduler.run(priority, () => this.call(command, payload, signal), signal)
  }

  /** Bumped whenever the lock engages: a read that started before it is never shown after it. */
  private lockEpoch = 0

  /**
   * Every helper call the Client makes. While locked only `app-lock` and `status` go; a read that
   * was already running when the lock engaged is dropped when it answers. A write that was already
   * running finishes as it would have: its outcome is its own.
   */
  call(command: string, payload: Record<string, unknown> = {}, signal?: AbortSignal): Promise<Reply> {
    if (this.state.locked && command !== "app-lock" && command !== "status") return Promise.reject(new BackendError(LOCKED))
    const epoch = this.lockEpoch
    const write = isWrite(command, payload)
    return this.backend.call(command, payload, signal).then((reply) => {
      if (!write && epoch !== this.lockEpoch && command !== "app-lock") throw new BackendError(LOCKED)
      return reply
    })
  }

  async start() {
    // The lock is asked about first: with it on, nothing is read until the PIN is checked.
    if (!this.demo) await this.lockStatus(true)
    void this.loadSettings()
    await this.refresh()
    if (this.demo && this.state.chats[0]) await this.choose(this.state.chats[0])
    // Startup never waits for the account's network status probe.
    this.call("status", {}).then((reply) => {
      this.onStatus?.(reply)
      const online = reply.authenticated === true && reply.online === true
      this.set({
        online,
        status: this.demo ? "Demo · no WhatsApp writes" : reply.authenticated === true ? (online ? "Sync online" : "Offline · local history") : "Setup needed · open OmaWhatsApp Accounts",
      })
    }).catch(() => this.set({ status: "Status unavailable · local history" }))
  }

  async loadSettings() {
    const generation = ++this.settingsGeneration
    try {
      const reply = await this.readCall("settings", { account: this.state.selected?.account ?? "" })
      if (generation !== this.settingsGeneration) return
      const settings = readSettings(reply)
      this.applyLock(readAppLock(reply))
      this.set({
        signature: settings.signature, shortcuts: settings.shortcuts, enterSends: settings.enterSends, keysReady: true,
        composerMaxLines: settings.composerMaxLines, timeFormat: settings.timeFormat, showAvatars: settings.showAvatars,
      })
    } catch {
      if (this.state.locked) return
      this.notice("Keyboard settings could not load. Press Ctrl+R to try again; text sending stays paused.", true)
    }
  }

  /**
   * The rail's chats for the account, query and view, kept while none of them changes, with every
   * view's count worked out in the same pass: a frame asks as often as it likes for free. Never
   * change the array it returns.
   */
  filteredChats() {
    const state = this.state
    const memo = this.railMemo
    if (memo.chats === state.chats && memo.account === state.account && memo.query === state.query && memo.view === state.chatView) return memo.result
    const view = state.chatView
    const base = filterChats(state.chats, state.account, state.query, 500, view === "pinned" || view === "muted" ? "all" : view)
    memo.result = view === "pinned" || view === "muted" ? base.filter((chat) => (view === "pinned" ? chat.pinned === true : chat.muted === true)) : base
    if (memo.chats !== state.chats || memo.account !== state.account) countViews(state.chats, state.account, memo.counts)
    memo.chats = state.chats
    memo.account = state.account
    memo.query = state.query
    memo.view = view
    return memo.result
  }

  /** How many chats each view holds for the chosen account, the query aside: the segments' counts. */
  viewCounts(): Readonly<ViewCounts> {
    this.filteredChats()
    return this.railMemo.counts
  }

  private railMemo: { chats: Chat[] | null; account: string; query: string; view: string; result: Chat[]; counts: ViewCounts } = {
    chats: null, account: "", query: "", view: "", result: [], counts: { all: 0, unread: 0, unreadMessages: 0, reply: 0, groups: 0, archived: 0, pinned: 0, muted: 0, mentions: 0 },
  }

  // Where the open timeline stopped following, and the index it was found at last.
  private away = { id: "", index: -1, messages: null as Message[] | null, count: 0 }

  /**
   * Messages from others that arrived after `id`, the newest one on screen when the view stopped
   * following: the "N new" of Jump to latest. Cheap to ask every frame.
   */
  newSince(id: string) {
    const messages = this.state.messages
    const away = this.away
    if (!id) return 0
    if (away.id === id && away.messages === messages) return away.count
    let index = away.id === id && messages[away.index]?.id === id ? away.index : -1
    if (index < 0) {
      for (let at = messages.length - 1; at >= 0; at--) {
        if (messages[at]!.id === id) {
          index = at
          break
        }
      }
    }
    let count = 0
    if (index >= 0) for (let at = index + 1; at < messages.length; at++) if (!messages[at]!.from_me && !hiddenAt(messages, at)) count++
    away.id = id
    away.index = index
    away.messages = messages
    away.count = count
    return count
  }

  /** Failed refreshes in a row: the poll waits longer after each, up to a minute. */
  failures = 0
  /** When the next poll may run, in the Client's clock. */
  nextPollAt = 0

  /** Whether the 5 s poll should run now: never while locked, during a write, a recording or a dialog. */
  pollDue() {
    const state = this.state
    return !this.closed && !state.locked && !state.busy && !state.recording && !state.modal && this.now() >= this.nextPollAt
  }

  // ─── The app lock ──────────────────────────────────────────────────────

  /** Minutes without a key or a tap before the terminal locks itself: the shared preference; 0 never. */
  lockTimeout = 15
  /** When a key or a tap last came, in the Client's clock. */
  lastActive = 0
  /** When the shared lock was last asked about: at most every 5 s. */
  private lockAskedAt = -Infinity

  /** A key or a tap: the idle clock starts again. */
  touch() {
    this.lastActive = this.now()
  }

  /**
   * Reads the shared lock's state from the helper. At start (`starting`) an enabled lock covers
   * the terminal; later, the shared lock engaging (Lock now on the desktop, its idle timer, a
   * restart) covers it too. A helper that does not know `app-lock` means no lock; any other
   * failure at start, or while the lock is on, keeps the terminal covered.
   */
  async lockStatus(starting = false) {
    if (this.demo || this.closed) return
    this.lockAskedAt = this.now()
    try {
      const lock = readAppLock(await this.backend.call("app-lock", { action: "status" }))
      if (!lock.known) throw new BackendError("The lock's state could not be read.")
      if (starting && lock.enabled) this.lock("")
      else if (this.state.locked && this.state.lockNote === UNREADABLE) this.set({ lockNote: "" })
      this.applyLock(lock)
    } catch (error) {
      if (error instanceof BackendError && error.unsupported) {
        // A helper that predates the app lock: there is no lock to watch for.
        this.lockSupported = false
        return
      }
      if (starting || this.state.lockEnabled) this.lock(UNREADABLE)
    }
  }

  /** Disabling ends the previous lock cycle, including a desktop lock left on after PIN check. */
  private clearDisabledLock() {
    this.sharedLocked = false
    if (this.state.locked || this.state.lockEnabled) {
      this.set({ locked: false, lockEnabled: false, unlocking: false, lockNote: "", lockRetryAt: 0 })
    }
  }

  /** What a reply says of the shared lock: on or off, engaged or not, and its timeout. */
  private applyLock(lock: ReturnType<typeof readAppLock>) {
    if (this.demo || !lock.known) return
    if (lock.timeout !== undefined) this.lockTimeout = lock.timeout
    if (!lock.enabled) {
      // Turned off in Settings (which needs the PIN), or its file removed: nothing is covered.
      const was = this.state.locked
      this.clearDisabledLock()
      if (was) void this.refresh()
      return
    }
    this.set({ lockEnabled: true })
    // The shared lock engaging (it was off, now it is on) covers the terminal. Staying on does
    // not: the terminal unlocks with `check`, which leaves the desktop locked, and must not then
    // lock itself again at the next look.
    const engaged = lock.locked && !this.sharedLocked
    this.sharedLocked = lock.locked
    if (engaged && !this.state.locked) this.lock("")
    if (this.state.locked && lock.retryAfter > 0) this.set({ lockRetryAt: this.now() + lock.retryAfter * 1000 })
  }

  /**
   * The 5 s poll's part: the shared lock, asked about whether it is on or off, and the idle
   * timeout while it is on. Asking while it is off is what notices the lock being turned on and
   * engaged at the desktop while a chat is open here.
   */
  lockPoll() {
    if (this.demo || this.closed || !this.lockSupported) return
    if (this.state.lockEnabled && !this.state.locked && this.lockTimeout > 0 && this.lastActive && this.now() - this.lastActive >= this.lockTimeout * 60000) {
      // The terminal's idle timer covers only the terminal: the desktop keeps its own.
      this.lock("")
      return
    }
    if (this.now() - this.lockAskedAt >= 5000) void this.lockStatus()
  }

  /** False once the helper has said it does not know `app-lock`: nothing to poll then. */
  private lockSupported = true

  /** Whether the shared lock was engaged at the last look. */
  private sharedLocked = false

  /** The chat that was open when the lock engaged, by key only. */
  private relock = ""

  /** Called with the helper's status reply at start: the quick store look takes its stores from it. */
  onStatus: ((reply: Reply) => void) | undefined

  /** Called when the lock engages, after everything private is dropped: the view drops its pictures. */
  onLock: (() => void) | undefined

  /**
   * Covers the terminal: every read stops, and everything read is dropped from memory (chats,
   * messages, the cache, open dialogs and what they hold). A recording is discarded; drafts stay.
   * With `shared` (Lock now) the desktop is locked too.
   */
  lock(note: string, shared = false) {
    if (this.demo || this.closed) return
    if (shared) void this.backend.call("app-lock", { action: "lock" }).catch(() => {})
    if (this.state.locked) {
      if (note !== this.state.lockNote) this.set({ lockNote: note })
      return
    }
    this.lockEpoch++
    this.generation++
    this.read?.abort()
    this.prefetching?.abort()
    this.reading = false
    this.cache.clear()
    this.chatSignature = ""
    if (this.state.recording) void this.stopRecording(true)
    const selected = this.state.selected
    if (selected) this.drafts.set(chatKey(selected), this.state.draft)
    // Only which chat was open is kept, to open it again after the PIN: not its name or preview.
    this.relock = selected ? chatKey(selected) : ""
    this.set({
      locked: true, lockEnabled: true, lockNote: note, unlocking: false, selected: undefined, draft: emptyDraft(),
      chats: [], messages: [], selectedIds: [], selectedMessage: -1, chatsReady: false, accounts: [], members: [], hasMore: false,
      modal: null, modalStack: [], reactionSource: undefined, forwardSource: undefined, forwardTarget: undefined, forwardTargets: [], forwardNote: "",
      searchMessages: "", query: "", notice: "", error: false, loading: false, unreadAnchor: "",
    })
    this.onLock?.()
  }

  /**
   * Checks a PIN with the helper's `check`, which keeps the shared throttle and never unlocks the
   * desktop. The PIN goes only on the helper's stdin. True when it was right.
   */
  async unlock(pin: string) {
    if (!this.state.locked || this.state.unlocking || !pin || this.state.lockRetryAt > this.now()) return false
    this.set({ unlocking: true, lockNote: "" })
    try {
      const reply = await this.backend.call("app-lock", { action: "check", pin })
      const lock = readAppLock(reply)
      if (reply.verified === true) {
        this.sharedLocked = lock.locked
        this.lastActive = this.now()
        this.set({ locked: false, unlocking: false, lockNote: "", lockRetryAt: 0 })
        void this.loadSettings()
        await this.refresh()
        const again = this.state.chats.find((chat) => chatKey(chat) === this.relock)
        this.relock = ""
        if (again) await this.choose(again)
        return true
      }
      this.set({ unlocking: false, lockRetryAt: lock.retryAfter > 0 ? this.now() + lock.retryAfter * 1000 : 0, lockNote: lock.retryAfter > 0 ? "" : "That PIN is not right." })
      return false
    } catch (error) {
      if (error instanceof BackendError && /not on/i.test(error.message)) {
        // Turned off meanwhile: nothing is covered any more.
        this.clearDisabledLock()
        await this.refresh()
        return true
      }
      this.set({ unlocking: false, lockNote: safe(error instanceof Error ? error.message : "The PIN could not be checked.", 200) })
      return false
    }
  }


  async refresh() {
    if (this.refreshing || this.closed || this.state.locked) return
    this.refreshing = true
    try {
      const reply = await this.readCall("chats", {})
      const { chats, accounts } = readChats(reply)
      this.failures = 0
      this.nextPollAt = 0
      const signature = chatsSignature(chats, accounts)
      if (signature !== this.chatSignature || !this.state.chatsReady) {
        this.chatSignature = signature
        const selected = this.state.selected
        const fresh = selected ? chats.find((chat) => chatKey(chat) === chatKey(selected)) : undefined
        this.set({ ...(fresh ? { selected: fresh } : {}), chats, chatsReady: true, chatsError: "", accounts, syncedAt: this.now() })
        // The helper's rail knows nothing of typing: the presence snapshot puts it back.
        this.decorateTyping()
      }
      const selected = this.state.selected
      // With no chat open, the home screen and the rail say what to do: no notice is needed.
      if (!selected) {
        if (this.state.notice === "Loading local chats…") this.set({ notice: "" })
      } else if (chats.some((chat) => chatKey(chat) === chatKey(selected))) {
        await this.refreshMessages()
      }
    } catch (error) {
      if (this.state.locked) return
      this.failures++
      this.nextPollAt = this.now() + Math.min(60000, 5000 * 2 ** Math.min(4, this.failures))
      if (!this.state.chatsReady) this.set({ chatsError: friendly(error) })
      this.fail(error)
    } finally {
      this.refreshing = false
      if (this.refreshAgain) {
        this.refreshAgain = false
        if (this.pollDue()) void this.refresh()
      }
    }
  }

  /**
   * A store on disk changed (a message landed, a receipt, an edit): refresh now when the poll
   * could run, so it shows within a fraction of a second. A change during a refresh runs one
   * more after it; under a dialog, a write or the lock it waits for the poll as before.
   */
  /** The helper's status accounts: which store each account's presence lives in. */
  setAccountStores(accounts: unknown) {
    this.accountStores.clear()
    for (const account of Array.isArray(accounts) ? accounts.slice(0, 64) : []) {
      if (!account || typeof account !== "object") continue
      const name = String((account as Record<string, unknown>).account ?? "")
      const store = String((account as Record<string, unknown>).store ?? "")
      if (name && store.startsWith("/")) this.accountStores.set(name, store)
    }
    this.decorateTyping()
  }

  /** A store's presence.json changed: who is typing there now. */
  applyPresence(store: string, text: string) {
    if (this.demo) return
    const snapshot = parsePresence(text)
    if (snapshot) this.presence.set(store, snapshot)
    else this.presence.delete(store)
    this.decorateTyping()
  }

  /** The quick look's tick: a typing indicator ends after its time, as on the phone. */
  presenceTick() {
    if (this.presence.size) this.decorateTyping()
  }

  /** Who is typing in `chat`: "" for nobody; in a group, the typer's name (else "Someone"). */
  private typingFor(chat: Chat, now: number) {
    const store = this.accountStores.get(chat.account) ?? (this.presence.size === 1 ? [...this.presence.keys()][0]! : "")
    const typers = typingIn(this.presence.get(store) ?? null, chat.jid, now)
    if (!typers.length) return ""
    if (!(chat.kind === "group" || chat.jid.endsWith("@g.us"))) return "typing"
    const jid = typers[0]!.jid
    const open = this.state.selected && chatKey(this.state.selected) === chatKey(chat)
    const known = open ? this.state.messages.findLast((message) => message.sender_jid === jid && message.sender)?.sender : undefined
    return safe(known || "Someone", 64)
  }

  /** Puts who is typing on each chat (and the open one), redrawing only what changed. */
  private decorateTyping() {
    if (this.demo || this.closed || this.state.locked) return
    const now = this.wallSeconds()
    let changed = false
    const chats = this.state.chats.map((chat) => {
      const typing = this.typingFor(chat, now)
      if ((chat.typing ?? "") === typing) return chat
      changed = true
      const next: Chat = { ...chat }
      if (typing) next.typing = typing
      else delete next.typing
      return next
    })
    if (!changed) return
    const selected = this.state.selected
    const fresh = selected ? chats.find((chat) => chatKey(chat) === chatKey(selected)) : undefined
    this.set({ chats, ...(fresh ? { selected: fresh } : {}) })
  }

  storeChanged() {
    if (this.demo || this.closed || this.state.locked) return
    if (this.refreshing) {
      this.refreshAgain = true
      return
    }
    if (this.pollDue()) void this.refresh()
  }

  /**
   * The poll's look at the open chat: the newest page, merged by id into what's loaded, so older
   * pages and the cursor stay where they are. A read you started is never cancelled for it.
   */
  async refreshMessages() {
    const chat = this.state.selected
    if (!chat || chat.new_contact) return
    if (this.reading) return
    const previous = this.state.messages
    if (previous.length <= PAGE_HINT || this.state.searchMessages || this.state.messageKind) return this.loadMessages(false, true)
    const generation = this.generation
    try {
      const reply = await this.readCall("messages", { account: chat.account, jid: chat.jid, query: "", kind: "" })
      if (generation !== this.generation || this.state.modal || this.reading || this.state.messages !== previous) return
      const page = readMessages(reply).messages
      const merged = mergeNewest(previous, page)
      if (merged === previous) return
      const selectedId = previous[this.state.selectedMessage]?.id
      const index = selectedId ? merged.findIndex((message) => message.id === selectedId) : -1
      this.set({ messages: merged as Message[], selectedMessage: index >= 0 ? index : newestVisible(merged) })
    } catch {
      // The next poll tries again.
    }
  }

  async choose(chat: Chat) {
    if (this.state.selected) this.drafts.set(chatKey(this.state.selected), this.state.draft)
    this.generation++
    this.read?.abort()
    const key = chatKey(chat)
    const cached = this.cache.get(key)
    this.anchorFor = chat.unread > 0 ? key : ""
    // Until the fresh page lands, the cursor that sits on the newest message moves with it.
    this.opening = key
    this.set({
      selected: chat, selectedIds: [], messages: cached?.messages ?? [], selectedMessage: cached ? newestVisible(cached.messages) : -1,
      searchMessages: "", focus: "compose", keysReady: false, signature: undefined, draft: this.drafts.get(key) ?? emptyDraft(),
      loading: false, hasMore: cached?.hasMore ?? false, uncertain: this.uncertainTargets.has(key), modal: null, modalStack: [],
      unreadAnchor: cached && chat.unread > 0 ? unreadAnchorId([...cached.messages].reverse(), chat.unread) : "",
    })
    await Promise.all([this.loadMessages(), this.loadSettings()])
  }

  async loadMessages(older = false, quiet = false) {
    const chat = this.state.selected
    if (!chat) return
    if (chat.new_contact) {
      this.notice("New conversation with a locally known contact. The first message needs recipient confirmation.")
      return
    }
    // A quiet look never cancels a read you started.
    if (quiet && this.reading) return
    this.read?.abort()
    const read = (this.read = new AbortController())
    const generation = ++this.generation
    const previous = this.state.messages
    const selectedId = previous[this.state.selectedMessage]?.id
    if (!quiet) this.set({ loading: true })
    if (!quiet) this.reading = true
    try {
      const payload: Record<string, unknown> = { account: chat.account, jid: chat.jid, query: this.state.searchMessages, kind: this.state.messageKind }
      // The helper pages by the oldest loaded message's time and id, as the desktop does.
      const oldest = previous[0]
      if (older && oldest) payload.before = { ts: oldest.timestamp, id: oldest.id }
      const reply = await this.readCall("messages", payload, "foreground", read.signal)
      if (generation !== this.generation) return
      // Keep an open action or review dialog anchored to its visible source.
      if (this.state.modal) return
      const page = readMessages(reply)
      const messages = older ? prependOlder(previous, page.messages) : page.messages
      const key = chatKey(chat)
      if (!older && !this.state.searchMessages && !this.state.messageKind) {
        this.remember(key, { messages, hasMore: page.hasMore, fetchedAt: this.now() })
      }
      if (this.anchorFor === key) {
        this.anchorFor = ""
        this.set({ unreadAnchor: unreadAnchorId([...messages].reverse(), chat.unread) })
      }
      if (quiet && messagesSignature(messages) === messagesSignature(previous) && page.hasMore === this.state.hasMore) return
      // A chat being opened lands on its newest message, even when its cached page was older; a
      // cursor the user moved while it loaded stays where they put it.
      const opening = !older && this.opening === key && (!selectedId || selectedId === previous[newestVisible(previous)]?.id)
      if (!older && this.opening === key) this.opening = ""
      const index = opening ? -1 : selectedId ? messages.findIndex((message) => message.id === selectedId) : -1
      this.set({ messages, selectedMessage: index >= 0 ? index : newestVisible(messages), hasMore: page.hasMore })
      // Opening a chat is quiet: the timeline's first card says reading here sends no receipt.
      if (!this.state.busy && !quiet && this.state.uncertain) {
        this.notice("Previous send outcome is uncertain. Check the conversation, then use /reviewed.")
      }
    } catch (error) {
      if (!read.signal.aborted && generation === this.generation) this.fail(error)
    } finally {
      if (!quiet && this.read === read) this.reading = false
      if (generation === this.generation && !quiet) this.set({ loading: false })
    }
  }

  /** A read the user started is running: polls leave it alone. */
  private reading = false
  /** The chat whose first fresh page is still on its way. */
  private opening = ""

  private remember(key: string, entry: CacheEntry) {
    this.cache.delete(key)
    this.cache.set(key, entry)
    while (this.cache.size > CACHE_SIZE) {
      const oldest = this.cache.keys().next().value
      if (oldest === undefined) break
      this.cache.delete(oldest)
    }
  }

  /** Loads a chat's newest page into the cache, read-only and abortable, one at a time. */
  async prefetch(chat: Chat) {
    const key = chatKey(chat)
    const cached = this.cache.get(key)
    if (chat.new_contact || (cached && this.now() - cached.fetchedAt < 30000) || (this.state.selected && chatKey(this.state.selected) === key)) return
    this.prefetching?.abort()
    const read = (this.prefetching = new AbortController())
    try {
      const reply = await this.readCall("messages", { account: chat.account, jid: chat.jid, query: "", kind: "" }, "prefetch", read.signal)
      if (read.signal.aborted) return
      const page = readMessages(reply)
      this.remember(key, { messages: page.messages, hasMore: page.hasMore, fetchedAt: this.now() })
    } catch {
      // A guess that failed costs nothing: the chat loads normally when opened.
    } finally {
      if (this.prefetching === read) this.prefetching = undefined
    }
  }

  /** One chat's local matches for a query, for search everything. */
  async searchChat(chat: Chat, query: string, signal: AbortSignal) {
    const reply = await this.readCall("messages", { account: chat.account, jid: chat.jid, query, kind: "" }, "search", signal)
    return readMessages(reply).messages
  }

  /** Known people for a query on the account the finder shows. */
  async people(query: string, account = this.peopleAccount()) {
    const reply = await this.readCall("contacts-search", { account, query })
    return readPeople(reply).map((person): Chat => ({
      jid: person.jid, name: person.name, account, preview: person.phone || "Local contact", unread: 0,
      ...(person.hasChat ? {} : { new_contact: true }), ...(person.phone ? { phone: person.phone } : {}),
    }))
  }

  peopleAccount() {
    return this.state.account || this.state.selected?.account || this.state.chats[0]?.account || ""
  }

  draft(text: string) {
    this.set({ draft: { ...this.state.draft, text: Array.from(text).slice(0, 4096).join(""), rev: nextRev() } })
  }

  message() {
    return this.state.messages[this.state.selectedMessage]
  }

  openModal(modal: Modal) {
    const current = this.state.modal
    this.set({ modal, modalStack: current && current !== modal ? [...this.state.modalStack, current] : this.state.modalStack })
  }

  /** Closes the top dialog, back to the one it was opened from. */
  closeModal() {
    const stack = this.state.modalStack
    this.set({ modal: stack.length ? stack[stack.length - 1]! : null, modalStack: stack.slice(0, -1) })
  }

  cycleAccount() {
    const names = [...new Set(["", ...this.state.accounts.map((account) => account.account), ...this.state.chats.map((chat) => chat.account)])]
    this.set({ account: names[(names.indexOf(this.state.account) + 1) % names.length]!, focus: "chats" })
  }

  toggleSelection() {
    const message = this.message()
    if (!message) return
    const ids = this.state.selectedIds
    this.set({ selectedIds: ids.includes(message.id) ? ids.filter((id) => id !== message.id) : [...ids, message.id].slice(0, 50) })
  }

  selectedMessages() {
    return this.state.messages.filter((message) => this.state.selectedIds.includes(message.id))
  }

  /** Copies text; true when it reached the clipboard. A failure is a notice, never a crash. */
  async copySelection(text: string) {
    try {
      const how = this.demo ? "demo" : await copyText(text, this.osc52, this.clipboard)
      this.notice(how === "demo" ? "Synthetic copy · system clipboard unchanged" : how === "osc52" ? "Copied through the terminal (OSC 52)" : "Selection copied")
      return true
    } catch (error) {
      this.fail(error)
      return false
    }
  }

  async copy() {
    const selected = this.selectedMessages()
    const current = this.message()
    const messages = selected.length ? selected : current ? [current] : []
    if (!messages.length) return
    this.set({ modal: null, modalStack: [] })
    try {
      const how = this.demo ? "demo" : await copyText(messages.map((message) => message.text || message.filename || "[attachment]").join("\n\n"), this.osc52, this.clipboard)
      this.notice(how === "demo" ? "Synthetic copy preview · system clipboard unchanged" : how === "osc52" ? "Copied through the terminal (OSC 52)" : "Copied selected message text")
    } catch (error) {
      this.fail(error)
    }
  }

  action(action: string) {
    const message = this.message()
    if (!message) return
    if (action === "reply") this.set({ draft: { ...this.state.draft, reply: message, edit: undefined, rev: nextRev() }, focus: "compose", modal: null, modalStack: [] })
    if (action === "edit" && message.from_me && !message.media_type && !message.revoked) {
      if (this.state.draft.text || this.state.draft.paths.length) {
        this.notice("Finish or /cancel the current draft before editing a message.", true)
        this.set({ modal: null, modalStack: [] })
        return
      }
      this.set({ draft: { text: message.text, edit: message, paths: [], rev: nextRev() }, focus: "compose", modal: null, modalStack: [] })
    }
    if (action === "react" && this.state.selected) {
      this.set({ modal: "react", modalStack: [], reactionSource: { chat: { ...this.state.selected }, message: { ...message } } })
    }
  }

  async command(text: string): Promise<boolean> {
    if (!text.startsWith("/") || text.startsWith("//")) return false
    const [name, ...parts] = text.trim().split(/\s+/)
    const rest = parts.join(" ")
    switch (name) {
      case "/view":
        if (["all", "archived", "pinned", "muted", "groups", "reply", "unread"].includes(rest)) this.set({ chatView: rest as ChatView, focus: "chats" })
        else this.notice("Use /view all, unread, archived, groups, reply, pinned or muted.", true)
        break
      case "/media":
        this.set({ messageKind: rest || "media" })
        await this.loadMessages()
        break
      case "/features":
        this.openModal("features")
        break
      case "/help":
        this.openModal("help")
        break
      case "/refresh":
        await this.refresh()
        break
      case "/unread":
        this.set({ chatView: this.state.chatView === "unread" ? "all" : "unread", focus: "chats" })
        break
      case "/account":
        this.set({ account: rest, focus: "chats" })
        break
      case "/search":
        if (!this.state.selected) {
          this.openModal("globalSearch")
          break
        }
        this.set({ searchMessages: rest })
        await this.loadMessages()
        break
      case "/detach":
        await this.detach(Number(rest) - 1)
        break
      case "/attach":
        if (rest) this.attach(rest)
        else this.openModal("attach")
        break
      case "/cancel":
        await this.discardDraft()
        break
      case "/reviewed":
        if (this.state.selected) this.uncertainTargets.delete(chatKey(this.state.selected))
        this.saveUncertain()
        this.set({ uncertain: false })
        this.notice("Outcome reviewed. Sending is available again.")
        break
      case "/quit":
        this.openModal("quit")
        break
      default:
        this.notice("Unknown command. Use /help. Prefix a message with // to send a leading slash.", true)
    }
    return true
  }

  async detach(index: number) {
    if (this.state.busy) return
    const draft = this.state.draft
    const path = draft.paths[index]
    if (!path) {
      this.notice("Choose a staged attachment number, starting at 1.", true)
      return
    }
    const account = this.state.selected?.account ?? ""
    this.set({ draft: { ...draft, paths: draft.paths.filter((_, at) => at !== index), rev: nextRev() } })
    try {
      await this.call("discard-stage", { path, account })
    } catch {
      // The helper refuses original files; only its own staged copies are removed.
    }
    this.notice("Attachment removed from the draft; original files are kept.")
  }

  attach(path: string) {
    const selected = this.state.selected
    if (!selected) return this.notice("Choose a chat first.", true)
    if (selected.new_contact) return this.notice("Send a first text message before attaching files in a new conversation.", true)
    if (this.state.draft.voice) return this.notice("Send or /cancel the voice draft before adding files.", true)
    if (this.state.draft.edit) return this.notice("Finish or /cancel the message edit before adding files.", true)
    if (this.state.draft.paths.length >= 10) return this.notice("Up to 10 attachments per send.", true)
    this.set({ draft: { ...this.state.draft, paths: [...this.state.draft.paths, path], rev: nextRev() }, modal: null, modalStack: [], focus: "compose" })
    this.notice("Attachment staged. Enter reviews the exact recipient before sending.")
  }

  async submit() {
    if (this.state.busy) return
    const text = this.state.draft.text
    if (text.startsWith("/") && !text.startsWith("//")) {
      this.draft("")
      await this.command(text)
      return
    }
    if (!this.state.selected) return this.notice("Choose a chat first.", true)
    if (this.state.uncertain) return this.notice("Check the last send in the conversation, then use /reviewed before sending again.", true)
    if (!text.trim() && !this.state.draft.paths.length && !this.state.draft.voice) return
    if (this.state.draft.paths.length && (this.state.draft.mentions ?? []).some((mention) => text.includes("@" + mention.name))) {
      return this.notice("Mentions need a text message; captions cannot tag people.", true)
    }
    this.set({ modal: "confirm", modalStack: [] })
  }

  async send() {
    if (this.state.busy || this.state.uncertain || this.state.modal !== "confirm") return
    const chat = this.state.selected
    if (!chat) return
    const draft = this.state.draft
    const target = chatKey(chat)
    const plan = sendPlan(chat, draft, this.outgoingText())
    this.set({ busy: true, modal: null, modalStack: [] })
    this.writing = target
    try {
      const result = await this.call(plan.command, plan.payload)
      const active = !!this.state.selected && chatKey(this.state.selected) === target
      if (active && this.state.draft.rev === draft.rev) this.set({ draft: emptyDraft() })
      if (chat.new_contact && this.state.selected && chatKey(this.state.selected) === target) {
        const jid = typeof result.chat_jid === "string" && result.chat_jid ? result.chat_jid : typeof result.jid === "string" && result.jid ? result.jid : chat.jid
        this.set({ selected: { ...chat, jid: safe(jid, 256), new_contact: false } })
      }
      if (this.drafts.get(target)?.rev === draft.rev) this.drafts.delete(target)
      this.notice("Sent · no automatic retries")
      if (active) await this.loadMessages()
    } catch (error) {
      if (error instanceof BackendError && error.partial) {
        const remaining: Draft = { ...draft, paths: error.partial.remaining_paths, text: "", reply: undefined, rev: nextRev() }
        if (this.state.selected && chatKey(this.state.selected) === target && this.state.draft.rev === draft.rev) this.set({ draft: remaining })
        if (this.drafts.get(target)?.rev === draft.rev) this.drafts.set(target, remaining)
      } else if (error instanceof BackendError && error.abandoned && (draft.paths.length || draft.voice)) {
        // The helper was stopped without saying what went: every attachment may be delivered, so
        // none stays staged for a second send. The text stays, to copy if it did not go.
        const kept: Draft = { ...draft, paths: [], voice: undefined, rev: nextRev() }
        if (this.state.selected && chatKey(this.state.selected) === target && this.state.draft.rev === draft.rev) this.set({ draft: kept })
        if (this.drafts.get(target)?.rev === draft.rev) this.drafts.set(target, kept)
      }
      if (error instanceof BackendError && error.uncertain) this.markUncertain(target)
      this.fail(error)
    } finally {
      this.writing = undefined
      this.set({ busy: false })
    }
  }

  /** A write to this chat ended with an unknown outcome: every write to it waits for /reviewed. */
  private markUncertain(target: string) {
    this.uncertainTargets.add(target)
    this.saveUncertain()
    if (this.state.selected && chatKey(this.state.selected) === target) this.set({ uncertain: true })
  }

  async react(emoji: string) {
    const source = this.state.reactionSource
    if (!source || this.state.modal !== "react" || this.state.busy) return
    const { chat, message } = source
    const target = chatKey(chat)
    if (this.uncertainTargets.has(target)) {
      this.set({ modal: null, modalStack: [], reactionSource: undefined })
      return this.notice("Check the last send in the conversation, then use /reviewed before reacting.", true)
    }
    this.set({ busy: true, modal: null, modalStack: [], reactionSource: undefined })
    this.writing = target
    try {
      await this.call("react", { account: chat.account, jid: chat.jid, id: message.id, emoji })
      this.notice("Reaction updated")
      await this.loadMessages()
    } catch (error) {
      if (error instanceof BackendError && error.uncertain) this.markUncertain(target)
      this.fail(error)
    } finally {
      this.writing = undefined
      this.set({ busy: false })
    }
  }

  async openNative() {
    this.set({ modal: null, modalStack: [] })
    try {
      await this.call("launch", {})
      this.notice("Native OmaWhatsApp opened. Your terminal draft is kept here.")
    } catch (error) {
      this.fail(error)
    }
  }

  native(reason: string) {
    this.set({ nativeReason: reason })
    this.openModal("native")
  }

  outgoingText() {
    const draft = this.state.draft
    const value = draft.text.startsWith("//") ? draft.text.slice(1) : draft.text
    const signature = this.state.signature
    if (draft.edit || draft.voice || !signature?.enabled || !signature.name || !value.trim()) return value
    return String(signedText(value, signature))
  }

  async mentionMembers() {
    const chat = this.state.selected
    if (!chat || (chat.kind !== "group" && !chat.jid.endsWith("@g.us"))) return this.notice("Mentions are available in group conversations.", true)
    if (this.state.draft.edit || this.state.draft.voice || this.state.draft.paths.length) return this.notice("Mentions need a text draft.", true)
    this.set({ modal: "mentions", modalStack: [], members: [] })
    try {
      const reply = await this.readCall("members", { account: chat.account, jid: chat.jid, query: "" })
      if (this.state.modal === "mentions" && this.state.selected && chatKey(this.state.selected) === chatKey(chat)) {
        this.set({ members: readMembers(reply).map((member) => ({ jid: member.jid, name: member.name })) })
      }
    } catch (error) {
      this.fail(error)
    }
  }

  addMention(jid: string) {
    const member = this.state.members.find((item) => item.jid === jid)
    if (!member) return
    const mentions = this.state.draft.mentions ?? []
    if (mentions.length >= 32) return this.notice("Up to 32 mentions per message.", true)
    this.set({
      draft: { ...this.state.draft, text: (this.state.draft.text + "@" + member.name + " ").slice(0, 4096), mentions: [...mentions.filter((item) => item.jid !== jid), member], rev: nextRev() },
      modal: null, modalStack: [], focus: "compose",
    })
  }

  async discardDraft() {
    const draft = this.state.draft
    const account = this.state.selected?.account ?? ""
    for (const path of draft.paths) {
      try {
        await this.call("discard-stage", { path, account })
      } catch {
        // The helper refuses original files.
      }
    }
    if (draft.voice) {
      try {
        await this.call("voice-draft", { action: "discard", path: draft.voice, account })
      } catch {
        // Nothing to clean up.
      }
    }
    this.set({ draft: emptyDraft(), modal: null, modalStack: [] })
  }

  async linkAccount(name: string) {
    if (this.demo) return { ok: true, notice: "Synthetic demo: account linking was not started." }
    if (!this.interactiveLink) throw new Error("Interactive linking is unavailable in this renderer.")
    const reply = await this.call("prepare-link", { name, authorization: "interactive" })
    const token = readLinkToken(reply)
    if (!token) throw new Error("A private account-link handoff could not be prepared.")
    await this.interactiveLink(token)
    await this.refresh()
    return { ok: true, notice: "Account linking finished. Check Account and sync status." }
  }

  async listenVoice() {
    if (!this.state.draft.voice) return
    try {
      await this.recorder.listen(this.state.draft.voice)
    } catch (error) {
      this.fail(error)
    }
  }

  async startRecording() {
    const chat = this.state.selected
    if (!chat || chat.new_contact) return this.notice("Choose an existing chat before recording.", true)
    if (this.hasDrafts() || this.state.busy) return this.notice("Finish or cancel drafts before recording.", true)
    if (this.demo) {
      this.notice("Microphone recording is disabled in the synthetic demo.")
      this.set({ modal: null, modalStack: [] })
      return
    }
    this.set({ busy: true })
    this.recordingChat = { ...chat }
    this.recordingReply = this.state.draft.reply ? { ...this.state.draft.reply } : undefined
    try {
      await this.recorder.start(chat.account)
      this.set({ recording: true, recordingStarted: this.now(), modal: "record" })
      this.notice("Recording microphone · stops after at most five minutes. Choose Stop and review.")
    } catch (error) {
      this.fail(error)
      try {
        await this.recorder.discard(chat.account)
      } catch {
        // Nothing was recorded.
      }
    } finally {
      this.set({ busy: false })
    }
  }

  async stopRecording(discard = false) {
    const chat = this.recordingChat
    if (!chat || this.state.busy) return
    this.set({ busy: true })
    try {
      if (discard) {
        await this.recorder.discard(chat.account)
      } else {
        const path = await this.recorder.stop(chat.account)
        const draft: Draft = { text: "", paths: [], voice: path, reply: this.recordingReply, rev: nextRev() }
        if (this.state.selected && chatKey(this.state.selected) === chatKey(chat)) this.set({ draft, focus: "compose" })
        else this.drafts.set(chatKey(chat), draft)
        this.notice("Voice note recorded. Enter reviews the recipient before sending.")
      }
    } catch (error) {
      this.fail(error)
    } finally {
      this.set({ busy: false, recording: false, modal: null, modalStack: [] })
      this.recordingChat = undefined
      this.recordingReply = undefined
    }
  }

  async paste() {
    const chat = this.state.selected
    if (!chat) return
    try {
      const reply = readPaste(await this.readCall("paste", { account: chat.account, jid: chat.jid }))
      if (!this.state.selected || chatKey(this.state.selected) !== chatKey(chat)) return
      if (reply.kind === "text") this.draft(this.state.draft.text + reply.text)
      else if (reply.kind === "file") this.attach(reply.path)
      else this.notice("Use terminal bracketed paste for text, or Attach for local files.")
    } catch (error) {
      this.fail(error)
    }
  }

  forward() {
    const chat = this.state.selected
    const message = this.message()
    if (!chat || !message) return
    const messages = (this.selectedMessages().length ? this.selectedMessages() : [message]).map((item) => ({ ...item }))
    this.set({ modal: "forward", modalStack: [], forwardSource: { chat: { ...chat }, message: { ...message }, messages }, forwardTarget: undefined, forwardTargets: [], forwardNote: "" })
  }

  async sendForward() {
    const source = this.state.forwardSource
    const targets = this.state.forwardTargets.length ? this.state.forwardTargets : this.state.forwardTarget ? [this.state.forwardTarget] : []
    if (!source || !targets.length || this.state.busy || this.state.modal !== "forwardConfirm" || targets.some((target) => target.account !== source.chat.account)) return
    if (targets.some((target) => this.uncertainTargets.has(chatKey(target)))) {
      return this.notice("Review the uncertain send in each affected recipient before forwarding again.", true)
    }
    const messages = source.messages ?? [source.message]
    this.writing = chatKey(targets[0]!)
    const note = this.state.forwardNote
    const jobs = targets.flatMap((target) => [
      ...messages.map((message) => ({ target, command: "forward", payload: { account: source.chat.account, jid: source.chat.jid, id: message.id, to_jid: target.jid } as Record<string, unknown> })),
      ...(note.trim() ? [{ target, command: "send", payload: { account: target.account, jid: target.jid, text: note, mentions: [] } as Record<string, unknown> }] : []),
    ])
    this.set({ busy: true, modal: null, modalStack: [] })
    let completed = 0
    try {
      for (const job of jobs) {
        await this.call(job.command, job.payload)
        completed++
      }
      this.set({ selectedIds: [] })
      this.notice(`Forward complete · ${completed} operations · no automatic retry`)
    } catch (error) {
      const target = jobs[completed]?.target
      if (error instanceof BackendError && error.uncertain && target) {
        this.uncertainTargets.add(chatKey(target))
        this.saveUncertain()
      }
      this.notice(`${completed} of ${jobs.length} operations confirmed. Stopped; nothing retried. ${error instanceof Error ? error.message : "Request failed."}`, true)
    } finally {
      this.writing = undefined
      this.set({ busy: false, forwardTarget: undefined, forwardTargets: [], forwardSource: undefined, forwardNote: "" })
    }
  }

  /**
   * Runs one reviewed feature exactly once. Star and delete go through each selected message and
   * stop at the first failure; an uncertain outcome is never retried.
   */
  async runFeature(feature: Feature, values: Record<string, string>, context: FeatureContext): Promise<FeatureResult> {
    let payload: Record<string, unknown>
    try {
      payload = featurePayload(feature, values, context)
    } catch (error) {
      return { lines: [], error: safe((error as Error).message), uncertain: false }
    }
    if (this.state.busy) return { lines: [], error: "Wait for the current action to finish.", uncertain: false }
    // A write to a chat (a poll, vote, choice, sticker, star, delete, chat or group action) waits,
    // like a send, while an earlier write there has an unknown outcome; an unknown outcome here
    // locks the chat the same way, across restarts.
    const chatWrite = feature.scope !== "account" && (feature.effect === "whatsapp-write" || feature.effect === "destructive") && context.chat
    const target = chatWrite ? chatKey(chatWrite) : undefined
    if (target && this.uncertainTargets.has(target)) {
      return { lines: [], error: "An earlier write to this chat has an unknown outcome. Check the conversation, then use /reviewed before running this action.", uncertain: true }
    }
    this.set({ busy: true })
    this.writing = target
    const batch = context.messages?.length && ["star", "delete"].includes(feature.command) ? context.messages : undefined
    let completed = 0
    try {
      let reply: unknown
      if (batch) {
        for (const message of batch) {
          await this.call(feature.command, { ...payload, id: message.id })
          completed++
        }
        this.set({ selectedIds: [] })
        reply = { ok: true, completed }
      } else if (feature.id === "link") {
        reply = await this.linkAccount(String(payload.name))
      } else if (feature.effect === "local-read" || feature.effect === "remote-read") {
        reply = await this.readCall(feature.command, payload)
      } else {
        reply = await this.call(feature.command, payload)
      }
      const lines = resultLines(sanitizeTree(reply))
      if (feature.command === "settings" && payload.settings !== undefined) await this.loadSettings()
      if (feature.effect !== "local-read" && feature.effect !== "remote-read") await this.refresh()
      return { lines, error: "", uncertain: false }
    } catch (error) {
      if (target && error instanceof BackendError && error.uncertain) this.markUncertain(target)
      if (batch && completed) {
        this.set({ selectedIds: batch.slice(completed).map((message) => message.id) })
        return { lines: [], error: `Completed ${completed} of ${batch.length}. Stopped; nothing was retried. ${safe((error as Error).message)}`, uncertain: true }
      }
      if (error instanceof BackendError && error.uncertain) {
        return { lines: [], error: "Outcome uncertain. Nothing was retried. Check the affected conversation or account before running this action again.", uncertain: true }
      }
      return { lines: [], error: safe(error instanceof Error ? error.message : "The request failed."), uncertain: false }
    } finally {
      this.writing = undefined
      this.set({ busy: false })
    }
  }

  /** Saves the whole shortcut map through the helper, which validates it again. */
  async saveShortcuts(shortcuts: Record<string, string[]>) {
    if (this.state.busy) return "Wait for the current action to finish."
    this.set({ busy: true })
    try {
      await this.call("settings", { settings: { shortcuts } })
      await this.loadSettings()
      this.notice("Shared keyboard settings saved.")
      return ""
    } catch (error) {
      return safe(error instanceof Error ? error.message : "Saving failed.")
    } finally {
      this.set({ busy: false })
    }
  }

  isUncertain(chat: Chat) {
    return this.uncertainTargets.has(chatKey(chat))
  }

  /** Where uncertain sends are kept across restarts, so /reviewed is still asked for. Not in the demo. */
  uncertainFile: string | undefined

  /** Loads the uncertain targets a previous run left. */
  loadUncertain() {
    if (!this.uncertainFile || this.demo) return
    for (const key of readUncertain(this.uncertainFile)) this.uncertainTargets.add(key)
  }

  private saveUncertain() {
    if (this.uncertainFile && !this.demo) writeUncertain(this.uncertainFile, [...this.uncertainTargets])
  }

  /** The chat a write in progress goes to: quitting now leaves its outcome uncertain. */
  private writing: string | undefined

  fail(error: unknown) {
    // A read the lock cut short says nothing: the lock sheet is what shows.
    if (this.state.locked && error instanceof BackendError && error.message === LOCKED) return
    this.notice(friendly(error), true)
  }

  hasDrafts() {
    const draft = this.state.draft
    return !!(this.state.recording || draft.voice || draft.text || draft.paths.length || [...this.drafts.values()].some((item) => item.voice || item.text || item.paths.length))
  }

  close() {
    // A write still running when the app closes has an unknown outcome: it is remembered.
    if (this.writing) {
      this.uncertainTargets.add(this.writing)
      this.saveUncertain()
    }
    this.recorder.stopPreview()
    if (this.recordingChat) void this.recorder.discard(this.recordingChat.account).catch(() => {})
    this.closed = true
    this.read?.abort()
    this.prefetching?.abort()
    this.backend.close?.()
    this.listeners.clear()
  }
}

/**
 * How the last messages array the model grew came to be: `before` messages put in front of `from`
 * (an older page). What lays them out and counts them can then trust the old part as it is,
 * without comparing every message. One slot, not a WeakMap: weak tables cost the native build's
 * collector whole frames on a long chat.
 */
const grown: { out: readonly Message[] | null; from: readonly Message[] | null; before: number } = { out: null, from: null, before: 0 }

/** How `messages` grew from the array before it, or undefined when it was built some other way. */
export function grownFrom(messages: readonly Message[]) {
  return grown.out === messages && grown.from ? { from: grown.from, before: grown.before } : undefined
}

/** Roughly a page: more loaded than this means older pages are open. */
const PAGE_HINT = 200

/**
 * An older page put before what's loaded: only messages strictly older than the oldest loaded one
 * (by time, then the page's own order), so a page that overlaps never shuffles newer ones in.
 */
export function prependOlder(previous: readonly Message[], page: readonly Message[]): Message[] {
  if (!previous.length) return page.slice()
  const oldest = previous[0]!
  // Only messages in the oldest loaded second can repeat in an older page: no need to index all.
  const known = new Set<string>()
  for (let at = 0; at < previous.length && previous[at]!.timestamp <= oldest.timestamp; at++) known.add(previous[at]!.id)
  const older = page.filter((message) => !known.has(message.id) && message.timestamp <= oldest.timestamp)
  if (!older.length) return previous as Message[]
  const out = [...older, ...previous]
  grown.out = out
  grown.from = previous
  grown.before = older.length
  return out
}

/**
 * The newest page merged into what's loaded, by id: changed messages replaced in place, new ones
 * added in time order. The same array when nothing changed.
 */
export function mergeNewest(previous: readonly Message[], page: readonly Message[]): readonly Message[] {
  if (!page.length) return previous
  const index = new Map<string, number>()
  const from = Math.max(0, previous.length - page.length * 2)
  for (let at = from; at < previous.length; at++) index.set(previous[at]!.id, at)
  let next: Message[] | null = null
  const added: Message[] = []
  const signatureOf = (message: Message) => messagesSignature([message])
  for (const message of page) {
    const at = index.get(message.id)
    if (at === undefined) {
      added.push(message)
      continue
    }
    if (signatureOf(previous[at]!) !== signatureOf(message)) {
      next ??= previous.slice()
      next[at] = message
    }
  }
  if (!added.length) return next ?? previous
  const newest = previous[previous.length - 1]
  const merged = (next ?? previous.slice()).concat(added.filter((message) => !newest || message.timestamp >= newest.timestamp))
  return merged
}

/** Why a call was refused or dropped: the lock engaged. */
const LOCKED = "OmaWhatsApp is locked."
/** What the lock sheet says while the lock's state can't be read: it stays covered. */
const UNREADABLE = "The lock's state could not be read; it is asked again every few seconds."

/** An error as a plain sentence; raw helper wording never reaches the status line. */
export function friendly(error: unknown) {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : ""
  if (!message) return "The request failed."
  if (/helper could not start|ENOENT/i.test(message)) return "OmaWhatsApp's helper could not start. Run omawhatsapp doctor."
  if (/helper exited/i.test(message)) return "OmaWhatsApp's helper stopped before answering. Nothing was retried."
  return safe(message, 300)
}

import { readPrivate, writePrivate } from "./private-file.ts"

/** Kept small: 200 chat keys, each at most an account and a JID. */
const UNCERTAIN_LIMIT = 200
const UNCERTAIN_BYTES = 128 * 1024

export function readUncertain(path: string): string[] {
  try {
    const value = JSON.parse(readPrivate(path, UNCERTAIN_BYTES) ?? "[]") as unknown
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length <= 512).slice(0, UNCERTAIN_LIMIT) : []
  } catch {
    return []
  }
}

export function writeUncertain(path: string, keys: string[]) {
  try {
    writePrivate(path, JSON.stringify(keys.slice(0, UNCERTAIN_LIMIT)))
  } catch {
    // The lock still holds for this run.
  }
}
