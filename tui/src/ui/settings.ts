import { widthOf, type Key, type Rect } from "tui"
import { BOLD } from "../core/format.ts"
import { clip } from "../core/text.ts"
import * as act from "./commands.ts"
import { fill, put, putRight, type Ctx } from "./ctx.ts"
import { registerDialog, type Dialog } from "./dialogs.ts"
import { capsule, toggle } from "./glass.ts"
import { imagesPossible, toggleImages } from "./images.ts"
import { onAct } from "./pointer.ts"
import { BG, TONE } from "./tokens.ts"
import { hit } from "./touch.ts"

// Settings, in the native app's sections and words. What the terminal
// decides for itself changes at once, for this session, and says which
// variable keeps it; what the app shares with the desktop app shows read
// only, with where to change it. Nothing here links, unlinks or writes chat
// data: those stay in OmaWhatsApp itself.

/** One row of a section: a switch, a choice, a value to read, a button, or a line of text. */
interface Row {
  label: string
  /** Under the label, dim: what it does, or where to change it. */
  detail: string
  kind: "toggle" | "choice" | "value" | "button" | "text"
  /** A switch's state; a choice's options and which is on; a value's text. */
  on?: boolean
  options?: readonly string[]
  chosen?: number
  value?: string
  run?: (ctx: Ctx, option: number) => void
}

const SESSION = (variable: string) => `For this session · set ${variable} to keep`
const SHARED = "Change in OmaWhatsApp"

function readingRows(): Row[] {
  return [
    { label: "Mark chats read when you open them", detail: "Never from the terminal: it reads quietly, and nothing here sends a read receipt", kind: "value", value: "Off here" },
    { label: "Mark chats read when you reply", detail: SHARED, kind: "text" },
    { label: "Send read receipts to contacts", detail: SHARED, kind: "text" },
    { label: "Show me online while OmaWhatsApp has focus", detail: SHARED, kind: "text" },
  ]
}

function chatsRows(ctx: Ctx): Row[] {
  const state = ctx.client.state
  const prefs = ctx.ui.prefs
  return [
    { label: "Enter sends messages", detail: SHARED, kind: "value", value: state.enterSends ? "On" : "Off" },
    { label: "Message box grows up to", detail: SHARED, kind: "value", value: state.composerMaxLines ? `${state.composerMaxLines} lines` : "4 lines" },
    { label: "Time format", detail: SHARED, kind: "value", value: state.timeFormat === "12h" ? "12-hour" : state.timeFormat === "24h" ? "24-hour" : "System" },
    {
      label: "Chat list density", detail: SESSION("OMAWHATSAPP_DENSITY"), kind: "choice", options: ["Comfortable", "Compact"], chosen: prefs.density === "compact" ? 1 : 0,
      run: (c, option) => {
        c.ui.prefs.density = option === 1 ? "compact" : "comfortable"
      },
    },
  ]
}

function mediaRows(ctx: Ctx): Row[] {
  const prefs = ctx.ui.prefs
  return [
    {
      label: "Image previews",
      detail: imagesPossible(ctx.ui) ? SESSION("OMAWHATSAPP_IMAGES") : "This terminal shows media as cards: it needs truecolour",
      kind: "toggle", on: prefs.images !== "off" && imagesPossible(ctx.ui),
      run: (c) => {
        if (!imagesPossible(c.ui)) {
          c.client.notice("Pictures need a truecolour terminal; media stays as cards here.")
          return
        }
        toggleImages(c.ui)
      },
    },
    {
      label: "Chat photos", detail: SESSION("OMAWHATSAPP_AVATARS"), kind: "toggle", on: prefs.avatars,
      run: (c) => {
        c.ui.prefs.avatars = !c.ui.prefs.avatars
      },
    },
    { label: "Download received media automatically", detail: SHARED, kind: "button", value: "Review", run: (c) => act.openFeatures(c, "media-mode") },
  ]
}

function notificationRows(): Row[] {
  return [
    { label: "Desktop notifications", detail: SHARED, kind: "text" },
    { label: "What popups show", detail: SHARED, kind: "text" },
    { label: "Notification preferences", detail: "Read them here; changes are reviewed", kind: "button", value: "Open", run: (c) => act.openFeatures(c, "notifications") },
  ]
}

