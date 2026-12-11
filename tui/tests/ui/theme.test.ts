// Colour tokens from the native app's formulas, on every kind of theme: the
// hand-written fixtures, the fallback and, read-only, every theme Omarchy
// ships. Text tones keep their contrast floors on every surface they are
// drawn on, person colours read on bubbles and the rail, and the chrome icons
// stay one cell wide and out of emoji.
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { createStyles, widthOf } from "tui"
import { applyOscReply, choosePalette, contrast, createPaletteSource, deriveTokens, emptyTerminalColors, fallback, lightness, luminance, mix, oscQueries, parseOscColor, parseOscReply, parseTheme, personIndex, REPLY_WINDOW, themeMode, type Palette } from "../../src/core/theme.ts"
import { glyphsFor } from "../../src/ui/glyphs.ts"
import { BG, createStyleSet, surfaceColor, TONE, toneColor } from "../../src/ui/tokens.ts"
import { describe, expect, test } from "../expect.ts"
import { harness } from "../harness.ts"

const FIXTURES = join(import.meta.dirname, "../fixtures/themes")
const SYSTEM = "/usr/share/omarchy/themes"

function themes(): [string, Palette][] {
  const out: [string, Palette][] = [["fallback", fallback]]
  for (const file of readdirSync(FIXTURES).filter((name) => name.endsWith(".toml")).sort()) out.push([file.replace(/\.toml$/, ""), parseTheme(readFileSync(join(FIXTURES, file), "utf8"))])
  if (existsSync(SYSTEM)) {
    for (const name of readdirSync(SYSTEM).sort()) {
      const file = join(SYSTEM, name, "colors.toml")
      if (existsSync(file)) out.push([`omarchy/${name}`, parseTheme(readFileSync(file, "utf8"))])
    }
  }
  return out
}

/** The surfaces text is drawn on: every one but the fills, whose text is the background. */
const TEXT_SURFACES = [
  BG.app, BG.rail, BG.raised, BG.bubbleIn, BG.bubbleOut, BG.selected, BG.dialog, BG.cursor, BG.tint, BG.bubbleInSelected, BG.bubbleOutSelected,
  BG.glass, BG.sheet, BG.chip, BG.chipOn, BG.track, BG.insetIn, BG.insetOut, BG.toast, BG.hover,
]

