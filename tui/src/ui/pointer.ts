import { clusterAt, clusterEnd, clusterWidth, type Frame, type Key } from "tui"
import { chatKey } from "../core/model.ts"
import * as act from "./commands.ts"
import type { Ctx } from "./ctx.ts"
import { restyle } from "./ctx.ts"
import { DIALOGS, openFinder, openFind, openReact, stepMedia, syncComposer } from "./dialogs.ts"
import type { Rect } from "tui"
import { createEditor, cursorAt } from "./editor.ts"
import { findKeys, stepFind } from "./find.ts"
import { composerKeys, submitComposer } from "./keys.ts"
import { actHandlers, type ActHandler } from "./registry.ts"
import { railChats, railTabAt } from "./rail.ts"
import { openMenu } from "./menus.ts"
import { scrollDetails } from "./details.ts"
import { slashComplete, slashKeys } from "./slash.ts"
import { composerFor } from "./state.ts"
import { QUICK } from "./timeline.ts"
import { durationFor, MOTION, quantize, tierOf } from "./look.ts"
import { areaAt, findMark, hitAt, LONG, NOHOVER, NOPRESS, sameMark, setMark, type AreaKind, type Hit, type Mark, type TouchState } from "./touch.ts"

// Every mouse and touch event, from the one Pointer layer over the screen.
// A press marks the region under it; the release acts only on that same
// region, and only if the finger never dragged past the slop; a hold of 450 ms
// is a long press. A drag scrolls the area it started in, the content
// following the finger, and a quick one coasts on. Drags, the wheel and the
// hover draw at most one frame a sixtieth of a second; a press and a release
// draw at once.

/** Cells a press may move and still be a tap: a finger's jitter. */
const SLOP_X = 3
const SLOP_Y = 2
export const LONG_PRESS = 450
/** At most one frame this often for drags, the wheel and the hover. */
const FRAME = 16
/** The wheel's step in a dialog's list, in items. */
const DIALOG_WHEEL_ROWS = 2
/** The timeline wheel's steps: one row, then three, then six while the notches keep coming. */
const WHEEL_STEPS = [1, 3, 6]
/** Notches closer than this together speed the wheel up. */
const WHEEL_RUN = 120
const wheelRun = { at: 0, count: 0, direction: 0 }

/** Rows the timeline moves for a wheel notch now: faster while a quick run of notches goes one way. */
function wheelRows(now: number, direction: number) {
  if (direction === wheelRun.direction && now - wheelRun.at < WHEEL_RUN) wheelRun.count = Math.min(WHEEL_STEPS.length - 1, wheelRun.count + 1)
  else wheelRun.count = 0
  wheelRun.at = now
  wheelRun.direction = direction
  return WHEEL_STEPS[wheelRun.count]!
}

/** A drag that began in the full-screen details: a swipe right closes them. */
const swipe = { on: false, x0: 0 }

/**
 * How long after a tap opened a sheet a second press on the same cells is taken for the same
 * finger: a double tap must not reach the button the new sheet put under it (a review's Send,
 * a delete's Run once) before the sheet could be read.
 */
export const GHOST_TAP = 600


/** A key as if pressed alone: what a button does is what its key does. */
export function synthKey(name: string): Key {
  if (name.startsWith("char:")) {
    const text = name.slice(5)
    return { name: "char", text, base: text === " " ? "space" : text.toLowerCase(), event: "press", ctrl: false, alt: false, shift: false, alone: true }
  }
  if (name === "space") return { name: "char", text: " ", base: "space", event: "press", ctrl: false, alt: false, shift: false, alone: true }
  return { name: name as Key["name"], text: "", base: name, event: "press", ctrl: false, alt: false, shift: false, alone: true }
}

/**
 * Takes one mouse key. True asks the app to draw now; false means nothing to draw, or a frame
 * already scheduled.
 */
