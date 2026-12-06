import { createSpring, createTransition, type Rect, type Spring, type Transition } from "tui"
import type { Chat, Message } from "../core/model.ts"
import type { Feature, FeatureContext } from "../core/features.ts"
import { createEditor, type EditorState } from "./editor.ts"
import { createTouch, type TouchState } from "./touch.ts"
import { MOTION, type Density } from "./look.ts"

// View-only state: what the screen shows that WhatsApp doesn't know about.
// The Client holds everything that reaches the helper; this never does IO.

export type Tab = "all" | "unread" | "groups" | "pinned" | "archived" | "muted" | "reply"

/**
 * The chat-list views, in the native app's order and words. The first five are its segments
 * (Archived only while it holds chats); Pinned and Muted are reached from the palette and the
 * { and } keys.
 */
export const TABS: { id: Tab; label: string; segment: boolean }[] = [
  { id: "all", label: "All", segment: true },
  { id: "unread", label: "Unread", segment: true },
  { id: "reply", label: "To reply", segment: true },
  { id: "groups", label: "Groups", segment: true },
  { id: "archived", label: "Archived", segment: true },
  { id: "pinned", label: "Pinned", segment: false },
  { id: "muted", label: "Muted", segment: false },
]

export interface SearchHit {
  chat: Chat
  message: Message
}

export interface SearchGroup {
  chat: Chat
  hits: Message[]
}