describe("theme tokens", () => {
  for (const [name, palette] of themes()) {
    test(`${name}: small text and action labels read at 4.5:1 on every surface`, () => {
      const tokens = deriveTokens(palette)
      for (const surface of TEXT_SURFACES) {
        const on = surfaceColor(tokens, surface)
        for (const tone of [TONE.dim, TONE.tertiary, TONE.draft, TONE.accent, TONE.info, TONE.warning, TONE.danger, TONE.success]) {
          expect(contrast(toneColor(tokens, tone, surface), on)).toBeGreaterThanOrEqual(4.5)
        }
      }
    })

    test(`${name}: person colours read at 3:1 on bubbles, the rail, raised and selected rows`, () => {
      const tokens = deriveTokens(palette)
      expect(tokens.persons).toHaveLength(8)
      for (const color of tokens.persons) {
        for (const on of [tokens.bubbleIn, tokens.surface, tokens.raised, tokens.selected]) expect(contrast(color, on)).toBeGreaterThanOrEqual(3)
      }
    })

    test(`${name}: bubbles stand off the background, and yours from theirs`, () => {
      const tokens = deriveTokens(palette)
      expect(contrast(tokens.bubbleIn, tokens.bg)).toBeGreaterThanOrEqual(1.35)
      expect(contrast(tokens.bubbleOut, tokens.bg)).toBeGreaterThanOrEqual(1.35)
      expect(Math.abs(lightness(tokens.bubbleOut) - lightness(tokens.bubbleIn))).toBeGreaterThanOrEqual(0.03)
      expect(contrast(tokens.bubbleOutText, tokens.bubbleOut)).toBeGreaterThanOrEqual(4.5)
    })
  }

  test("the QML formulas: tints of the text into the background, glass toward it", () => {
    const tokens = deriveTokens(fallback)
    expect(tokens.surface).toBe(mix(fallback.bg, fallback.fg, 0.03))
    expect(tokens.raised).toBe(mix(fallback.bg, fallback.fg, 0.06))
    expect(tokens.selected).toBe(mix(fallback.bg, fallback.fg, 0.18))
    expect(tokens.glass).toBe(mix(fallback.bg, fallback.fg, 0.06))
    expect(tokens.sheet).toBe(mix(fallback.bg, fallback.fg, 0.1))
    expect(tokens.insetIn).toBe(mix(tokens.bubbleIn, fallback.bg, 0.35))
    expect(tokens.tint).toBe(mix(fallback.accent, fallback.bg, 0.7))
    expect(tokens.hairline).toBe(mix(fallback.fg, fallback.bg, 0.85))
  })

  test("the secondary tone is the text three tenths into the background, not the theme's dark foreground", () => {
    const palette = parseTheme(`background = "#101010"\nforeground = "#e0e0e0"\ndark_foreground = "#303030"\naccent = "#7aa2f7"`)
    expect(palette.dim).toBe(mix("#e0e0e0", "#101010", 0.32))
    expect(deriveTokens(palette).secondary).toBe(mix("#e0e0e0", "#101010", 0.32))
  })

  test("a light theme's glass mixes toward white, and its edge is brighter than the sheet", () => {
    const tokens = deriveTokens(parseTheme(readFileSync(join(FIXTURES, "light.toml"), "utf8")))
    expect(tokens.light).toBe(true)
    expect(tokens.glass).toBe(mix(tokens.bg, "#ffffff", 0.06))
    expect(luminance(tokens.edge)).toBeGreaterThan(luminance(tokens.sheet))
  })

  test("a person's colour is Tint.js's: the same hash picks the same eighth of the wheel", () => {
    expect(personIndex("")).toBe(0)
    let code = 0
    for (const char of "Alex Kim") code = (code * 31 + char.charCodeAt(0)) >>> 0
    expect(personIndex("Alex Kim")).toBe(code % 8)
  })
})

describe("styles on the terminal", () => {
  test("the veil: the background toward black, the text halfway into it, in eight steps", () => {
    const styles = createStyles()
    const s = createStyleSet(styles, fallback, "truecolor")
    const id = s.style(BG.rail, TONE.fg)
    const veiled = s.scrim(id)
    const bg = mix(s.tokens.surface, "#000000", 0.35)
    expect(styles.backgrounds[veiled]).toBe(0x1000000 | parseInt(bg.slice(1), 16))
    expect(styles.foregrounds[veiled]).toBe(0x1000000 | parseInt(mix(s.tokens.fg, bg, 0.5).slice(1), 16))
    expect(s.scrim(id, 0)).toBe(id)
    // Halfway in is one of the eight steps: the same style for nearby amounts.
    expect(s.scrim(id, 0.5)).toBe(s.scrim(id, 0.52))
  })

  test("sixteen colours and none: the veil is SGR dim, and the primary capsule is reverse video", () => {
    for (const depth of ["16", "none"] as const) {
      const styles = createStyles()
      const s = createStyleSet(styles, fallback, depth)
      const veiled = s.scrim(s.style(BG.app, TONE.fg))
      expect((styles.attributes[veiled] ?? 0) & 2).toBe(2)
      expect((styles.attributes[s.style(BG.accentFill, TONE.onAccent)] ?? 0) & 16).toBe(16)
    }
  })

  test("frost lets a little of what is under a sheet through, in true colour only", () => {
    const styles = createStyles()
    const s = createStyleSet(styles, fallback, "truecolor")
    const content = s.style(BG.sheet, TONE.fg)
    const under = s.style(BG.accentFill, TONE.onAccent)
    const frosted = s.frost(content, under)
    expect(frosted).not.toBe(content)
    expect(styles.backgrounds[frosted]).not.toBe(styles.backgrounds[content])
    // A chip on the sheet keeps its own fill.
    expect(s.frost(s.style(BG.chip, TONE.fg), under)).toBe(s.style(BG.chip, TONE.fg))
    const flat = createStyleSet(createStyles(), fallback, "256")
    expect(flat.frost(flat.style(BG.sheet, TONE.fg), flat.style(BG.accentFill, TONE.fg))).toBe(flat.style(BG.sheet, TONE.fg))
  })

  test("account tones wrap around the six account colours", () => {
    const s = createStyleSet(createStyles(), fallback, "truecolor")
    expect(s.accountTone(0)).toBe(TONE.account)
    expect(s.accountTone(7)).toBe(TONE.account + 1)
    expect(s.accountTone(-1)).toBe(TONE.account + 5)
  })
})