export function pointerKey(ctx: Ctx, key: Key, current: () => Ctx | null): boolean {
  const mouse = key.mouse
  if (!mouse) return false
  const touch = ctx.ui.touch
  switch (mouse.action) {
    case "press":
      if (mouse.button === "left") return press(ctx, touch, mouse.x, mouse.y, current)
      // A right click is the mouse's long press: the region's second action, at once.
      if (mouse.button === "right") {
        const item = hitAt(touch, mouse.x, mouse.y)
        if (item && item.flags & LONG) {
          run(ctx, item, "long", mouse.x, mouse.y)
          return true
        }
      }
      return false
    case "drag":
      if (mouse.button !== "left" && !touch.down) return false
      if (!touch.down) press(ctx, touch, mouse.x, mouse.y, current, false)
      return drag(ctx, touch, mouse.x, mouse.y)
    case "release":
      return release(ctx, touch, mouse.x, mouse.y)
    case "move":
      return hover(ctx, touch, mouse.x, mouse.y)
    case "scroll-up":
    case "scroll-down":
      return wheel(ctx, touch, mouse.x, mouse.y, mouse.action === "scroll-up" ? 1 : -1)
    default:
      return false
  }
}

function press(ctx: Ctx, touch: TouchState, x: number, y: number, current: () => Ctx | null, mark = true) {
  stopFling(touch)
  clearLong(ctx, touch)
  touch.down = true
  touch.x0 = x
  touch.y0 = y
  touch.lastY = y
  touch.dragging = false
  touch.longFired = false
  touch.velocity = 0
  touch.movedAt = ctx.ui.timers.now()
  touch.remainder = 0
  // What the press is on, by identity, for the release to compare against; tinted unless it only
  // moves a text cursor.
  let item = mark ? hitAt(touch, x, y) : null
  // A second tap on the cells whose tap just opened this dialog lands on nothing.
  // A press anywhere else, or later, ends the guard.
  if (touch.ghostAt >= 0) {
    if (ctx.client.state.modal && touch.movedAt - touch.ghostAt < GHOST_TAP && Math.abs(x - touch.ghostX) < SLOP_X && Math.abs(y - touch.ghostY) < SLOP_Y) item = null
    else touch.ghostAt = -1
  }
  setMark(touch.pressed, item)
  if (item && item.flags & NOPRESS) touch.pressed.on = false
  touch.pressedHit = !!item
  touch.area = areaAt(touch, x, y, true)?.kind ?? ""
  const details = inDetails(ctx, x, y)
  swipe.on = details && ctx.layout.detailsMode === "full"
  swipe.x0 = x
  if (details) touch.area = ""
  touch.hover.on = false
  if (item && item.flags & LONG) {
    touch.longTimer = ctx.ui.timers.setTimeout(() => {
      touch.longTimer = null
      const now = current()
      if (!now || !touch.down || touch.dragging) return
      const target = findPressed(touch)
      if (!target) return
      touch.longFired = true
      touch.pressed.on = false
      run(now, target, "long", touch.x0, touch.y0)
      now.redraw()
    }, LONG_PRESS)
  }
  return true
}

/** The region the press began on, as drawn now. */
function findPressed(touch: TouchState): Hit | null {
  if (!touch.pressedHit) return null
  const on = touch.pressed.on
  touch.pressed.on = true
  const found = findMark(touch, touch.pressed)
  touch.pressed.on = on
  return found
}

function drag(ctx: Ctx, touch: TouchState, x: number, y: number) {
  const now = ctx.ui.timers.now()
  if (!touch.dragging) {
    if (Math.abs(x - touch.x0) < SLOP_X && Math.abs(y - touch.y0) < SLOP_Y) return false
    // Past the slop: no tap and no long press, only a scroll.
    touch.dragging = true
    touch.pressedHit = false
    touch.pressed.on = false
    clearLong(ctx, touch)
  }
  const step = y - touch.lastY
  touch.lastY = y
  if (swipe.on && x - swipe.x0 >= 8 && Math.abs(y - touch.y0) < 3) {
    swipe.on = false
    act.setDetails(ctx, false)
    return true
  }
  if (step && !touch.area && inDetails(ctx, touch.x0, touch.y0)) {
    scrollDetails(ctx, -step)
    return frameSoon(ctx, touch)
  }
  if (step && touch.area) {
    scrollBy(ctx, touch.area, step)
    const elapsed = Math.max(1, now - touch.movedAt)
    // Rows a second, smoothed over the last few moves.
    touch.velocity = touch.velocity * 0.4 + ((step * 1000) / elapsed) * 0.6
    touch.movedAt = now
  }
  return frameSoon(ctx, touch)
}

