import type { ColorDepth, StyleInput, Styles, Theme } from "tui"
import { accountColor, deriveTokens, luminance, mix, readable, type Palette, type Tokens } from "../core/theme.ts"
import { BOLD, CODE, DIM, ITALIC, STRIKE } from "../core/format.ts"

// Surfaces, by index: what a cell's background is.
export const BG = {
  app: 0, rail: 1, raised: 2, bubbleIn: 3, bubbleOut: 4, selected: 5, dialog: 6, status: 7, cursor: 8,
  /** Your own reaction chip: an accent tint. */
  tint: 9,
  /** A mention of you, inside an incoming or outgoing bubble. */
  mentionIn: 10, mentionOut: 11,
  /** The message under the cursor: its bubble a step toward the accent. */
  bubbleInSelected: 12, bubbleOutSelected: 13,
  /** A find hit: the warning colour, text in the background colour. */
  match: 14,
  /** Only a cap's colour: the left edge of a bubble that wasn't sent. */
  danger: 15,
  /** The header and composer bands: a breath of light over the app. */
  glass: 16,
  /** A sheet or a popover, floating over the screen. */
  sheet: 17,
  /** A chip, a badge, a field, a day capsule: raised off the surface under it. */
  chip: 18,
  /** The active segment of a segmented control, on its track. */
  chipOn: 19,
  /** A segmented control's track. */
  track: 20,
  /** A quoted reply inside an incoming or outgoing bubble. */
  insetIn: 21,
  insetOut: 22,
  /** A toast, as light as a sheet. */
  toast: 23,
  /** What the pointer is over. */
  hover: 24,
  /** The accent as a fill: the primary button, send, the unread capsule. Its text is TONE.onAccent. */
  accentFill: 25,
  /** A chip or button on a sheet: BG.chip's step over the sheet's fill. */
  chipSheet: 26,
  /** A button inside an incoming or outgoing bubble: lighter than the bubble. */
  liftIn: 27,
  liftOut: 28,
} as const

/** The chip surface that stands off `surface`: a field on glass, a button on a sheet or in a bubble. */
export function chipOver(surface: number) {
  switch (surface) {
    case BG.sheet:
    case BG.dialog:
    case BG.toast:
    case BG.selected:
      return BG.chipSheet
    case BG.bubbleIn:
    case BG.bubbleInSelected:
    case BG.insetIn:
    case BG.mentionIn:
      return BG.liftIn
    case BG.bubbleOut:
    case BG.bubbleOutSelected:
    case BG.insetOut:
    case BG.mentionOut:
      return BG.liftOut
    default:
      return BG.chip
  }
}
// Tones, by index: what a cell's text colour means.
export const TONE = {
  fg: 0, dim: 1, accent: 2, info: 3, danger: 4, warning: 5, success: 6, onAccent: 7,
  /** The accent, mostly faded into the surface: a poll's empty meter. */
  faint: 8,
  /** Quieter than dim: small labels, times, placeholders. */
  tertiary: 9,
  /** Decorative lines only, never text. */
  hairline: 10,
  /** A glass surface's luminous top edge. */
  edge: 11,
  /** An unsent draft's amber. */
  draft: 12,
  /** Each linked account's colour, by its position: 13 to 18. Ask with `accountTone`. */
  account: 13,
  /** Sender colours, one per identity: 20 on. Ask with `senderTone`. */
  sender: 20,
} as const

/** Room for every surface and tone, in the interned style table. */
export const SURFACES = 32
export const TONES = 32
/** Account colours `TONE.account` holds. */
const ACCOUNTS = 6
const FLAGS = 64

export type Gutters = "caps" | "bar" | "line"

/**
 * Every style the terminal draws with, interned once per theme load: a view asks for a style by
 * surface, tone and flags and gets an id without allocating. tui has no transparent background,
 * so each surface's styles carry its own background.
 */
