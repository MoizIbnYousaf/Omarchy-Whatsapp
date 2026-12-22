import { type ColorDepth, type Frame, type Key } from "tui"
import { chatKey, type Client, type Focus } from "../core/model.ts"
import type { Palette } from "../core/theme.ts"
import { clip } from "../core/text.ts"
import * as act from "./commands.ts"
import { composerLines, draftLength, drawAccessory, drawComposer, drawHeader, drawHint, drawHome, drawStrip, drawTooSmall } from "./chrome.ts"
import { fill, restyle, type Ctx } from "./ctx.ts"
import { drawDetails, scrollDetails } from "./details.ts"
import { describeDialog, DIALOGS, drawDialog, openPalette } from "./dialogs.ts"
import { glyphsFor } from "./glyphs.ts"
import { startImages } from "./images.ts"
import { LIMIT } from "./editor.ts"
import { glassBand } from "./glass.ts"
import { drawSlash } from "./slash.ts"
import { drawFind, findKeys, scanFind } from "./find.ts"
import { composerKeys, globalKeys, railKeys, timelineKeys } from "./keys.ts"
import { computeLayout, type Layout, type LayoutInput } from "./layout.ts"
import { onePane, tierOf, type Tier } from "./look.ts"
import { applyFling, drawMarks, pointerKey, synthKey } from "./pointer.ts"
import { mediaLabel } from "./cards.ts"
import { Modal, Pointer, Surface, surfaceId, type AgentDescription } from "./primitives.ts"
import { drawRail, railChats } from "./rail.ts"
import "./register.ts"
import { composerFor, type Ui } from "./state.ts"
import { drawToast, TOAST_MS } from "./status.ts"
import { drawTimelineOverlay, drawTimeline } from "./timeline.ts"
import { BG, createStyleSet, TONE, type StyleSet } from "./tokens.ts"
import { hit, NOHOVER, NOPRESS, resetHits } from "./touch.ts"

// The whole screen, drawn every frame from the Client's state and the view
// state: the rail, the conversation, the details, a toast and, over them,
// the open dialog.

export interface AppConfig {
  client: Client
  ui: Ui
  palette: () => Palette
  /** Changes when the palette should be read again: the theme file's stamp. */
  paletteStamp?: () => string
  colors: ColorDepth
  quit: () => void
  /** A terminal's reply to a query (its colours): consumed here, never a key. */
  onReply?: (text: string) => void
}

const SURFACE_OF: Record<Focus, string> = { chats: "rail", search: "rail", messages: "timeline", compose: "composer", find: "find" }
const FOCUS_OF: Record<string, Focus> = { rail: "chats", timeline: "messages", composer: "compose", find: "find" }