function release(ctx: Ctx, touch: TouchState, x: number, y: number) {
  clearLong(ctx, touch)
  const was = touch.down
  touch.down = false
  if (!was) return false
  if (touch.dragging) {
    touch.dragging = false
    const now = ctx.ui.timers.now()
    // A quick flick coasts on; a drag that stopped before the lift doesn't.
    if (touch.area && !ctx.ui.prefs.reduceMotion && now - touch.movedAt < 80 && Math.abs(touch.velocity) > 12) {
      const rows = Math.max(-60, Math.min(60, Math.round(touch.velocity * 0.25)))
      startFling(touch, touch.area, rows)
    }
    return true
  }
  touch.pressed.on = false
  if (touch.longFired || !touch.pressedHit) return true
  touch.pressedHit = false
  const item = hitAt(touch, x, y)
  if (!item || item.act !== touch.pressed.act || item.arg !== touch.pressed.arg || item.text !== touch.pressed.text) return true
  const before = ctx.client.state.modal
  run(ctx, item, "tap", x, y)
  const after = ctx.client.state.modal
  if (after && after !== before) {
    touch.ghostAt = ctx.ui.timers.now()
    touch.ghostX = x
    touch.ghostY = y
  }
  return true
}

function hover(ctx: Ctx, touch: TouchState, x: number, y: number) {
  if (touch.down) return false
  let item = hitAt(touch, x, y)
  if (item && item.flags & NOHOVER) item = null
  if (sameMark(touch.hover, item) || (!item && !touch.hover.on)) return false
  setMark(touch.hover, item)
  return frameSoon(ctx, touch)
}

function inDetails(ctx: Ctx, x: number, y: number) {
  const rect: Rect | null = ctx.layout.details
  return !!rect && !ctx.client.state.modal && x >= rect.x && x < rect.x + rect.columns && y >= rect.y && y < rect.y + rect.rows
}

function wheel(ctx: Ctx, touch: TouchState, x: number, y: number, direction: 1 | -1) {
  stopFling(touch)
  if (inDetails(ctx, x, y)) {
    scrollDetails(ctx, -direction * 3)
    return frameSoon(ctx, touch)
  }
  const where = areaAt(touch, x, y)
  if (!where) return false
  const { ui } = ctx
  switch (where.kind) {
    case "timeline":
      // The wheel scrolls the view, never the message cursor; quick notches go further.
      scrollBy(ctx, "timeline", direction * wheelRows(ui.timers.now(), direction))
      break
    case "rail":
      // The rail's wheel scrolls the list a whole entry a notch; the cursor stays where it is.
      scrollBy(ctx, "rail", direction * Math.max(1, ui.rail.railRows))
      break
    case "dialog":
      // The list turns under the highlight, which stays on its item.
      scrollBy(ctx, "dialog", direction * DIALOG_WHEEL_ROWS)
      break
    case "result":
      ui.list.index = Math.max(0, ui.list.index - direction)
      break
  }
  return frameSoon(ctx, touch)
}

/**
 * Draws now if the last frame is older than a frame's time, else once, a frame from now: a burst
 * of drags or wheel steps draws at most sixty frames a second.
 */
function frameSoon(ctx: Ctx, touch: TouchState) {
  const now = ctx.ui.timers.now()
  if (now - touch.drawnAt >= FRAME && !touch.frameTimer) return true
  if (!touch.frameTimer) {
    touch.frameTimer = ctx.ui.timers.setTimeout(() => {
      touch.frameTimer = null
      ctx.redraw()
    }, FRAME)
  }
  return false
}

function clearLong(ctx: Ctx, touch: TouchState) {
  if (touch.longTimer) ctx.ui.timers.clearTimeout(touch.longTimer)
  touch.longTimer = null
}