export interface StyleSet {
  tokens: Tokens
  depth: ColorDepth
  /** How bubbles are drawn: half-block caps on a fill, a ▎ bar, or a │ line without colour. */
  gutters: Gutters
  style: (surface: number, tone: number, flags?: number) => number
  link: (surface: number, tone: number, flags: number, url: string) => number
  /** The cap glyphs' style: the bubble's colour on the pane behind it. */
  cap: (bubble: number, pane: number) => number
  bgOf: (surface: number) => string
  theme: (surface: number) => Theme
  pill: (tone: number) => number
  /** An avatar's initials: the identity's colour on a dark tint of it. */
  avatar: (tone: number, surface: number) => number
  /**
   * A cell's style under the veil behind a sheet, `amount` of the way in (cut to eighths): its
   * background toward black, its text halfway into it. SGR dim in sixteen colours or fewer.
   */
  scrim: (id: number, amount?: number) => number
  /** A cell's style in a sheet's shadow: its background toward black, never lighter. */
  shadow: (id: number) => number
  /**
   * A sheet's cell, frosted: the sheet's fill tinted by `color` (0xrrggbb, the average of what is
   * under the whole sheet), lighter by `glow` steps under its top edge. True colour only.
   */
  frost: (content: number, color: number, glow?: number) => number
  /** A style's background as 0xrrggbb, or -1 when it is not a true colour. */
  rgbOf: (id: number) => number
  /** A cell's style under a finger or button held on it, `amount` of the way: its background toward the accent. */
  pressed: (id: number, amount?: number) => number
  /** A cell's style under the mouse pointer: its background a step lighter. */
  hover: (id: number) => number
  /** The tone of the account at a position in the account list. */
  accountTone: (index: number) => number
  reverse: number
}

/** The selected look of a bubble surface. */
export function selectedBubble(surface: number) {
  return surface === BG.bubbleOut ? BG.bubbleOutSelected : surface === BG.bubbleIn ? BG.bubbleInSelected : surface
}

/** The mention surface inside a bubble surface. */
export function mentionSurface(surface: number) {
  return surface === BG.bubbleOut || surface === BG.bubbleOutSelected ? BG.mentionOut : BG.mentionIn
}

export function surfaceColor(tokens: Tokens, surface: number) {
  switch (surface) {
    case BG.rail:
    case BG.status:
      return tokens.surface
    case BG.raised:
    case BG.cursor:
      return tokens.raised
    case BG.chip:
      return tokens.field
    case BG.chipSheet:
      return tokens.fieldSheet
    case BG.liftIn:
      return tokens.liftIn
    case BG.liftOut:
      return tokens.liftOut
    case BG.dialog:
    case BG.sheet:
    case BG.toast:
      return tokens.sheet
    case BG.bubbleIn:
      return tokens.bubbleIn
    case BG.bubbleOut:
      return tokens.bubbleOut
    case BG.selected:
      return tokens.selected
    case BG.tint:
      return tokens.tint
    case BG.mentionIn:
      return mix(tokens.accent, tokens.bubbleIn, 0.8)
    case BG.mentionOut:
      return mix(tokens.accent, tokens.bubbleOut, 0.8)
    case BG.bubbleInSelected:
      return mix(tokens.bubbleIn, tokens.accent, 0.12)
    case BG.bubbleOutSelected:
      return mix(tokens.bubbleOut, tokens.accent, 0.12)
    case BG.match:
      return tokens.warning
    case BG.danger:
      return tokens.danger
    case BG.glass:
      return tokens.glass
    case BG.chipOn:
      return tokens.chipOn
    case BG.track:
      return tokens.track
    case BG.insetIn:
      return tokens.insetIn
    case BG.insetOut:
      return tokens.insetOut
    case BG.hover:
      return tokens.hover
    case BG.accentFill:
      return tokens.accent
    default:
      return tokens.bg
  }
}

/** Surfaces whose text is the background colour: a fill, not a place for tones. */
const FILLS: ReadonlySet<number> = new Set([BG.match, BG.danger, BG.accentFill])

/** The tone's colour before any floor: what the formulas say. */
function baseTone(tokens: Tokens, tone: number, surface: number) {
  if (tone >= TONE.sender) return tokens.senders[(tone - TONE.sender) % tokens.senders.length]!
  if (tone >= TONE.account && tone < TONE.account + ACCOUNTS) return tokens.accounts[tone - TONE.account] ?? accountColor(tone - TONE.account, tokens.accent)
  switch (tone) {
    case TONE.tertiary:
      return tokens.tertiary
    case TONE.hairline:
      return tokens.hairline
    case TONE.edge:
      return tokens.edge
    case TONE.draft:
      return tokens.draft
    case TONE.dim:
      return tokens.secondary
    case TONE.accent:
      return tokens.accent
    case TONE.info:
      return tokens.info
    case TONE.danger:
      return tokens.danger
    case TONE.warning:
      return tokens.warning
    case TONE.success:
      return tokens.success
    case TONE.onAccent:
      return tokens.bg
    case TONE.faint:
      return mix(tokens.accent, surfaceColor(tokens, surface), 0.75)
    default:
      return FILLS.has(surface) ? tokens.bg : surface === BG.bubbleOut || surface === BG.bubbleOutSelected ? tokens.bubbleOutText : tokens.fg
  }
}