export function createView(config: AppConfig) {
  const { client, ui } = config
  let styles: StyleSet | null = null
  let stylesFor: unknown = null
  let stamp = ""
  let last: Ctx | null = null
  let redraw = () => {}
  const redrawLater = () => redraw()

  function contextFor(frame: Frame, layout: Layout): Ctx {
    const currentStamp = config.paletteStamp?.() ?? ""
    if (!styles || stylesFor !== frame.styles || currentStamp !== stamp) {
      styles = createStyleSet(frame.styles, config.palette(), config.colors, { highContrast: ui.prefs.highContrast })
      stylesFor = frame.styles
      stamp = currentStamp
    }
    // tui's own components (ScrollArea, Listbox) draw in the Omarchy tokens too.
    frame.theme = styles.theme(BG.app)
    const ctx: Ctx = { client, ui, frame, s: styles, g: glyphsFor(ui.prefs.glyphs, ui.prefs.ascii ? "none" : config.colors), layout, now: client.now(), redraw: redrawLater, quit: config.quit }
    // Find matches a few milliseconds a frame, asking for frames only while it has more to scan.
    if (ui.find.value && scanFind(ctx)) frame.animate()
    startImages(ctx)
    return ctx
  }

  /** Takes on a focus change from Tab or a click, then points the frame at the Client's focus. */
  function syncFocus(frame: Frame) {
    if (frame.focused && frame.focused !== ui.focusId) {
      const surface = frame.focused.split("/")[0] ?? ""
      const focus = FOCUS_OF[surface]
      // Tab from the list goes straight to the composer, as Enter on the chat does: the chat
      // under the list's cursor opens there, at once, ready to write.
      if (focus === "messages" && (client.state.focus === "chats" || client.state.focus === "search") && last) railKeys({ ...last, frame }, synthKey("tab"))
      else if (focus && focus !== client.state.focus && !(focus === "chats" && client.state.focus === "search")) client.set({ focus })
    }
    const want = surfaceId(SURFACE_OF[client.state.focus])
    frame.focused = want
    ui.focusId = want
  }

  function describeRail(ctx: Ctx): AgentDescription {
    const chats = railChats(ctx)
    const counts = client.viewCounts()
    return {
      state: { view: client.state.chatView, query: client.state.query, account: client.state.account || "all", open: client.state.selected?.name ?? "", unread: counts.unread },
      items: chats.slice(0, 60).map((chat) => ({ value: chatKey(chat), label: `${chat.name}${chat.unread ? ` (${chat.unread} unread)` : ""}${chat.pinned ? " · pinned" : ""}` })),
      actions: {
        open: (args) => {
          const wanted = args[0] ?? ""
          const chat = chats.find((item) => chatKey(item) === wanted || item.name === wanted)
          if (!chat) return "no such chat"
          void act.openChat(ctx, chat, "messages")
          return ""
        },
      },
    }
  }

  function describeTimeline(): AgentDescription {
    const messages = client.state.messages
    return {
      state: { chat: client.state.selected?.name ?? "", loaded: messages.length, cursor: client.state.selectedMessage, more: client.state.hasMore, following: ui.timeline.follow },
      items: messages.slice(-40).map((message) => ({ value: message.id, label: `${message.from_me ? "You" : message.sender}: ${clip(message.text || mediaLabel(message), 120)}` })),
      actions: {},
    }
  }

  /** The one region the mouse reaches, over the whole screen: see pointer.ts. */
  function drawPointer(frame: Frame, mouse: boolean) {
    if (!mouse) return
    frame.mouse = true
    Pointer.Root(frame, { id: "pointer", agent: "hidden", mouse: (key) => {
      const ctx = last ? { ...last, frame, now: client.now() } : null
      return ctx ? pointerKey(ctx, key, () => (last ? { ...last, frame, now: client.now() } : null)) : false
    } }, (root) => Pointer.Layer(root, frame.rect))
    frame.mouse = false
  }

  function view(frame: Frame) {
    // The panes and dialogs register no mouse regions of their own: the Pointer layer, drawn
    // last, takes every mouse event and finds its target among the frame's hit regions.
    const mouse = frame.mouse
    frame.mouse = false
    try {
      draw(frame, mouse)
    } finally {
      frame.mouse = mouse
    }
  }

  // The layout's inputs, kept and changed in place: computeLayout keeps its results by them.
  let landed = false
  const toastRect = { x: 0, y: 0, columns: 0, rows: 2 }
  const input: LayoutInput = { columns: 0, rows: 0, sidebar: true, narrowPane: "rail", drawer: 0, chat: false, composerLines: 1, composerMax: 0, strip: false, composing: false, density: "comfortable" }

  function draw(frame: Frame, mouse: boolean) {
    const state = client.state
    const chat = state.selected
    resetHits(ui.touch)
    const tier = tierOf(frame.rect.columns)
    // A phone-sized screen starts on the chat list, even when a chat opened by itself behind it:
    // once, on the first frame with a chat, unless the user opened one first.
    if (chat && !landed) {
      landed = true
      if (onePane(tier) && !ui.timeline.chat && (state.focus === "compose" || state.focus === "messages") && !state.modal) client.set({ focus: "chats" })
    }
    autoDetails(tier, !!chat)
    input.columns = frame.rect.columns
    input.rows = frame.rect.rows
    input.sidebar = state.sidebar
    input.narrowPane = narrowPane()
    input.drawer = ui.drawer.x.update(frame)
    input.chat = !!chat
    input.composerMax = state.composerMaxLines
    input.composing = state.focus === "compose"
    input.hintNeeded = !!chat && (draftLength(state.draft.text) > LIMIT - 600 || client.isUncertain(chat))
    input.density = ui.prefs.density
    input.strip = !!(chat && (state.draft.edit || state.draft.voice || state.draft.paths.length || state.draft.reply))
    // A first pass for the composer's width; the composer's rows decide the rest. Both are kept.
    input.composerLines = 1
    const probe = computeLayout(input)
    const ctx = contextFor(frame, probe)
    input.composerLines = chat && probe.composer ? composerLines(ctx, chat, probe.composer.columns) : 1
    const layout = computeLayout(input)
    ctx.layout = layout
    last = ctx
    // tui reconciles focus after drawing. Never fight a focus trap or focus an absent surface.
    if (!state.locked && !state.modal && !layout.tooSmall) syncFocus(frame)
    applyFling(ctx, frame)
    fill(ctx, layout.screen, ctx.s.style(BG.app, TONE.fg))
    // Locked: the lock sheet over nothing else. No chat, name or picture is drawn under it.
    if (state.locked) {
      drawLock(ctx, mouse)
      return
    }
    ui.lockPin = ""
    if (layout.tooSmall) {
      drawTooSmall(ctx, layout.screen)
      if (!drawModal(ctx, mouse)) drawPointer(frame, mouse)
      drawMarks(ctx)
      return
    }
    if (layout.rail) {
      const rect = layout.rail
      Surface.Root(frame, { id: "rail", label: "Chats", keys: (key) => sheetKeys(ctx, key) || railKeys(ctx, key), describe: () => describeRail(ctx) }, (root) =>
        Surface.Area(root, rect, (part) => drawRail(ctx, rect, part.focused)))
    }
    if (layout.conversation) {
      if (!chat) drawHome(ctx, layout.conversation)
      else drawConversation(ctx, layout)
    }
    if (layout.details && chat) {
      if (layout.detailsMode === "side") {
        // What the side sheet doesn't cover is veiled; a tap there closes it.
        const veil = { x: 0, y: 0, columns: layout.details.x, rows: layout.screen.rows }
        restyle(ctx, veil, ctx.s.scrim)
        hit(ui.touch, veil.x, veil.y, veil.columns, veil.rows, "ui.closeDetails", 0, "", NOHOVER | NOPRESS)
      }
      drawDetails(ctx, layout.details, chat, layout.detailsMode)
    }
    // A toast floats over the composer band's soft edge where there is one, rising into the
    // timeline only for a second line; otherwise at the foot of the list or the screen.
    if (layout.band && layout.edge && layout.timeline && chat) {
      toastRect.x = layout.timeline.x
      toastRect.y = layout.band.y - 1
      toastRect.columns = layout.timeline.columns
      drawToast(ctx, toastRect, BG.app, BG.glass)
    } else drawToast(ctx, layout.toast, layout.rail && layout.toast.x === layout.rail.x ? BG.rail : BG.app)
    if (!drawModal(ctx, mouse)) drawPointer(frame, mouse)
    drawMarks(ctx)
    expireNotice(ctx)
  }

  /**
   * While the details cover the chat (full screen on phones, a side sheet up to 160 columns), the
   * panes under them take no keys: text never goes into a composer that can't be seen. The details
   * scroll, Esc and F4 close them, and the app's own shortcuts still work.
   */
  function sheetKeys(ctx: Ctx, key: Key) {
    if (!ctx.layout.sheet || !ui.drawer.open || !client.state.selected || client.state.modal) return false
    switch (key.name) {
      case "escape":
        act.setDetails(ctx, false)
        return true
      case "up":
      case "down":
        scrollDetails(ctx, key.name === "up" ? -1 : 1)
        return true
      case "pageup":
      case "pagedown":
        scrollDetails(ctx, (key.name === "pageup" ? -1 : 1) * Math.max(1, (ctx.layout.details?.rows ?? 4) - 2))
        return true
      case "home":
      case "end":
        scrollDetails(ctx, key.name === "home" ? -1e6 : 1e6)
        return true
      case "tab":
        return false
    }
    // Typing, Enter, Backspace and paste land nowhere; shortcuts with Ctrl or Alt and function keys
    // pass. g i, the timeline's way to the details, closes them again.
    if (key.ctrl || key.alt || /^f\d+$/.test(key.name)) return false
    const g = sheetG
    sheetG = key.name === "char" && key.text === "g"
    if (g && key.name === "char" && key.text === "i") act.setDetails(ctx, false)
    return true
  }
  let sheetG = false

  /** On wide screens the details open beside a chat by themselves, unless closed there by hand. */
  function autoDetails(tier: Tier, chat: boolean) {
    const drawer = ui.drawer
    if (tier === "wide" && chat && !ui.details.dismissed && !drawer.open) {
      drawer.open = true
      ui.details.auto = true
      drawer.x.set(1)
    } else if (tier !== "wide" && drawer.open && ui.details.auto) {
      drawer.open = false
      ui.details.auto = false
      drawer.x.set(0)
    }
  }

  function narrowPane() {
    const focus = client.state.focus
    return focus === "chats" || focus === "search" ? "rail" : "conversation"
  }

  function drawConversation(ctx: Ctx, layout: Layout) {
    const chat = client.state.selected!
    const frame = ctx.frame
    // The timeline first, then everything over and around it: a picture scrolled half out of the
    // timeline never shows in the header, which draws over its rows.
    if (layout.timeline) {
      const rect = layout.timeline
      Surface.Root(frame, { id: "timeline", label: "Messages", keys: (key) => sheetKeys(ctx, key) || timelineKeys(ctx, key), describe: describeTimeline }, (root) =>
        Surface.Area(root, rect, (part) => {
          const drawn = drawTimeline(ctx, rect, chat, part.focused || (!!client.state.modal && client.state.focus === "messages"))
          ui.timeline.total = drawn.total
          // Keeps the cursor's bubble on screen, unless the user scrolled away with the wheel.
          if (!ui.timeline.follow && client.state.selectedMessage >= 0 && ui.timeline.cursorTop) ui.timeline.cursorTop = false
        }))
      if (ui.find.open) {
        const bar = { x: rect.x, y: rect.y, columns: rect.columns, rows: 1 }
        Surface.Root(frame, { id: "find", label: "Find in conversation", keys: (key) => sheetKeys(ctx, key) || findKeys(ctx, key) }, (root) =>
          Surface.Area(root, bar, (part) => drawFind(ctx, bar, part.focused)))
      }
    }
    if (layout.header) drawHeader(ctx, layout.header, chat)
    if (layout.band) glassBand(ctx, layout.band, layout.edge ? "top" : "none")
    if (layout.strip) drawStrip(ctx, layout.strip)
    if (layout.composer) {
      const rect = layout.composer
      Surface.Root(frame, { id: "composer", label: "Message", agent: "secret", keys: (key) => sheetKeys(ctx, key) || composerKeys(ctx, key) }, (root) =>
        Surface.Area(root, rect, (part) => drawComposer(ctx, rect, chat, part.focused)))
    }
    if (layout.accessory) drawAccessory(ctx, layout.accessory)
    if (layout.hint) drawHint(ctx, layout.hint, client.state.focus === "compose")
    if (layout.timeline) drawTimelineOverlay(ctx, layout.timeline, layout.header, layout.band)
    if (layout.composer && layout.timeline) drawSlash(ctx, layout.composer, layout.timeline.y)
  }

  /** The lock sheet, trapping every key: see lockDialog. */
  function drawLock(ctx: Ctx, mouse: boolean) {
    const dialog = DIALOGS.lock!
    ui.lastModal = "lock"
    Modal.Root(ctx.frame, { id: "lock", label: "Locked", title: "OmaWhatsApp is locked", keys: (key) => dialog.keys(ctx, key), describe: () => ({ state: { kind: "lock" }, items: [], actions: {} }) }, (root) =>
      Modal.Content(root, ctx.layout.screen, () => {
        drawDialog(ctx, dialog)
        drawPointer(ctx.frame, mouse)
      }))
  }

  /** Draws the open dialog, with the pointer layer inside its trap; false when none is open. */
  function drawModal(ctx: Ctx, mouse: boolean) {
    const kind = client.state.modal
    if (!kind) {
      ui.lastModal = ""
      // The next sheet rises and veils afresh.
      ui.sheet.kind = ""
      return false
    }
    const dialog = DIALOGS[kind]
    if (!dialog) return false
    if (ui.lastModal !== kind) {
      if (ui.list.modal !== kind) ui.list = { index: 0, offset: 0, modal: kind }
      if (kind === "commands" || kind === "help") openPalette(ctx, kind)
      ui.lastModal = kind
      ui.modalAt = ui.timers.now()
    }
    const id = kind === "confirm" ? "review" : kind
    // The trap covers the screen: the sheet draws its own veil and scrim over all of it.
    Modal.Root(ctx.frame, { id, label: dialog.title, title: dialog.title, keys: (key) => dialog.keys(ctx, key), describe: () => describeDialog(ctx, kind) }, (root) =>
      Modal.Content(root, ctx.layout.screen, () => {
        drawDialog(ctx, dialog)
        drawPointer(ctx.frame, mouse)
      }))
    return true
  }

  function expireNotice(ctx: Ctx) {
    const state = client.state
    if (!state.notice || state.error || ui.noticeShownAt === state.noticeAt) return
    ui.noticeShownAt = state.noticeAt
    ui.timers.setTimeout(() => ctx.redraw(), TOAST_MS + 100)
  }

  function keys(key: Key, frame: Frame) {
    // A reply is the terminal answering a query, not something typed: it never reaches a key binding.
    if (key.name === "reply") {
      config.onReply?.(key.text)
      return true
    }
    const ctx = last ? { ...last, frame, now: client.now() } : null
    if (!ctx) return false
    if (key.mouse) return false
    // While locked nothing reaches the app's shortcuts: the lock sheet takes it, or no one does.
    if (client.state.locked) return DIALOGS.lock!.keys(ctx, key)
    return globalKeys(ctx, key)
  }

  return {
    view,
    keys,
    /** Lets the view ask for frames; given the running app's redraw. */
    attach(next: () => void) {
      redraw = next
    },
    context: () => last,
  }
}

export { composerFor }