/** Moves an area's content `step` rows with the finger: positive when the finger moved down. */
export function scrollBy(ctx: Ctx, kind: AreaKind, step: number) {
  const { ui } = ctx
  switch (kind) {
    case "timeline": {
      const timeline = ui.timeline
      const most = Math.max(0, timeline.total - timeline.rows)
      timeline.follow = false
      timeline.offset = Math.max(0, Math.min(most, timeline.offset + step))
      if (timeline.offset === 0 && step < 0) timeline.follow = true
      if (step > 0 && timeline.offset >= most) void act.loadOlder(ctx)
      return
    }
    case "rail": {
      // Entries are two or three rows: whole entries move, the rest waits for more finger.
      const touch = ui.touch
      touch.remainder -= step
      const rows = Math.max(1, ui.rail.railRows)
      const whole = Math.trunc(touch.remainder / rows)
      if (!whole) return
      touch.remainder -= whole * rows
      ui.rail.free = true
      ui.rail.offset = Math.max(0, Math.min(Math.max(0, ui.rail.count - ui.rail.visible), ui.rail.offset + whole))
      return
    }
    case "dialog": {
      // The list moves; the highlight stays on its item, scrolled out of view if need be,
      // until a key moves it back into view.
      const list = ui.list
      const rows = Math.max(1, ui.modalRows)
      list.offset = Math.max(0, Math.min(Math.max(0, ui.listCount - rows), list.offset - step))
      list.free = true
      return
    }
    case "result":
      ui.list.index = Math.max(0, ui.list.index - step)
      return
  }
}

function startFling(touch: TouchState, kind: AreaKind, rows: number) {
  touch.flingKind = kind
  touch.flingDone = 0
  touch.fling.set(0)
  touch.fling.to(rows)
}

function stopFling(touch: TouchState) {
  if (!touch.flingKind) return
  touch.fling.set(0)
  touch.flingKind = ""
  touch.flingDone = 0
}

/** Moves a coasting fling on to this frame: the view calls it before drawing. */
export function applyFling(ctx: Ctx, frame: Frame) {
  const touch = ctx.ui.touch
  if (!touch.flingKind) return
  const value = Math.round(touch.fling.update(frame))
  const step = value - touch.flingDone
  touch.flingDone = value
  if (step) scrollBy(ctx, touch.flingKind, step)
  if (!touch.fling.moving) stopFling(touch)
}

/** Tints the pressed region, or the hovered one, over what was drawn. */
export function drawMarks(ctx: Ctx) {
  const { ui } = ctx
  const touch = ui.touch
  const now = ui.timers.now()
  touch.drawnAt = now
  const released = ui.released
  const pressed = touch.down && !touch.dragging ? findMark(touch, touch.pressed) : null
  if (pressed) {
    restyle(ctx, pressed, ctx.s.pressed)
    // Remembered, so the tint fades once the finger lifts.
    released.on = false
    released.act = pressed.act
    released.arg = pressed.arg
    released.text = pressed.text
    released.at = -1
    return
  }
  if (touch.down && touch.dragging) {
    // A press that became a drag leaves no tint behind.
    released.at = 0
  }
  if (released.at === -1 && !touch.down) {
    // Let go since the last frame: the tint starts to fade now.
    released.at = now
    released.on = !touch.dragging
  }
  const fading = released.on ? fadeMark(ctx, now) : null
  const hovered = touch.down ? null : findMark(touch, touch.hover)
  if (hovered && hovered !== fading && !(hovered.flags & NOHOVER)) restyle(ctx, hovered, ctx.s.hover)
}

/** The released region's press tint, fading over MOTION.press; the region, while it fades. */
function fadeMark(ctx: Ctx, now: number) {
  const { ui } = ctx
  const released = ui.released
  const ms = durationFor(ui, MOTION.press, tierOf(ctx.layout.screen.columns))
  const left = ms ? 1 - (now - released.at) / ms : 0
  const item = left > 0 ? findMark(ui.touch, released as Mark) : null
  if (!item) {
    released.on = false
    return null
  }
  restyle(ctx, item, ctx.s.pressed, quantize(left))
  ctx.frame.animate()
  return item
}

/**
 * Lets a module handle the regions whose action starts with `prefix` (`"viewer."`, `"menu."`):
 * a tap or long press on one that no built-in action takes runs the first handler whose prefix
 * matches, in the order they were registered.
 */
export function onAct(prefix: string, handler: ActHandler) {
  actHandlers.push({ prefix, handler })
}

function runRegistered(ctx: Ctx, item: Hit, gesture: "tap" | "long", x: number, y: number) {
  for (const entry of actHandlers) {
    if (item.act.startsWith(entry.prefix)) {
      entry.handler(ctx, item, gesture, x, y)
      return
    }
  }
}