function accountRows(ctx: Ctx): Row[] {
  const rows: Row[] = ctx.client.state.accounts.map((account) => ({
    label: account.account,
    detail: account.error ? account.error : account.ready ? "Linked · syncing in the background" : "Syncing",
    kind: "text" as const,
  }))
  if (!rows.length) {
    rows.push({ label: "No linked account yet.", detail: "Link one from OmaWhatsApp's settings", kind: "text" })
  }
  rows.push({ label: "Link another account", detail: SHARED, kind: "text" })
  rows.push({ label: "Account and sync status", detail: "", kind: "button", value: "Open", run: (c) => act.openFeatures(c, "status") })
  return rows
}

function shortcutRows(): Row[] {
  return [
    { label: "Keyboard shortcuts", detail: "Every key, and how to change one", kind: "button", value: "Show", run: (c) => act.open(c, "help") },
    { label: "Commands", detail: "Everything the app can do, by name", kind: "button", value: "Open", run: (c) => act.open(c, "commands") },
  ]
}

function terminalRows(ctx: Ctx): Row[] {
  const prefs = ctx.ui.prefs
  return [
    {
      label: "Reduce motion", detail: SESSION("OMAWHATSAPP_REDUCE_MOTION=1"), kind: "toggle", on: prefs.reduceMotion,
      run: (c) => {
        c.ui.prefs.reduceMotion = !c.ui.prefs.reduceMotion
      },
    },
    {
      label: "Frosted bands and sheets", detail: SESSION("OMAWHATSAPP_GLASS=0"), kind: "toggle", on: prefs.glass,
      run: (c) => {
        c.ui.prefs.glass = !c.ui.prefs.glass
      },
    },
    { label: "Glyphs", detail: "Set OMAWHATSAPP_GLYPHS or OMAWHATSAPP_ASCII=1", kind: "value", value: prefs.glyphs === "ascii" ? "ASCII" : prefs.glyphs === "nerd" ? "Nerd Font" : "Unicode" },
  ]
}

function aboutRows(): Row[] {
  return [
    { label: "OmaWhatsApp", detail: "The terminal client", kind: "text" },
    { label: "Nothing private", detail: "Settings live in a private preferences file on this device. Chats stay in wacli's local mirror; nothing here sends chat data anywhere.", kind: "text" },
    { label: "About and versions", detail: "", kind: "button", value: "Open", run: (c) => act.openFeatures(c, "about") },
  ]
}

// The native app's order: Reading, Notifications, Chats, Media, then accounts and the rest.
const SECTIONS: { title: string; rows: (ctx: Ctx) => Row[] }[] = [
  { title: "Reading", rows: readingRows },
  { title: "Notifications", rows: notificationRows },
  { title: "Chats", rows: chatsRows },
  { title: "Media", rows: mediaRows },
  { title: "Accounts", rows: accountRows },
  { title: "Shortcuts", rows: shortcutRows },
  { title: "Terminal", rows: terminalRows },
  { title: "About", rows: aboutRows },
]

/** The nav's width beside the card, from 80 columns; below, the sections are a list that pushes. */
const NAV = 22

/** Settings show side by side: the nav and the card. */
const split = (ctx: Ctx) => ctx.layout.screen.columns >= 80

function wrap(text: string, width: number) {
  const lines: string[] = []
  let current = ""
  for (const word of text.split(" ")) {
    const next = current ? `${current} ${word}` : word
    if (widthOf(next) > width && current) {
      lines.push(current)
      current = word
    } else {
      current = next
    }
  }
  if (current) {
    lines.push(current)
  }
  return lines
}

function drawNav(ctx: Ctx, rect: Rect) {
  const { s, ui } = ctx
  const state = ui.settings
  for (let index = 0; index < SECTIONS.length; index++) {
    const y = rect.y + index * (rect.rows >= SECTIONS.length * 2 ? 2 : 1)
    if (y >= rect.y + rect.rows) {
      break
    }
    const on = index === state.section
    const row = { x: rect.x, y, columns: rect.columns, rows: 1 }
    if (on) {
      fill(ctx, row, s.style(BG.selected, TONE.fg))
      put(ctx, rect.x, y, ctx.g.gutter, s.style(BG.selected, state.pushed ? TONE.dim : TONE.accent), row)
      put(ctx, rect.x + 2, y, clip(SECTIONS[index]!.title, rect.columns - 3), s.style(BG.selected, TONE.fg, BOLD), row)
    } else {
      put(ctx, rect.x + 2, y, clip(SECTIONS[index]!.title, rect.columns - 3), s.style(BG.sheet, TONE.dim), row)
    }
    hit(ui.touch, rect.x, y, rect.columns, 1, "settings.section", index)
  }
}