describe("icons", () => {
  const CHROME = [
    "search", "back", "close", "menu", "kebab", "media", "emoji", "mic", "newChat", "settings", "hide", "send", "attach", "prev", "next",
    "zoomIn", "zoomOut", "save", "download", "imageTile", "radioOn", "radioOff", "pinned", "muted", "star", "checked", "unchecked", "forwarded",
    "play", "stop", "record", "more", "arrow", "capLeft", "capRight", "capTopLeft", "capTopRight", "capBottomLeft", "capBottomRight",
  ] as const

  test("every Unicode chrome icon is one cell and never an emoji", () => {
    const g = glyphsFor("unicode") as unknown as Record<string, string | string[] | Record<string, string>>
    for (const name of CHROME) {
      const glyph = g[name] as string
      expect(widthOf(glyph)).toBe(1)
      expect(/\p{Extended_Pictographic}/u.test(glyph)).toBe(false)
    }
    for (const glyph of Object.values(g.kinds as Record<string, string>)) {
      expect(widthOf(glyph)).toBe(1)
      expect(/\p{Extended_Pictographic}/u.test(glyph)).toBe(false)
    }
    for (const glyph of [g.grabber as string, g.switchOn as string, g.switchOff as string]) expect(/\p{Extended_Pictographic}/u.test(glyph)).toBe(false)
  })

  test("the ASCII set is printable ASCII", () => {
    const g = glyphsFor("ascii") as unknown as Record<string, unknown>
    for (const value of Object.values(g)) {
      const items = typeof value === "string" ? [value] : Array.isArray(value) ? value : Object.values(value as Record<string, string>)
      for (const item of items as string[]) expect(item).toMatch(/^[\x20-\x7e]*$/)
    }
  })
})