/** What a region does: a tap, or its long press. */
export function run(ctx: Ctx, item: Hit, gesture: "tap" | "long", x: number, y: number) {
  const { client, ui } = ctx
  const state = client.state
  switch (item.act) {
    case "rail.account":
      client.cycleAccount()
      return
    case "rail.search":
      client.set({ focus: "search" })
      return
    case "rail.clear":
      client.set({ query: "", focus: "chats" })
      return
    case "rail.tab":
    case "rail.less":
    case "rail.more": {
      const tab = railTabAt(item.arg)
      if (tab) {
        act.setView(ctx, tab.id)
        if (state.focus !== "search") act.focusTo(ctx, "chats")
      }
      return
    }
    case "rail.chat": {
      const chats = railChats(ctx)
      const chat = chats[item.arg] && chatKey(chats[item.arg]!) === item.text ? chats[item.arg] : chats.find((entry) => chatKey(entry) === item.text)
      if (!chat) return
      ui.rail.free = false
      if (gesture === "long") {
        // A held chat opens with its actions: pin, mute, archive and the rest, each reviewed.
        void act.openChat(ctx, chat, "messages").then(() => act.openFeatures(ctx))
        return
      }
      void act.openChat(ctx, chat)
      return
    }
    case "header.back":
      act.focusTo(ctx, "chats")
      return
    case "header.title":
    case "header.details":
      act.toggleDrawer(ctx)
      return
    case "header.actions":
      act.openFeatures(ctx)
      return
    case "drawer.close":
      if (ui.drawer.open) act.toggleDrawer(ctx)
      return
    case "tl.older":
      void act.loadOlder(ctx)
      return
    case "tl.jump":
      if (item.arg >= 0) act.jumpTo(ctx, item.arg)
      else act.last(ctx)
      act.focusTo(ctx, "messages")
      return
    case "tl.empty":
      act.focusTo(ctx, "messages")
      return
    case "tl.bubble": {
      // The first tap only selects, even on the message the cursor already marks while the
      // composer has the keys; a second tap on it, or holding it, opens its context menu.
      const already = state.selectedMessage === item.arg && state.focus === "messages"
      selectMessage(ctx, item.arg)
      if (gesture === "long" || already) openMenu(ctx, "context", { x, y, columns: 1, rows: 1 })
      return
    }
    case "tl.part":
      selectMessage(ctx, item.arg)
      if (gesture === "long") return openMenu(ctx, "context", { x, y, columns: 1, rows: 1 })
      return runPart(ctx, item.arg, item.text)
    case "tl.chip": {
      selectMessage(ctx, item.arg)
      openReact(ctx)
      const at = QUICK.indexOf(item.text)
      if (at >= 0) ui.list.index = at
      return
    }
    case "find.field":
      act.focusTo(ctx, "find")
      placeCursor(ui.findEditor, x - item.arg)
      return
    case "find.prev":
    case "find.next":
      stepFind(ctx, item.act === "find.next" ? 1 : -1)
      return
    case "find.close":
      findKeys(ctx, synthKey("escape"))
      return
    case "strip.cancel": {
      const chat = state.selected
      if (!chat) return
      const wasEdit = !!state.draft.edit
      if (state.draft.reply || wasEdit) {
        client.set({ draft: { ...state.draft, reply: undefined, edit: undefined, ...(wasEdit ? { text: "" } : {}) } })
        if (wasEdit) syncComposer(ctx)
      } else if (state.draft.voice) void client.command("/cancel").then(() => syncComposer(ctx))
      // The last staged file comes off, as /detach does; the original file is kept.
      else if (state.draft.paths.length) void client.command("/detach " + state.draft.paths.length).then(() => ctx.redraw())
      return
    }
    case "composer": {
      const chat = state.selected
      if (!chat) return
      const editor = composerFor(ui, chatKey(chat), state.draft.text)
      act.focusTo(ctx, "compose")
      // The cursor goes to the tapped cell: its wrapped row, its column, by grapheme.
      const offset = cursorAt(editor.value, Math.max(1, item.arg2), item.arg + (y - item.y), x - item.x - 2)
      editor.cursor = offset
      editor.anchor = -1
      editor.preferredColumn = -1
      return
    }
    case "composer.send":
      return send(ctx)
    case "hint":
      return runHint(ctx, item.text)
    case "slash.row":
      ui.slash.index = item.arg
      slashComplete(ctx)
      return
    case "status.menu":
      act.open(ctx, gesture === "long" ? "help" : "commands")
      return
    case "status.find":
      stepFind(ctx, -1)
      return
    case "status.view":
      act.setView(ctx, "all")
      return
    case "status.account":
      client.cycleAccount()
      return
    case "status.notice":
      if (state.notice) client.openModal("notice")
      return
    case "status.hint":
      act.open(ctx, item.text === "keys" ? "help" : "commands")
      return
    case "home":
      if (item.text === "finder") openFinder(ctx, false)
      else if (item.text === "new") openFinder(ctx, true)
      else if (item.text === "settings") act.open(ctx, "settings")
      else act.open(ctx, item.text === "keys" ? "help" : "commands")
      return
    case "ui.hideRail":
      act.toggleRail(ctx)
      return
    case "ui.settings":
      act.open(ctx, "settings")
      return
    case "ui.newChat":
      openFinder(ctx, true)
      return
    case "ui.accounts":
      openMenu(ctx, "accounts", item)
      return
    case "ui.account": {
      const account = item.arg < 0 ? "" : state.accounts[item.arg]?.account ?? ""
      client.set({ account })
      ui.rail.offset = 0
      return
    }
    case "ui.railEmpty":
      if (item.text === "retry") void client.refresh()
      else if (item.text === "clear") client.set({ query: "", focus: "chats" })
      else {
        client.set({ query: "", account: "" })
        act.setView(ctx, "all")
      }
      return
    case "ui.chatMenu":
      openMenu(ctx, "chatMenu", item)
      return
    case "ui.media": {
      const at = act.newestMedia(ctx)
      if (at >= 0) act.openMedia(ctx, at)
      else client.notice("No media in the loaded history.")
      return
    }
    case "ui.find":
      openFind(ctx)
      return
    case "ui.checkSend":
      act.focusTo(ctx, "messages")
      client.notice("Check the chat on your phone, then type /reviewed to send again.")
      return
    case "ui.attach":
      act.focusTo(ctx, "compose")
      act.open(ctx, "attach")
      return
    case "ui.emoji":
      act.focusTo(ctx, "compose")
      openMenu(ctx, "emoji", item)
      return
    case "ui.record":
      act.focusTo(ctx, "compose")
      void client.startRecording().then(() => ctx.redraw())
      return
    case "ui.closeDetails":
      act.setDetails(ctx, false)
      return
    case "dialog.scrim": {
      const dialog = state.locked ? DIALOGS.lock : state.modal ? DIALOGS[state.modal] : undefined
      if (dialog && (dialog.scrim?.(ctx) ?? true)) dialog.keys(ctx, synthKey("escape"))
      return
    }
    case "none":
      return
    case "dialog.close":
    case "dialog.key": {
      const dialog = state.locked ? DIALOGS.lock : state.modal ? DIALOGS[state.modal] : undefined
      if (!dialog) return
      if (item.text === "viewer:next" || item.text === "viewer:previous") return stepMedia(ctx, item.text === "viewer:next" ? 1 : -1)
      dialog.keys(ctx, synthKey(item.act === "dialog.close" ? "escape" : item.text))
      return
    }
    case "dialog.row": {
      const dialog = state.modal ? DIALOGS[state.modal] : undefined
      if (!dialog) return
      ui.list.index = item.arg
      if (dialog.tapRow) dialog.tapRow(ctx, item.arg)
      else dialog.keys(ctx, synthKey("enter"))
      return
    }
    case "dialog.field":
      placeCursor(ui.field, x - item.arg + item.arg2)
      return
    case "dialog.choice":
      ui.field = createEditor(item.text)
      return
    case "dialog.emoji": {
      const dialog = state.modal ? DIALOGS[state.modal] : undefined
      // The first tap chooses; a second on the same one is the explicit confirmation.
      if (ui.list.index === item.arg && dialog) dialog.keys(ctx, synthKey("enter"))
      else ui.list.index = item.arg
      return
    }
    default:
      runRegistered(ctx, item, gesture, x, y)
  }
}