function drawCard(ctx: Ctx, rect: Rect, rows: readonly Row[], focused: boolean) {
  const { s, ui } = ctx
  const state = ui.settings
  let y = rect.y
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index]!
    if (y >= rect.y + rect.rows) {
      break
    }
    const on = focused && index === state.row
    const line = { x: rect.x, y, columns: rect.columns, rows: 1 }
    if (on) {
      put(ctx, rect.x, y, ctx.g.gutter, s.style(BG.sheet, TONE.accent), line)
    }
    // The control at the right, then the label in the room it leaves.
    let right = rect.x + rect.columns
    if (row.kind === "toggle") {
      const start = right - 5
      toggle(ctx, start, y, !!row.on, "settings.row", index, BG.sheet)
      right = start - 1
    } else if (row.kind === "choice" && row.options) {
      let width = 0
      for (const option of row.options) {
        width += widthOf(option) + 3
      }
      let x = right - width + 1
      if (x > rect.x + 12) {
        for (let option = 0; option < row.options.length; option++) {
          const chosen = option === row.chosen
          const start = x
          x = capsule(ctx, x, y, row.options[option]!, { fill: chosen ? BG.chipOn : BG.track, tone: chosen ? TONE.accent : TONE.dim, flags: chosen ? BOLD : 0, on: BG.sheet }, line)
          hit(ui.touch, start, y, x - start, 1, "settings.choice", index, String(option))
          x += 1
        }
        right = right - width
      }
    } else if (row.kind === "value" && row.value) {
      putRight(ctx, right, y, row.value, s.style(BG.sheet, TONE.dim), line)
      right -= widthOf(row.value) + 1
    } else if (row.kind === "button" && row.value) {
      const start = right - widthOf(row.value) - 2
      capsule(ctx, start, y, row.value, { fill: BG.chip, tone: TONE.fg, on: BG.sheet }, line)
      hit(ui.touch, start, y, right - start, 1, "settings.row", index)
      right = start - 1
    }
    put(ctx, rect.x + 2, y, clip(row.label, Math.max(4, right - rect.x - 3)), s.style(BG.sheet, TONE.fg, on ? BOLD : 0), line)
    y++
    if (row.detail) {
      for (const text of wrap(row.detail, Math.max(8, rect.columns - 4)).slice(0, 3)) {
        if (y >= rect.y + rect.rows) {
          break
        }
        put(ctx, rect.x + 2, y, text, s.style(BG.sheet, row.detail === SHARED ? TONE.tertiary : TONE.dim), rect)
        y++
      }
    }
    y++
  }
}

const settingsDialog: Dialog = {
  title: "Settings",
  columns: 96,
  rows: (ctx) => Math.max(16, Math.min(30, ctx.layout.screen.rows - 4)),
  sheet: { placement: "auto" },
  draw(ctx, rect) {
    const { s, ui } = ctx
    const state = ui.settings
    state.section = Math.max(0, Math.min(SECTIONS.length - 1, state.section))
    const section = SECTIONS[state.section]!
    const rows = section.rows(ctx)
    state.row = Math.max(0, Math.min(rows.length - 1, state.row))
    if (split(ctx)) {
      const nav = { x: rect.x + 1, y: rect.y + 1, columns: NAV - 2, rows: rect.rows - 1 }
      drawNav(ctx, nav)
      const card = { x: rect.x + NAV + 1, y: rect.y + 1, columns: rect.columns - NAV - 3, rows: rect.rows - 1 }
      put(ctx, card.x + 2, card.y, section.title.toUpperCase(), s.style(BG.sheet, TONE.tertiary), card)
      drawCard(ctx, { x: card.x, y: card.y + 2, columns: card.columns, rows: card.rows - 2 }, rows, state.pushed)
      return
    }
    // One pane: the list of sections, or one section pushed over it with a way back.
    if (!state.pushed) {
      drawNav(ctx, { x: rect.x + 1, y: rect.y + 1, columns: rect.columns - 2, rows: rect.rows - 1 })
      return
    }
    const bar = { x: rect.x, y: rect.y, columns: rect.columns, rows: 1 }
    put(ctx, rect.x + 1, rect.y, ctx.g.back, s.style(BG.sheet, TONE.fg, BOLD), bar)
    put(ctx, rect.x + 3, rect.y, section.title, s.style(BG.sheet, TONE.fg, BOLD), bar)
    hit(ui.touch, rect.x, rect.y, Math.min(rect.columns, widthOf(section.title) + 5), 1, "settings.back")
    fill(ctx, { x: rect.x, y: rect.y + 1, columns: rect.columns, rows: 1 }, s.style(BG.sheet, TONE.fg))
    drawCard(ctx, { x: rect.x, y: rect.y + 2, columns: rect.columns - 1, rows: rect.rows - 2 }, rows, true)
  },
  keys(ctx, key) {
    return settingsKeys(ctx, key)
  },
  items: (ctx) => SECTIONS.map((section, index) => ({ value: String(index), label: index === ctx.ui.settings.section ? `${section.title} (open)` : section.title })),
}

