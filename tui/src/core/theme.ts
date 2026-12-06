import { readFileSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

/** The active Omarchy palette, as semantic slots. Every colour is `#rrggbb`. */
export interface Palette {
  bg: string
  mutedBg: string
  surface: string
  fg: string
  dim: string
  accent: string
  panel: string
  danger: string
  border: string
  /** Terminal colours 1 to 6 and their bright variants, for sender names. */
  ansi: string[]
  blue: string
  cyan: string
  yellow: string
  green: string
}

// OmaX's restrained surface hierarchy, used when no Omarchy theme is readable.
export const fallback: Palette = {
  bg: "#000000", mutedBg: "#070707", surface: "#101010", fg: "#f5f5f5", dim: "#a3a3a3", accent: "#7bc5a3",
  panel: "#0f1825", danger: "#e690a0", border: "#2f2f2f",
  ansi: ["#e690a0", "#7bc5a3", "#e5c07b", "#7aa2f7", "#c678dd", "#56b6c2", "#f0a0b0", "#98d8b8", "#f0d090", "#9ab8ff", "#d898e8", "#78d0dc"],
  blue: "#7aa2f7", cyan: "#56b6c2", yellow: "#e5c07b", green: "#7bc5a3",
}

function channel(color: string, index: number) {
  return parseInt(color.slice(1 + index * 2, 3 + index * 2), 16)
}

function hex(red: number, green: number, blue: number) {
  return "#" + [red, green, blue].map((value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0")).join("")
}

/** `a` moved toward `b` by `amount`, 0 to 1. */
export function mix(a: string, b: string, amount: number) {
  return hex(
    channel(a, 0) + (channel(b, 0) - channel(a, 0)) * amount,
    channel(a, 1) + (channel(b, 1) - channel(a, 1)) * amount,
    channel(a, 2) + (channel(b, 2) - channel(a, 2)) * amount,
  )
}

/** WCAG relative luminance. */
export function luminance(color: string) {
  const linear = (value: number) => {
    const unit = value / 255
    return unit <= 0.03928 ? unit / 12.92 : Math.pow((unit + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * linear(channel(color, 0)) + 0.7152 * linear(channel(color, 1)) + 0.0722 * linear(channel(color, 2))
}

/** Perceptual lightness, CIE L* scaled to 0 to 1: what "how much lighter" means to the eye. */
export function lightness(color: string) {
  const y = luminance(color)
  const l = y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (24389 / 27) * y
  return l / 100
}

/** WCAG contrast ratio between two colours, 1 to 21. */
export function contrast(a: string, b: string) {
  const first = luminance(a)
  const second = luminance(b)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

/** A colour's hue, saturation and lightness, each 0 to 1; the hue is -1 for a grey. */
export function toHsl(color: string) {
  const red = channel(color, 0) / 255
  const green = channel(color, 1) / 255
  const blue = channel(color, 2) / 255
  const high = Math.max(red, green, blue)
  const low = Math.min(red, green, blue)
  const l = (high + low) / 2
  // Grey has no hue: -1, as Qt says, and Tint.js then turns from 0.6.
  if (high === low) return { h: -1, s: 0, l }
  const d = high - low
  const s = l > 0.5 ? d / (2 - high - low) : d / (high + low)
  const h = high === red ? (green - blue) / d + (green < blue ? 6 : 0) : high === green ? (blue - red) / d + 2 : (red - green) / d + 4
  return { h: h / 6, s, l }
}

/** `#rrggbb` from hue, saturation and lightness, each 0 to 1; the hue wraps. */
export function fromHsl(h: number, s: number, l: number) {
  const hue = ((h % 1) + 1) % 1
  const part = (n: number) => {
    const k = (n + hue * 12) % 12
    const a = s * Math.min(l, 1 - l)
    return (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255
  }
  return hex(part(0), part(8), part(4))
}

/** Tint.js personColor: one colour per person, the accent's hue turned by one of eight steps. */
export function personColor(key: string, accent: string) {
  if (!key) return accent
  let code = 0
  for (let index = 0; index < key.length; index++) code = (code * 31 + key.charCodeAt(index)) >>> 0
  const { h, s, l } = toHsl(accent)
  return fromHsl((h >= 0 ? h : 0.6) + (code % 8) / 8, Math.max(0.45, s), Math.min(0.78, Math.max(0.62, l)))
}

/** Tint.js accountColor: the first account is the accent, the next ones sit apart from it on the wheel. */
export function accountColor(index: number, accent: string) {
  const position = Math.max(0, Math.floor(index) || 0)
  if (position === 0) return accent
  const steps = [1 / 3, 2 / 3, 1 / 6, 1 / 2, 5 / 6]
  const { h, s, l } = toHsl(accent)
  return fromHsl((h >= 0 ? h : 0.6) + steps[(position - 1) % steps.length]!, Math.max(0.45, s), Math.min(0.74, Math.max(0.58, l)))
}

/** Tint.js draftColor: a fixed warm amber at the accent's strength. */
export function draftColor(accent: string) {
  const { s, l } = toHsl(accent)
  return fromHsl(0.11, Math.max(0.55, s), Math.min(0.74, Math.max(0.6, l)))
}

const HUES = ["red", "green", "yellow", "blue", "magenta", "cyan"]

export function parseTheme(text: string): Palette {
  const entries: Record<string, string> = {}
  for (const match of text.matchAll(/^\s*(\w+)\s*=\s*["'](#[0-9a-fA-F]{6})["']/gm)) {
    entries[match[1]!] = match[2]!.toLowerCase()
  }
  const pick = (keys: string[], otherwise: string) => keys.map((key) => entries[key]).find(Boolean) ?? otherwise
  const bg = pick(["background"], fallback.bg)
  const fg = pick(["bright_foreground", "foreground"], fallback.fg)
  // The secondary tone is the native app's: the text colour three tenths of the way to the background.
  const dim = mix(fg, bg, 0.32)
  // Omarchy's colors.toml names its hues (red … cyan, bright_red …); terminal themes number them.
  const ansi: string[] = []
  for (let index = 1; index <= 6; index++) ansi.push(pick([`color${index}`, HUES[index - 1]!], fallback.ansi[index - 1]!))
  for (let index = 9; index <= 14; index++) {
    const bright = pick([`color${index}`, `bright_${HUES[index - 9]!}`], "")
    if (bright) ansi.push(bright)
  }
  return {
    bg,
    mutedBg: pick(["darker_background", "dark_background", "background"], fallback.mutedBg),
    surface: pick(["lighter_background", "dark_background", "background"], fallback.surface),
    fg,
    dim,
    accent: pick(["accent", "blue", "green", "foreground"], fallback.accent),
    panel: pick(["selection", "lighter_background", "muted"], fallback.panel),
    danger: pick(["red", "bright_red", "color1"], fallback.danger),
    border: pick(["border"], mix(bg, dim, 0.35)),
    ansi,
    blue: pick(["blue", "color4"], fallback.blue),
    cyan: pick(["cyan", "color6"], fallback.cyan),
    yellow: pick(["yellow", "color3"], fallback.yellow),
    green: pick(["green", "color2"], fallback.green),
  }
}

/** Where the active Omarchy theme's colours are. */
export function themePath(env: Record<string, string | undefined> = process.env) {
  const state = env.XDG_STATE_HOME && env.XDG_STATE_HOME.startsWith("/") ? env.XDG_STATE_HOME : join(homedir(), ".local/state")
  return join(state, "omarchy/current/theme/colors.toml")
}

export function readTheme(path = themePath()): Palette {
  try {
    return parseTheme(readFileSync(path, "utf8"))
  } catch {
    return fallback
  }
}

/** The Omarchy theme, or null when its colours can't be read: what `auto` falls back from. */
export function readThemeOrNull(path = themePath()): Palette | null {
  try {
    return parseTheme(readFileSync(path, "utf8"))
  } catch {
    return null
  }
}

// The terminal's own colours, from its replies to OSC 10, 11 and 4.

/** Which palette to draw with: Omarchy's, the terminal's, or chosen by what the terminal shows. */
export type ThemeMode = "auto" | "omarchy" | "terminal"

export function themeMode(env: Record<string, string | undefined> = process.env): ThemeMode {
  const value = (env.OMAWHATSAPP_THEME ?? "").trim().toLowerCase()
  return value === "omarchy" || value === "terminal" ? value : "auto"
}

/** What the terminal said its colours are: its text, its background and its sixteen colours. */
export interface TerminalColors {
  fg: string
  bg: string
  ansi: string[]
}

export function emptyTerminalColors(): TerminalColors {
  return { fg: "", bg: "", ansi: [] }
}

/** The longest reply payload read: anything longer is not a colour. */
const REPLY_MAX = 48

/**
 * A colour as a terminal reports it: `rgb:r/g/b` with one to four hex digits a channel, or
 * `#rrggbb`. Anything else, or anything longer than a colour can be, is null.
 */
export function parseOscColor(value: string): string | null {
  if (value.length > 32) {
    return null
  }
  const hash = /^#([0-9a-fA-F]{6})$/.exec(value)
  if (hash) {
    return `#${hash[1]!.toLowerCase()}`
  }
  const rgb = /^rgba?:([0-9a-fA-F]{1,4})\/([0-9a-fA-F]{1,4})\/([0-9a-fA-F]{1,4})(?:\/[0-9a-fA-F]{1,4})?$/.exec(value)
  if (!rgb) {
    return null
  }
  let out = "#"
  for (let index = 1; index <= 3; index++) {
    const digits = rgb[index]!
    const max = 16 ** digits.length - 1
    const byte = Math.round((parseInt(digits, 16) / max) * 255)
    out += byte.toString(16).padStart(2, "0")
  }
  return out
}

/**
 * A reply to a colour query, as tui hands it over (the text between `ESC ]` and its terminator):
 * `10;rgb:…` is the text colour, `11;…` the background and `4;n;…` colour n. Null for anything
 * else, or longer than a reply can be.
 */
export function parseOscReply(text: string): { slot: "fg" | "bg" | number; color: string } | null {
  if (text.length > REPLY_MAX) {
    return null
  }
  const match = /^(10|11|4;(\d{1,2}));(.+)$/.exec(text)
  if (!match) {
    return null
  }
  const color = parseOscColor(match[3]!)
  if (!color) {
    return null
  }
  if (match[1] === "10") {
    return { slot: "fg", color }
  }
  if (match[1] === "11") {
    return { slot: "bg", color }
  }
  const index = Number(match[2])
  return index >= 0 && index < 16 ? { slot: index, color } : null
}

/** Records a reply in `colors`; true when it changed them. */
export function applyOscReply(colors: TerminalColors, text: string) {
  const reply = parseOscReply(text)
  if (!reply) {
    return false
  }
  if (reply.slot === "fg" || reply.slot === "bg") {
    if (colors[reply.slot] === reply.color) {
      return false
    }
    colors[reply.slot] = reply.color
    return true
  }
  if (colors.ansi[reply.slot] === reply.color) {
    return false
  }
  colors.ansi[reply.slot] = reply.color
  return true
}

/** The questions that ask a terminal for its colours: text, background, and the hues 1 to 6 and 9 to 14. */
export function oscQueries() {
  let out = "\x1b]10;?\x07\x1b]11;?\x07"
  for (const index of [1, 2, 3, 4, 5, 6, 9, 10, 11, 12, 13, 14]) {
    out += `\x1b]4;${index};?\x07`
  }
  return out
}

/**
 * A palette from the terminal's own colours. The accent is Omarchy's where it reads at 3:1 on
 * the terminal's background, and the terminal's blue otherwise.
 */
export function terminalPalette(term: TerminalColors, omarchy: Palette | null): Palette {
  const bg = term.bg
  const fg = term.fg
  const hue = (index: number) => term.ansi[index] || fallback.ansi[index - 1]!
  const ansi: string[] = []
  for (let index = 1; index <= 6; index++) ansi.push(hue(index))
  for (let index = 9; index <= 14; index++) {
    if (term.ansi[index]) ansi.push(term.ansi[index]!)
  }
  const blue = hue(4)
  const accent = omarchy && contrast(omarchy.accent, bg) >= 3 ? omarchy.accent : blue
  const dim = mix(fg, bg, 0.32)
  return {
    bg,
    mutedBg: bg,
    surface: mix(bg, fg, 0.04),
    fg,
    dim,
    accent,
    panel: mix(bg, accent, 0.25),
    danger: hue(1),
    border: mix(bg, dim, 0.35),
    ansi,
    blue,
    cyan: hue(6),
    yellow: hue(3),
    green: hue(2),
  }
}

/** How far apart two backgrounds' lightness may be before the terminal's is used: what a person notices. */
const LIGHTNESS_APART = 0.06

/**
 * The palette to draw with. `omarchy` always uses the Omarchy theme; `terminal` uses the
 * terminal's colours once it has said them; `auto` uses the terminal's when there is no Omarchy
 * theme, or when its background is visibly not the theme's (a light terminal, a themed host).
 */
export function choosePalette(mode: ThemeMode, omarchy: Palette | null, term: TerminalColors | null): Palette {
  const known = !!term && !!term.bg && !!term.fg
  if (mode === "omarchy" || !known) {
    return omarchy ?? fallback
  }
  if (mode === "terminal" || !omarchy) {
    return terminalPalette(term!, omarchy)
  }
  return Math.abs(lightness(term!.bg) - lightness(omarchy.bg)) > LIGHTNESS_APART ? terminalPalette(term!, omarchy) : omarchy
}

/** How long after asking the terminal its replies still count: later, Omarchy's palette stays. */
export const REPLY_WINDOW = 500

/**
 * The palette the app draws with, and the stamp that changes when it does. It starts as
 * Omarchy's, so the first frame never waits; the terminal's replies, within half a second of
 * each question, may then switch it once.
 */
export function createPaletteSource(mode: ThemeMode, read: () => Palette | null, stampOf: () => string) {
  let omarchy = read()
  let fileStamp = stampOf()
  const term = emptyTerminalColors()
  let palette = choosePalette(mode, omarchy, null)
  let changes = 0
  let deadline = -Infinity
  function choose() {
    const next = choosePalette(mode, omarchy, term)
    if (JSON.stringify(next) === JSON.stringify(palette)) {
      return false
    }
    palette = next
    changes++
    return true
  }
  return {
    /** Whether to ask the terminal at all: not when the Omarchy theme is asked for. */
    asks: mode !== "omarchy",
    palette: () => palette,
    stamp: () => `${fileStamp}:${changes}`,
    /** The questions were just sent: replies count for the next half second. */
    asked(now = Date.now()) {
      deadline = now + REPLY_WINDOW
    },
    /** A reply's text; true when the palette changed. */
    reply(text: string, now = Date.now()) {
      if (now > deadline || !applyOscReply(term, text)) {
        return false
      }
      return choose()
    },
    /** Reads the Omarchy theme again when its file changed, or always when forced; true when it did. */
    reload(force = false) {
      const next = stampOf()
      if (!force && next === fileStamp) {
        return false
      }
      fileStamp = next + (force ? `:${Date.now()}` : "")
      omarchy = read()
      palette = choosePalette(mode, omarchy, term.bg ? term : null)
      changes++
      return true
    },
  }
}

export type PaletteSource = ReturnType<typeof createPaletteSource>

/** The theme file's modification time, or 0: the 5 s tick reloads the theme when it changes. */
export function themeStamp(path = themePath()) {
  try {
    return statSync(path).mtimeMs
  } catch {
    return 0
  }
}

/** Colours derived from the palette for every surface the terminal draws. */
export interface Tokens {
  bg: string
  /** The rail: one shade off the app, instead of a divider. */
  surface: string
  /** Fields, chips, the day capsule: raised off the surface under them. */
  raised: string
  fg: string
  /** The secondary text tone, the QML `dim`: mix(fg, bg, 0.32). */
  dim: string
  secondary: string
  /** Quieter still, the QML `dimmer`: small labels, times, placeholders. */
  tertiary: string
  /** Decorative lines only, never text. */
  hairline: string
  /** A glass surface's luminous top edge. */
  edge: string
  /** What glass lightens toward: the text colour on a dark theme, white on a light one. */
  glassTint: string
  /** The header and composer bands. */
  glass: string
  /** Sheets, popovers and toasts. */
  sheet: string
  /** What the pointer is over, on the rail. */
  hover: string
  /** The QML selectedFill: the open chat, a highlighted list row. */
  selected: string
  accent: string
  danger: string
  border: string
  info: string
  warning: string
  success: string
  bubbleIn: string
  bubbleInText: string
  bubbleOut: string
  bubbleOutText: string
  /** A reply's quote inside each bubble. */
  insetIn: string
  insetOut: string
  /** A segmented control's track and its active pill. */
  track: string
  chipOn: string
  /** A field or a chip on glass, the rail or the app: a clear step over the glass band. */
  field: string
  /** A chip or a button on a sheet. */
  fieldSheet: string
  /** A button inside a bubble: lighter than the bubble, never a hole in it. */
  liftIn: string
  liftOut: string
  /** Your own reaction: the accent, mostly faded into the background. */
  tint: string
  /** The same as `selected`, by its older name. */
  selection: string
  /** One colour per person, by Tint.js's hash: `personIndex` says whose is whose. */
  persons: string[]
  /** The sender colours the tones hold: the person colours. */
  senders: string[]
  /** Each linked account's colour, by its position. */
  accounts: string[]
  /** An unsent draft's amber. */
  draft: string
  /** A light theme: glass mixes toward white, shadows toward black. */
  light: boolean
}

/** `from` moved toward `to` in small steps until `ok` holds, or as far as `limit`. */
function nudge(from: string, to: string, start: number, ok: (color: string) => boolean, limit = 0.6) {
  let amount = start
  let color = mix(from, to, amount)
  while (!ok(color) && amount < limit) {
    amount = Math.min(limit, amount + 0.02)
    color = mix(from, to, amount)
  }
  return color
}

/**
 * A text colour moved toward the strongest it can be on `surface` until it reads at `ratio`:
 * toward the text colour first, then toward white or black. Never further than it needs.
 */
export function readable(color: string, surface: string, ratio: number, toward: string) {
  if (contrast(color, surface) >= ratio) return color
  let next = nudge(color, toward, 0.05, (value) => contrast(value, surface) >= ratio, 1)
  if (contrast(next, surface) >= ratio) return next
  const extreme = luminance(surface) > 0.18 ? "#000000" : "#ffffff"
  next = nudge(next, extreme, 0.05, (value) => contrast(value, surface) >= ratio, 1)
  return next
}

/** Tint.js's hash of a person's key, into the eight person colours. */
export function personIndex(key: string) {
  let code = 0
  for (let index = 0; index < key.length; index++) code = (code * 31 + key.charCodeAt(index)) >>> 0
  return code % 8
}

/**
 * Every colour the terminal draws with, from the three that matter: the background, the text and
 * the accent. The formulas are the native app's (App.qml, Tint.js): tints are the text colour
 * mixed into the background, bubbles stand off it by a contrast floor, and glass lightens toward
 * the text colour (white on a light theme). Derived once per theme load.
 */
export function deriveTokens(palette: Palette, highContrast = false): Tokens {
  const light = luminance(palette.bg) > 0.4
  const bg = palette.bg
  const fg = highContrast ? (light ? "#000000" : "#ffffff") : palette.fg
  const accent = palette.accent
  const tint = (amount: number) => mix(bg, fg, amount)
  const surface = tint(0.03)
  const raised = tint(0.06)
  const selected = tint(0.18)
  const glassTint = light ? "#ffffff" : fg
  const glass = mix(bg, glassTint, 0.06)
  const sheet = mix(bg, glassTint, 0.1)
  const secondary = highContrast ? fg : readable(mix(fg, bg, 0.32), bg, 4.5, fg)
  const tertiary = highContrast ? fg : readable(mix(fg, bg, 0.55), bg, 3, fg)
  const info = [palette.blue, palette.cyan, accent].find((color) => contrast(color, bg) >= 3) ?? accent
  // Bubbles stand off the background, 1.35:1 at least; yours is an accent tint a clear step from theirs.
  const bubbleIn = nudge(bg, fg, 0.07, (color) => contrast(color, bg) >= 1.35, 0.4)
  let bubbleOut = nudge(bg, accent, 0.16, (color) => contrast(color, bg) >= 1.35 && Math.abs(lightness(color) - lightness(bubbleIn)) >= 0.03, 0.45)
  if (Math.abs(lightness(bubbleOut) - lightness(bubbleIn)) < 0.03) bubbleOut = nudge(bubbleOut, fg, 0.04, (color) => Math.abs(lightness(color) - lightness(bubbleIn)) >= 0.03)
  // Text on your bubbles reads at 4.5:1: on a mid-tone accent tint it moves toward black or white.
  let bubbleOutText = readable(fg, bubbleOut, 4.5, light ? "#000000" : "#ffffff")
  if (contrast(bubbleOutText, bubbleOut) < 4.5) {
    bubbleOut = bubbleIn
    bubbleOutText = fg
  }
  const edge = light ? mix(sheet, "#ffffff", 0.85) : mix(sheet, fg, 0.45)
  // Person colours: the accent's hue turned by eighths, each at least 3:1 where names are drawn.
  const persons: string[] = []
  const { h, s, l } = toHsl(accent)
  for (let step = 0; step < 8; step++) {
    let color = fromHsl((h >= 0 ? h : 0.6) + step / 8, Math.max(0.45, s), Math.min(0.78, Math.max(0.62, l)))
    for (const on of [bubbleIn, surface, raised, selected]) color = readable(color, on, 3, fg)
    persons.push(color)
  }
  const accounts: string[] = []
  for (let index = 0; index < 6; index++) accounts.push(readable(accountColor(index, accent), surface, 3, fg))
  return {
    bg,
    surface,
    raised,
    fg,
    dim: secondary,
    secondary,
    tertiary,
    hairline: mix(fg, bg, 0.85),
    edge,
    glassTint,
    glass,
    sheet,
    hover: mix(surface, fg, 0.08),
    selected,
    accent,
    danger: palette.danger,
    border: palette.border,
    info,
    warning: palette.yellow,
    success: palette.green,
    bubbleIn,
    bubbleInText: fg,
    bubbleOut,
    bubbleOutText,
    insetIn: mix(bubbleIn, bg, 0.35),
    insetOut: mix(bubbleOut, bg, 0.35),
    track: mix(surface, fg, 0.04),
    chipOn: mix(surface, fg, 0.2),
    field: mix(glass, fg, 0.1),
    fieldSheet: mix(sheet, fg, 0.1),
    liftIn: mix(bubbleIn, fg, 0.13),
    liftOut: mix(bubbleOut, fg, 0.13),
    tint: mix(accent, bg, 0.7),
    selection: selected,
    persons,
    senders: persons,
    accounts,
    draft: readable(draftColor(accent), bg, 3, fg),
    light,
  }
}

/** The most sender colours a theme gives: the tone slots after the fixed tones. */
export const SENDER_SLOTS = 12