function selectMessage(ctx: Ctx, index: number) {
  const { client, ui } = ctx
  if (index < 0 || index >= client.state.messages.length) return
  client.set({ selectedMessage: index, focus: "messages" })
  ui.timeline.follow = index === act.lastVisible(ctx) && ui.timeline.offset === 0
  ctx.redraw()
}

/** A card's own action: a quote jumps, a voice note plays, a poll option votes, media opens. */
function runPart(ctx: Ctx, index: number, part: string) {
  const { client, ui } = ctx
  const message = client.state.messages[index]
  if (!message) return
  if (part === "quote") {
    const at = message.quoted_id ? client.state.messages.findIndex((item) => item.id === message.quoted_id) : -1
    if (at >= 0) act.jumpTo(ctx, at)
    else client.notice(message.quoted_id ? "The quoted message is older than the loaded history." : "This message quotes nothing.")
    return
  }
  if (part === "voice") {
    if (ui.voice.id === message.id) {
      ui.voice.id = ""
      return
    }
    if (!client.demo) {
      // The terminal plays no audio itself: the native app does, as the play key says.
      client.native("Voice notes play in the native app; the terminal keeps a text view.")
      return
    }
    // The synthetic demo shows playback without sound: the ▶ becomes ■ and the waveform fills.
    ui.voice.id = message.id
    ui.voice.since = ctx.now
    return
  }
  if (part === "media" || part === "document") {
    act.openMedia(ctx, index)
    return
  }
  if (part.startsWith("poll:")) {
    const option = message.poll?.options[Number(part.slice(5))]
    act.openFeatures(ctx, "vote")
    if (option && ui.panels.feature.feature?.id === "vote" && !ui.panels.feature.review) ui.field = createEditor(option.text)
    return
  }
  if (part.startsWith("button:") || part === "buttons") {
    // The option's number is filled in; its review still asks before anything is chosen.
    act.openFeatures(ctx, "select")
    const at = part === "buttons" ? -1 : Number(part.slice(7))
    if (at >= 0 && ui.panels.feature.feature?.id === "select" && !ui.panels.feature.review) ui.field = createEditor(String(at + 1))
    return
  }
  if (part === "retry") {
    // Not sent: the words go back into the composer, to be reviewed and sent again by hand.
    if (!client.state.draft.text && message.text) client.draft(message.text)
    syncComposer(ctx)
    act.focusTo(ctx, "compose")
    client.notice("Review the message, then send it again. Nothing was retried.")
    return
  }
  if (part === "votes") {
    act.openFeatures(ctx, "vote")
    return
  }
  if (ui.timeline.follow || client.state.focus === "messages") act.open(ctx, "actions")
}