/** Timers the UI starts, so tests can drive them with `advance`. */
export interface Timers {
  now: () => number
  setTimeout: (callback: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
}

export const realTimers: Timers = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

export interface FeatureFsm {
  context: FeatureContext | null
  query: string
  feature: Feature | null
  step: number
  values: Record<string, string>
  review: boolean
  result: string[] | null
  error: string
  uncertain: boolean
  working: boolean
  people: { jid: string; name: string }[]
  chosen: string[]
  gen: number
  /** Where the panel was opened: from F6's list, or straight to one action by a key or the palette. */
  origin: "list" | "direct"
}

export interface ShortcutFsm {
  id: string
  keys: string[]
  capture: boolean
  error: string
}

/** How images draw: chosen by the terminal, kitty placeholders, half-blocks, or not at all. */
export type ImagePref = "auto" | "kitty" | "blocks" | "off"

/** Where the colours come from: chosen per terminal, the Omarchy theme, or the terminal's own. */
export type ThemePref = "auto" | "omarchy" | "terminal"

export interface Prefs {
  reduceMotion: boolean
  ascii: boolean
  glyphs: "unicode" | "nerd" | "ascii"
  /** OMAWHATSAPP_IMAGES; OMAWHATSAPP_PREVIEWS=0 turns them off. */
  images: ImagePref
  /** Contact pictures in avatars, where images draw: OMAWHATSAPP_AVATARS=0 turns them off. */
  avatars: boolean
  /** A cell's size in pixels, for image aspect: OMAWHATSAPP_CELL=WxH, 8x16 by default. */
  cell: { w: number; h: number }
  /** The chat list's spacing: OMAWHATSAPP_DENSITY. */
  density: Density
  /** Frosted sheets and bands: OMAWHATSAPP_GLASS=0 draws them solid. */
  glass: boolean
  /** OMAWHATSAPP_THEME. */
  theme: ThemePref
  /** The terminal is Rex, desktop or phone: shorter motion in one-pane tiers. */
  rex: boolean
  escapeTarget: "chats" | "timeline"
  highContrast: boolean
  /** "split" for terminals that draw a joined emoji's parts apart (Alacritty). */
  emoji: "joined" | "split"
}

export interface Ui {
  narrowPane: "rail" | "conversation"
  drawer: { open: boolean; x: Spring }
  rail: { offset: number; cursor: string; bar: Spring; railRows: number; prefetchTimer: unknown; prefetchFor: string; visible: number; count: number; free: boolean }
  timeline: { offset: number; follow: boolean; flashId: string; flash: Transition; rows: number; chat: string; cursorTop: boolean; cursorId: string; total: number; columns: number; anchorId: string; anchorDelta: number }
  find: { open: boolean; value: string; hits: string[]; at: number; submitted: boolean; timer: unknown }
  findEditor: EditorState
  palette: { value: string; scope: "context" | "global"; index: number; recent: string[]; /** The scope its list shows: All, Chat, Message or Keys. */ view: "all" | "chat" | "message" | "keys" }
  finder: { value: string; index: number; peopleFirst: boolean; people: Chat[]; gen: number; timer: unknown; searching: boolean }
  global: { query: string; groups: SearchGroup[]; scanned: number; total: number; of: number; abort: AbortController | null; index: number; done: boolean; flat: SearchHit[] } | null
  chord: { pending: string; at: number }
  composers: Map<string, EditorState>
  pastePath: string | null
  panels: { feature: FeatureFsm; shortcut: ShortcutFsm }
  /** The list cursor of whichever dialog is open. */
  list: { index: number; offset: number; modal: string; /** Scrolled by the wheel or a drag, away from the highlight: drawn where it was left. */ free?: boolean }
  /** The open dialog's text field. */
  field: EditorState
  /** The modal last drawn, to give a new one its first focus. */
  lastModal: string
  /** When the open dialog first drew: a review takes no Enter for a moment after (REVIEW_SETTLE_MS). */
  modalAt: number
  /** A paste arrived in the read being handled: an Enter in the same read never sends. */
  pastedRead: boolean
  /** The PIN being typed on the lock sheet: in memory only, cleared once it is sent or the sheet goes. */
  lockPin: string
  /** A redraw is due for the lock sheet's countdown. */
  lockTick: boolean
  /** The focus id this frame set, to notice when Tab or a click moved it. */
  focusId: string
  noticeShownAt: number
  prefs: Prefs
  handoff: { kind: "link"; token: string } | { kind: "editor"; key: string } | null
  quickReact: boolean
  /** The rail's last unread counts, for the badge count-up. */
  badges: Map<string, Transition>
  /** Messages seen, for the new-bubble fade. */
  seen: Set<string>
  fades: Map<string, Transition>
  timers: Timers
  /** When loading started, for the spinner that waits 300 ms. */
  loadingSince: number
  /** Rows in view in the open dialog's list. */
  modalRows: number
  /** Items in the open dialog's list, for a drag to stop at its end. */
  listCount: number
  /** The open dialog's box, for what it draws in its border. */
  dialogBox: { x: number; y: number; columns: number; rows: number } | null
  /** The composer's / command list: its highlighted entry, and the draft Esc hid it for. */
  slash: { index: number; hiddenFor: string }
  /** A non-paste Enter that arrived with other input: it sends only if it ended the read. */
  pendingEnter: boolean
  /** Asking before a recording is thrown away. */
  discardRecording: boolean
  /** The frame's hit regions and the gesture in progress: taps, drags, the hover. */
  touch: TouchState
  /** The voice note shown as playing, and since when: its ▶ became ■. */
  voice: { id: string; since: number; timer: unknown }
  /**
   * The open sheet: which one, its rise from the bottom, the veil behind it (and the length it
   * was made for), its rows, and how far a finger has pulled it down by its grabber.
   */
  sheet: { kind: string; rise: Spring; veil: Transition; veilMs: number; rows: number; pull: number }
  /** The region last let go of, whose press tint fades out: its action, and when it was released. */
  released: { on: boolean; act: string; arg: number; text: string; at: number }
  /** The toast: the notice it shows (by its time), its rise, and the notice last hidden. */
  toast: { at: number; rise: Spring; hidden: number }
  /** Highlights that glide to their item: the chat-list views, settings sections, the palette's height. */
  glide: { tabs: Spring; settings: Spring; palette: Spring; scope: Spring }
  /** The media viewer: its item, its bars' fade, the slide between items, where it came from. */
  viewer: { index: number; bars: Transition; slide: Spring; from: number; id: string }
  /** The timeline's scroll anchor: a message and its row from the bottom, kept across resizes. */
  anchor: { id: string; row: number }
  /** Settings: the section, its highlighted row, and whether a section is pushed on one pane. */
  settings: { section: number; row: number; pushed: boolean }
  /** The open menu's highlighted row, what it is for, and the control it hangs from (none: a card or a sheet). */
  menu: { index: number; target: string; anchor: Rect | null }
  /** The details panel: opened by itself on wide screens, or closed by hand there. */
  details: { auto: boolean; dismissed: boolean }
}

export function prefsFrom(env: Record<string, string | undefined>): Prefs {
  const ascii = env.OMAWHATSAPP_ASCII === "1"
  return {
    // Colour and motion are separate wishes: NO_COLOR takes the colour away, not the motion.
    reduceMotion: env.OMAWHATSAPP_REDUCE_MOTION === "1",
    ascii,
    glyphs: ascii ? "ascii" : env.OMAWHATSAPP_GLYPHS === "nerd" ? "nerd" : "unicode",
    images: imagePref(env),
    avatars: env.OMAWHATSAPP_AVATARS !== "0",
    cell: cellSize(env.OMAWHATSAPP_CELL),
    density: env.OMAWHATSAPP_DENSITY === "compact" ? "compact" : "comfortable",
    glass: env.OMAWHATSAPP_GLASS !== "0",
    theme: env.OMAWHATSAPP_THEME === "omarchy" || env.OMAWHATSAPP_THEME === "terminal" ? env.OMAWHATSAPP_THEME : "auto",
    rex: isRex(env),
    escapeTarget: env.OMAWHATSAPP_ESCAPE === "timeline" ? "timeline" : "chats",
    highContrast: env.OMAWHATSAPP_HIGH_CONTRAST === "1",
    emoji: emojiMode(env),
  }
}

function imagePref(env: Record<string, string | undefined>): ImagePref {
  const value = env.OMAWHATSAPP_IMAGES
  if (value === "auto" || value === "kitty" || value === "blocks" || value === "off") return value
  return env.OMAWHATSAPP_PREVIEWS === "0" ? "off" : "auto"
}

/** `WxH` in pixels, each within reason; 8x16 otherwise. */
export function cellSize(value: string | undefined) {
  const match = /^(\d{1,3})x(\d{1,3})$/.exec(value ?? "")
  const w = match ? Number(match[1]) : 0
  const h = match ? Number(match[2]) : 0
  return w >= 2 && w <= 128 && h >= 4 && h <= 256 ? { w, h } : { w: 8, h: 16 }
}

const isRex = (env: Record<string, string | undefined>) => env.TERM_PROGRAM === "rex" || env.TERM === "xterm-rex"

/**
 * Whether this terminal joins emoji sequences. Alacritty and Rex (desktop and phone) draw a
 * joined emoji's parts apart, so a 👩‍💻 measured as 2 cells takes 4 there: the renderer's model
 * and the screen disagree, and later frames leave stray cells behind.
 */
export function emojiMode(env: Record<string, string | undefined>): "joined" | "split" {
  if (env.OMAWHATSAPP_EMOJI === "split" || env.OMAWHATSAPP_EMOJI === "joined") return env.OMAWHATSAPP_EMOJI
  const alacritty = env.ALACRITTY_SOCKET || env.ALACRITTY_WINDOW_ID || env.TERM === "alacritty"
  return alacritty || isRex(env) ? "split" : "joined"
}

export function emptyFeature(): FeatureFsm {
  return { context: null, query: "", feature: null, step: 0, values: {}, review: false, result: null, error: "", uncertain: false, working: false, people: [], chosen: [], gen: 0, origin: "list" }
}

export function createUi(prefs: Prefs, timers: Timers = realTimers): Ui {
  return {
    narrowPane: "rail",
    drawer: { open: false, x: createSpring(0, { stiffness: 200, damping: 26 }) },
    rail: { offset: 0, cursor: "", bar: createSpring(0, { stiffness: 260, damping: 30 }), railRows: 2, prefetchTimer: null, prefetchFor: "", visible: 1, count: 0, free: false },
    timeline: { offset: 0, follow: true, flashId: "", flash: createTransition(0, { duration: 600 }), rows: 0, chat: "", cursorTop: false, cursorId: "", total: 0, columns: 0, anchorId: "", anchorDelta: 0 },
    find: { open: false, value: "", hits: [], at: 0, submitted: false, timer: null },
    findEditor: createEditor(),
    palette: { value: "", scope: "context", index: 0, recent: [], view: "all" },
    finder: { value: "", index: 0, peopleFirst: false, people: [], gen: 0, timer: null, searching: false },
    global: null,
    chord: { pending: "", at: 0 },
    composers: new Map(),
    pastePath: null,
    panels: { feature: emptyFeature(), shortcut: { id: "send", keys: [], capture: false, error: "" } },
    list: { index: 0, offset: 0, modal: "" },
    field: createEditor(),
    lastModal: "",
    modalAt: 0,
    pastedRead: false,
    lockPin: "",
    lockTick: false,
    focusId: "",
    noticeShownAt: 0,
    prefs,
    handoff: null,
    quickReact: false,
    badges: new Map(),
    seen: new Set(),
    fades: new Map(),
    timers,
    loadingSince: 0,
    modalRows: 0,
    listCount: 0,
    dialogBox: null,
    slash: { index: 0, hiddenFor: "" },
    pendingEnter: false,
    discardRecording: false,
    touch: createTouch(),
    voice: { id: "", since: 0, timer: null },
    sheet: { kind: "", rise: createSpring(0, MOTION.sheet), veil: createTransition(0, { duration: MOTION.veil }), veilMs: MOTION.veil, rows: 0, pull: 0 },
    released: { on: false, act: "", arg: 0, text: "", at: 0 },
    toast: { at: 0, rise: createSpring(0, MOTION.toast), hidden: 0 },
    glide: { tabs: createSpring(0, MOTION.glide), settings: createSpring(0, MOTION.glide), palette: createSpring(0, MOTION.glide), scope: createSpring(0, MOTION.glide) },
    viewer: { index: -1, bars: createTransition(1, { duration: MOTION.fade }), slide: createSpring(0, MOTION.glide), from: -1, id: "" },
    anchor: { id: "", row: 0 },
    settings: { section: 0, row: 0, pushed: false },
    menu: { index: 0, target: "", anchor: null },
    details: { auto: false, dismissed: false },
  }
}

export function composerFor(ui: Ui, key: string, value: string) {
  let editor = ui.composers.get(key)
  if (!editor) {
    editor = createEditor(value)
    ui.composers.set(key, editor)
  }
  return editor
}