function settingsKeys(ctx: Ctx, key: Key) {
  const state = ctx.ui.settings
  const rows = SECTIONS[state.section]!.rows(ctx)
  if (key.name === "escape" || (key.name === "left" && state.pushed)) {
    if (state.pushed) {
      state.pushed = false
      return true
    }
    if (key.name === "escape") {
      act.close(ctx)
    }
    return true
  }
  if (!state.pushed) {
    if (key.name === "up" || (key.name === "tab" && key.shift)) {
      state.section = Math.max(0, state.section - 1)
      state.row = 0
    } else if (key.name === "down" || key.name === "tab") {
      state.section = Math.min(SECTIONS.length - 1, state.section + 1)
      state.row = 0
    } else if (key.name === "enter" || key.name === "right") {
      state.pushed = true
      state.row = 0
    }
    return true
  }
  if (key.name === "up") {
    state.row = Math.max(0, state.row - 1)
  } else if (key.name === "down" || key.name === "tab") {
    state.row = Math.min(rows.length - 1, state.row + 1)
  } else if (key.name === "enter" || (key.name === "char" && key.text === " ")) {
    runRow(ctx, rows[state.row], -1)
  } else if (key.name === "left" || key.name === "right") {
    const row = rows[state.row]
    if (row?.kind === "choice" && row.options) {
      runRow(ctx, row, Math.max(0, Math.min(row.options.length - 1, (row.chosen ?? 0) + (key.name === "right" ? 1 : -1))))
    }
  }
  return true
}

function runRow(ctx: Ctx, row: Row | undefined, option: number) {
  if (!row?.run) {
    return
  }
  if (row.kind === "button") {
    act.close(ctx)
  }
  const next = option >= 0 ? option : row.kind === "choice" && row.options ? ((row.chosen ?? 0) + 1) % row.options.length : 0
  row.run(ctx, next)
  ctx.redraw()
}

registerDialog("settings", settingsDialog)

onAct("settings.", (ctx, target) => {
  const state = ctx.ui.settings
  switch (target.act) {
    case "settings.section":
      state.section = target.arg
      state.row = 0
      state.pushed = !split(ctx) || state.pushed
      if (split(ctx)) {
        state.pushed = false
      }
      ctx.redraw()
      return
    case "settings.back":
      state.pushed = false
      ctx.redraw()
      return
    case "settings.row": {
      state.row = target.arg
      runRow(ctx, SECTIONS[state.section]!.rows(ctx)[target.arg], -1)
      return
    }
    case "settings.choice":
      state.row = target.arg
      runRow(ctx, SECTIONS[state.section]!.rows(ctx)[target.arg], Number(target.text))
      return
  }
})

/** Opens settings on a section, by its title. */
function openSettings(ctx: Ctx, section = "") {
  const at = SECTIONS.findIndex((item) => item.title === section)
  ctx.ui.settings.section = Math.max(0, at)
  ctx.ui.settings.row = 0
  ctx.ui.settings.pushed = at >= 0 && ctx.layout.screen.columns < 80
  act.open(ctx, "settings")
}

export { openSettings, SECTIONS }