/**
 * The send button, and the hint's "Enter send": with the / list open it completes, as Enter does
 * there; otherwise the draft goes to its review. Nothing is sent before the review's Send.
 */
function send(ctx: Ctx) {
  act.focusTo(ctx, "compose")
  if (slashKeys(ctx, "enter", () => slashComplete(ctx))) return
  submitComposer(ctx)
}

function runHint(ctx: Ctx, which: string) {
  const { client } = ctx
  switch (which) {
    case "send":
      return send(ctx)
    case "newline":
      act.focusTo(ctx, "compose")
      composerKeys(ctx, { ...synthKey("paste"), text: "\n" })
      return
    case "slash": {
      act.focusTo(ctx, "compose")
      // An empty draft starts a / command and its list; otherwise the palette has them all.
      if (!client.state.draft.text) composerKeys(ctx, synthKey("char:/"))
      else act.open(ctx, "commands")
      return
    }
    case "mention":
      act.focusTo(ctx, "compose")
      void client.mentionMembers().then(() => ctx.redraw())
      return
    case "reply":
      return act.reply(ctx)
    case "messageActions":
      if (client.message()) act.open(ctx, "actions")
      return
    case "write":
      act.focusTo(ctx, "compose")
      return
    case "actions":
      act.openFeatures(ctx)
      return
    case "commands":
      act.open(ctx, "commands")
      return
    case "find":
      openFind(ctx)
      return
    case "back":
      composerKeys(ctx, synthKey("escape"))
      return
  }
}

/** Puts a one-line field's cursor at a column of its text. */
function placeCursor(editor: { value: string; cursor: number; anchor: number }, column: number) {
  let at = 0
  let used = 0
  const value = editor.value
  while (at < value.length) {
    const packed = clusterAt(value, at)
    const width = clusterWidth(packed)
    if (used + width > column) break
    used += width
    at = clusterEnd(packed)
  }
  editor.cursor = at
  editor.anchor = -1
}