describe("the terminal's own palette (OSC 10, 11 and 4)", () => {
  test("colours parse from rgb:rrrr/gggg/bbbb, short channels and #rrggbb", () => {
    expect(parseOscColor("rgb:ffff/0000/8080")).toBe("#ff0080")
    expect(parseOscColor("rgb:f/0/8")).toBe("#ff0088")
    expect(parseOscColor("rgb:1e1e/2e2e/3e3e")).toBe("#1e2e3e")
    expect(parseOscColor("#A0B0C0")).toBe("#a0b0c0")
    expect(parseOscColor("rgba:ffff/ffff/ffff/ffff")).toBe("#ffffff")
  })

  test("anything else is refused: wrong lengths, other digits, other forms, long payloads", () => {
    for (const bad of ["", "rgb:", "rgb:fffff/0/0", "rgb:ff/gg/00", "rgb:ff/00", "#fff", "#fffffff", "red", "rgb:ff/00/00/00/00", "rgb:" + "f".repeat(40), "cmy:1/2/3", "rgb:ff/00/00\x1b[2J"]) {
      expect(parseOscColor(bad)).toBe(null)
    }
    expect(parseOscReply("11;rgb:0000/0000/0000")).toEqual({ slot: "bg", color: "#000000" })
    expect(parseOscReply("10;#ffffff")).toEqual({ slot: "fg", color: "#ffffff" })
    expect(parseOscReply("4;12;rgb:7a7a/a2a2/f7f7")).toEqual({ slot: 12, color: "#7aa2f7" })
    for (const bad of ["12;rgb:0/0/0", "4;16;#000000", "4;123;#000000", "11;", "11;?", "52;c;aGVsbG8=", "11;rgb:0/0/0" + "0".repeat(60), "4;-1;#000000"]) {
      expect(parseOscReply(bad)).toBe(null)
    }
  })

  test("the queries ask for the text, the background and twelve hues", () => {
    const queries = oscQueries()
    expect(queries.startsWith("\x1b]10;?\x07\x1b]11;?\x07")).toBe(true)
    expect(queries.match(/\x1b\]4;\d+;\?\x07/g)).toHaveLength(12)
  })

  test("OMAWHATSAPP_THEME is auto, omarchy or terminal", () => {
    expect(themeMode({})).toBe("auto")
    expect(themeMode({ OMAWHATSAPP_THEME: "Terminal" })).toBe("terminal")
    expect(themeMode({ OMAWHATSAPP_THEME: "omarchy" })).toBe("omarchy")
    expect(themeMode({ OMAWHATSAPP_THEME: "solarized" })).toBe("auto")
  })

  test("auto: the terminal's colours when its background is visibly not the theme's, or there is no theme", () => {
    const omarchy = parseTheme(`background = "#1a1b26"\nforeground = "#c0caf5"\naccent = "#7aa2f7"`)
    const near = emptyTerminalColors()
    applyOscReply(near, "11;#1b1c27")
    applyOscReply(near, "10;#c0caf5")
    expect(choosePalette("auto", omarchy, near)).toBe(omarchy)
    const light = emptyTerminalColors()
    applyOscReply(light, "11;#fafafa")
    applyOscReply(light, "10;#202020")
    applyOscReply(light, "4;4;#0050c0")
    const chosen = choosePalette("auto", omarchy, light)
    expect(chosen.bg).toBe("#fafafa")
    expect(chosen.fg).toBe("#202020")
    // Omarchy's accent is too faint on white: the terminal's blue instead.
    expect(contrast(omarchy.accent, "#fafafa")).toBeLessThan(3)
    expect(chosen.accent).toBe("#0050c0")
    expect(choosePalette("auto", null, near).bg).toBe("#1b1c27")
    expect(choosePalette("omarchy", omarchy, light)).toBe(omarchy)
    expect(choosePalette("terminal", omarchy, near).bg).toBe("#1b1c27")
    // Nothing heard yet: Omarchy's, or the fallback.
    expect(choosePalette("terminal", omarchy, emptyTerminalColors())).toBe(omarchy)
    expect(choosePalette("auto", null, null)).toBe(fallback)
  })

  test("the first frame is Omarchy's; a reply in time switches it once, a late one never", () => {
    const omarchy = parseTheme(`background = "#1a1b26"\nforeground = "#c0caf5"\naccent = "#7aa2f7"`)
    const source = createPaletteSource("auto", () => omarchy, () => "1")
    expect(source.palette()).toBe(omarchy)
    const stamp = source.stamp()
    // Replies with no question asked, or after the half second, are ignored.
    expect(source.reply("11;#fafafa", 0)).toBe(false)
    source.asked(1000)
    expect(source.reply("10;#202020", 1000 + REPLY_WINDOW + 1)).toBe(false)
    source.asked(2000)
    expect(source.reply("10;#202020", 2100)).toBe(false)
    expect(source.reply("11;#fafafa", 2200)).toBe(true)
    expect(source.palette().bg).toBe("#fafafa")
    expect(source.stamp()).not.toBe(stamp)
    // The same answer again changes nothing.
    expect(source.reply("11;#fafafa", 2300)).toBe(false)
    const quiet = createPaletteSource("omarchy", () => omarchy, () => "1")
    expect(quiet.asks).toBe(false)
  })

  test("a reply that reaches the app is consumed, never typed", async () => {
    const h = await harness()
    const draft = h.client.state.draft.text
    h.app.input("\x1b]11;rgb:ffff/ffff/ffff\x07")
    await h.flush()
    expect(h.client.state.draft.text).toBe(draft)
    expect(h.client.state.modal).toBe(null)
  })
})