/** The contrast a tone must keep on a surface: small text and action labels read at 4.5:1, identity colours at 3:1. */
function floorOf(tone: number) {
  if (tone === TONE.dim || tone === TONE.tertiary || tone === TONE.draft || tone === TONE.accent ||
      tone === TONE.info || tone === TONE.warning || tone === TONE.danger || tone === TONE.success) return 4.5
  if (tone >= TONE.account) return 3
  return 0
}

/** A tone's colour on a surface, its floor kept: the secondary tone reads on every surface it is drawn on. */
export function toneColor(tokens: Tokens, tone: number, surface: number) {
  const color = baseTone(tokens, tone, surface)
  const floor = floorOf(tone)
  if (!floor || FILLS.has(surface)) return color
  return readable(color, surfaceColor(tokens, surface), floor, tokens.fg)
}

const RGB_FLAG = 0x1000000

/** Steps a blend is cut to, so a fade or a frost makes few styles. */
const STEPS = 8

const hexOf = (value: number) => ("#" + (value & 0xffffff).toString(16).padStart(6, "0")) as `#${string}`

export function createStyleSet(styles: Styles, palette: Palette, depth: ColorDepth, options: { highContrast?: boolean } = {}): StyleSet {
  const tokens = deriveTokens(palette, options.highContrast === true)
  const plain = depth === "none"
  const sixteen = depth === "16"
  const truecolor = depth === "truecolor"
  const cache = new Int32Array(SURFACES * TONES * FLAGS).fill(-1)
  const links = new Map<string, number>()
  // Every tone on every surface, its floor kept: worked out once per theme.
  const colors: string[] = new Array(SURFACES * TONES)
  for (let surface = 0; surface < SURFACES; surface++) {
    for (let tone = 0; tone < TONES; tone++) colors[surface * TONES + tone] = toneColor(tokens, tone, surface)
  }
  const colorOfTone = (tone: number, surface: number) => colors[Math.min(SURFACES - 1, surface) * TONES + Math.min(TONES - 1, tone)]!

  function input(surface: number, tone: number, flags = 0): StyleInput {
    // Inline code reads in the info colour, as WhatsApp sets it in a monospace face.
    const fg = (flags & CODE && tone === TONE.fg ? tokens.info : colorOfTone(tone, surface)) as `#${string}`
    // Sixteen colours can't hold the tonal surfaces: only the selection, matches, tints and the accent fill keep one.
    const keeps = surface === BG.selected || surface === BG.match || surface === BG.tint || surface === BG.mentionIn || surface === BG.mentionOut || surface === BG.accentFill || surface === BG.danger
    const bg = sixteen && !keeps ? undefined : (surfaceColor(tokens, surface) as `#${string}`)
    const result: StyleInput = plain ? {} : { fg, ...(bg ? { bg } : {}) }
    if (flags & BOLD) result.bold = true
    if (flags & ITALIC) result.italic = true
    if (flags & STRIKE) result.strikethrough = true
    if (flags & DIM || ((plain || sixteen) && (tone === TONE.dim || tone === TONE.tertiary) && !keeps)) result.dim = true
    if (plain && (surface === BG.selected || surface === BG.match || surface === BG.mentionIn || surface === BG.mentionOut || surface === BG.accentFill)) result.inverse = true
    if (sixteen && surface === BG.accentFill) {
      // Sixteen colours: the primary capsule is the accent in reverse video.
      result.inverse = true
      result.fg = tokens.accent as `#${string}`
      delete result.bg
    }
    return result
  }

  function style(surface: number, tone: number, flags = 0) {
    const slot = (surface * TONES + Math.min(TONES - 1, tone)) * FLAGS + (flags & (FLAGS - 1))
    const known = cache[slot]!
    if (known >= 0) return known
    const id = styles.style(input(surface, tone, flags))
    cache[slot] = id
    return id
  }

  function link(surface: number, tone: number, flags: number, url: string) {
    const key = `${surface}:${tone}:${flags}:${url}`
    const known = links.get(key)
    if (known !== undefined) return known
    const id = styles.style({ ...input(surface, tone, flags), underline: true, link: url })
    links.set(key, id)
    return id
  }

  const caps = new Map<number, number>()
  function cap(bubble: number, pane: number) {
    const key = bubble * SURFACES + pane
    const known = caps.get(key)
    if (known !== undefined) return known
    const id = plain ? styles.style({}) : styles.style({ fg: surfaceColor(tokens, bubble) as `#${string}`, ...(sixteen ? {} : { bg: surfaceColor(tokens, pane) as `#${string}` }) })
    caps.set(key, id)
    return id
  }

  const themes = new Map<number, Theme>()
  function theme(surface: number): Theme {
    const known = themes.get(surface)
    if (known) return known
    const of = (tone: number, flags = 0) => input(surface, tone, flags)
    const made: Theme = {
      primary: of(TONE.accent, BOLD),
      disabled: of(TONE.tertiary),
      hover: input(BG.raised, TONE.fg),
      active: of(TONE.accent, BOLD),
      warning: of(TONE.warning),
      info: of(TONE.info),
      selection: input(BG.selected, TONE.fg),
      focusBorder: of(TONE.accent),
      success: of(TONE.success),
      destructive: of(TONE.danger, BOLD),
      muted: of(TONE.dim),
      highlight: plain ? { inverse: true } : input(BG.selected, TONE.fg),
      selected: { ...input(BG.selected, TONE.fg), bold: true },
      code: input(BG.raised, TONE.fg),
      link: { ...of(TONE.info), underline: true },
      heading: of(TONE.fg, BOLD),
      border: of(TONE.hairline),
      match: plain ? { inverse: true } : { fg: tokens.bg as `#${string}`, bg: tokens.warning as `#${string}` },
    }
    themes.set(surface, made)
    return made
  }

  const pills = new Map<number, number>()
  function pill(tone: number) {
    const known = pills.get(tone)
    if (known !== undefined) return known
    const id = plain ? styles.style({ inverse: true, bold: true }) : styles.style({ fg: tokens.bg as `#${string}`, bg: baseTone(tokens, tone, BG.app) as `#${string}`, bold: true })
    pills.set(tone, id)
    return id
  }

  const avatars = new Map<number, number>()
  function avatar(tone: number, surface: number) {
    const key = tone * SURFACES + surface
    const known = avatars.get(key)
    if (known !== undefined) return known
    const color = colorOfTone(tone, surface)
    const id = plain ? styles.style({ bold: true }) : sixteen ? styles.style({ fg: tokens.bg as `#${string}`, bg: color as `#${string}`, bold: true }) : styles.style({ fg: color as `#${string}`, bg: mix(color, surfaceColor(tokens, surface), 0.72) as `#${string}`, bold: true })
    avatars.set(key, id)
    return id
  }

  // A cell's style read back from the style table, changed and interned again. Shader-packed
  // ids, past the table, are left as they are.
  const colorOf = (value: number) => (value < 0 ? "default" : value < 256 ? value : hexOf(value))
  const read: StyleInput = {}
  function readStyle(id: number) {
    const attributes = styles.attributes[id] ?? 0
    read.fg = colorOf(styles.foregrounds[id] ?? -1)
    read.bg = colorOf(styles.backgrounds[id] ?? -1)
    read.bold = !!(attributes & 1)
    read.dim = !!(attributes & 2)
    read.italic = !!(attributes & 4)
    read.underline = !!(attributes & 8)
    read.inverse = !!(attributes & 16)
    read.strikethrough = !!(attributes & 32)
    if (styles.links[id]) read.link = styles.links[id]
    else delete read.link
    return read
  }
  const known = (id: number) => id >= 0 && id < styles.foregrounds.length
  function restyle(id: number, change: (input: StyleInput) => void) {
    if (!known(id)) return id
    const input = { ...readStyle(id) }
    change(input)
    return styles.style(input)
  }
  const hexBg = (input: StyleInput) => (typeof input.bg === "string" && input.bg.startsWith("#") ? input.bg : tokens.bg)
  const hexFg = (input: StyleInput) => (typeof input.fg === "string" && input.fg.startsWith("#") ? input.fg : tokens.fg)
  /** A cache of restyles by id and step, cleared whole when it grows past its cap. */
  function memo(cap: number, make: (id: number, step: number) => number) {
    const table = new Map<number, number>()
    return (id: number, step: number) => {
      if (!known(id)) return id
      const key = id * (STEPS + 1) + step
      let value = table.get(key)
      if (value === undefined) {
        if (table.size >= cap) table.clear()
        value = make(id, step)
        table.set(key, value)
      }
      return value
    }
  }

  // The veil behind a sheet: darker, its text halfway into the darker background.
  const veil = memo(8192, (id, step) => restyle(id, (input) => {
    if (plain || sixteen) {
      input.dim = true
      return
    }
    const amount = step / STEPS
    const bg = hexBg(input)
    const darker = mix(bg, "#000000", 0.35 * amount)
    input.bg = darker as `#${string}`
    input.fg = mix(hexFg(input), darker, 0.5 * amount) as `#${string}`
  }))
  function scrim(id: number, amount = 1) {
    const step = Math.round(Math.max(0, Math.min(1, amount)) * STEPS)
    return step ? veil(id, step) : id
  }
  // A shadow: the background toward black, never lighter than what is around it. On a near-black
  // screen it all but disappears, as a shadow on black does.
  const shade = memo(4096, (id) => restyle(id, (input) => {
    if (plain) return
    if (sixteen) {
      input.dim = true
      return
    }
    input.bg = mix(hexBg(input), "#000000", 0.45) as `#${string}`
  }))
  const shadow = (id: number) => shade(id, 0)

  // Frost: the sheet takes on the colour of what is under it as a whole (glass blurs, it doesn't
  // copy edges), with a soft glow under its top edge. `glow` is 0 to STEPS.
  const sheetColor = RGB_FLAG | parseInt(tokens.sheet.slice(1), 16)
  const frosts = new Map<number, number>()
  function frost(content: number, color: number, glow = 0) {
    if (!truecolor || !known(content) || color < 0 || (styles.backgrounds[content] ?? -1) !== sheetColor) return content
    const key = (content * 0x1000000 + (color & 0xffffff)) * (STEPS + 1) + glow
    let value = frosts.get(key)
    if (value === undefined) {
      if (frosts.size >= 4096) frosts.clear()
      const tinted = mix(tokens.sheet, hexOf(color), 0.22)
      const bg = glow ? mix(tinted, tokens.glassTint, 0.05 * (glow / STEPS)) : tinted
      value = restyle(content, (input) => {
        input.bg = bg as `#${string}`
      })
      frosts.set(key, value)
    }
    return value
  }
  /** A style's background as 0xrrggbb, or -1 when it is not a true colour. */
  function rgbOf(id: number) {
    const value = known(id) ? styles.backgrounds[id] ?? -1 : -1
    return value >= RGB_FLAG ? value & 0xffffff : -1
  }

  // Press and hover: a tint over whatever the cell had, or reverse video and underline without colour.
  const press = memo(4096, (id, step) => restyle(id, (input) => {
    if (plain || sixteen) {
      input.inverse = !input.inverse
      return
    }
    input.bg = mix(hexBg(input), tokens.accent, 0.35 * (step / STEPS)) as `#${string}`
  }))
  function pressed(id: number, amount = 1) {
    const step = Math.round(Math.max(0, Math.min(1, amount)) * STEPS)
    return step ? press(id, step) : id
  }
  const hovering = memo(4096, (id) => restyle(id, (input) => {
    if (plain || sixteen) {
      input.underline = true
      return
    }
    input.bg = mix(hexBg(input), tokens.fg, 0.08) as `#${string}`
  }))
  const hover = (id: number) => hovering(id, 0)

  return {
    tokens,
    depth,
    gutters: plain ? "line" : sixteen ? "bar" : "caps",
    style,
    link,
    cap,
    bgOf: (surface) => surfaceColor(tokens, surface),
    theme,
    pill,
    avatar,
    scrim,
    shadow,
    frost,
    rgbOf,
    pressed,
    hover,
    accountTone: (index) => TONE.account + (((Math.floor(index) % ACCOUNTS) + ACCOUNTS) % ACCOUNTS),
    reverse: styles.style({ inverse: true }),
  }
}
