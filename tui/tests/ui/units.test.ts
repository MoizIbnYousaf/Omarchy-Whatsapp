import type { Key } from "tui"
import { expect, test } from "../expect.ts"
import { computeLayout, MIN_COLUMNS, MIN_ROWS, railWidth } from "../../src/ui/layout.ts"
import { createEditor, cursorPosition, edit, layoutRows, LIMIT, redo, undo, insert } from "../../src/ui/editor.ts"
import { allowAgent } from "../../src/ui/agent-policy.ts"
import { Client } from "../../src/core/model.ts"
import { DemoBackend } from "../../src/core/demo.ts"
import { glyphsFor } from "../../src/ui/glyphs.ts"
import { widthOf } from "tui"
import { emojiMode } from "../../src/ui/state.ts"
import { splitEmoji } from "../../src/ui/ctx.ts"

const base = { sidebar: true, narrowPane: "conversation" as const, drawer: 0, chat: true, composerLines: 1, composerMax: 0, strip: false }
const key = (name: string, mods: Partial<Key> = {}): Key => ({ name, text: "", base: name, event: "press", ctrl: false, alt: false, shift: false, alone: true, ...mods }) as Key
const char = (text: string, mods: Partial<Key> = {}) => key("char", { text, base: text, ...mods })

test("layout boundaries: the tiers, one pane, the reading column and the details", () => {
  expect(computeLayout({ ...base, columns: MIN_COLUMNS - 1, rows: 30 }).tooSmall).toBe(true)
  expect(computeLayout({ ...base, columns: 100, rows: MIN_ROWS - 1 }).tooSmall).toBe(true)
  expect(computeLayout({ ...base, columns: MIN_COLUMNS, rows: MIN_ROWS }).tooSmall).toBe(false)
  // Tiers by width: one pane below 80 columns, the rail beside the chat from there.
  const tiers: [number, string, boolean][] = [[49, "tiny", true], [50, "mobile", true], [59, "mobile", true], [60, "narrow", true], [79, "narrow", true], [80, "compact", false], [111, "compact", false], [112, "desktop", false], [159, "desktop", false], [160, "wide", false]]
  for (const [columns, tier, one] of tiers) {
    const layout = computeLayout({ ...base, columns, rows: 30 })
    expect(layout.tier).toBe(tier)
    expect(layout.onePane).toBe(one)
    expect(layout.divider).toBe(null)
  }
  const narrow = computeLayout({ ...base, columns: 79, rows: 24 })
  expect(narrow.rail).toBe(null)
  expect(narrow.conversation?.columns).toBe(79)
  expect(computeLayout({ ...base, columns: 79, rows: 24, narrowPane: "rail" }).rail?.columns).toBe(79)
  // The rail: a third of the screen, from 30 to 42 columns, with no divider column after it.
  const wide = computeLayout({ ...base, columns: 80, rows: 24 })
  expect(wide.rail?.columns).toBe(railWidth(80))
  expect(railWidth(80)).toBe(30)
  expect(railWidth(200)).toBe(42)
  expect(wide.conversation!.x).toBe(wide.rail!.columns)
  // The reading column: at most 120 wide, centred in the conversation.
  const big = computeLayout({ ...base, columns: 240, rows: 70 })
  expect(big.timeline!.columns).toBe(120)
  expect(big.timeline!.x - big.conversation!.x).toBe(Math.floor((big.conversation!.columns - 120) / 2))
  expect(big.header!.columns).toBe(big.conversation!.columns)
  // Rows: the keys hint only from 32 (a row of conversation is worth more below), a taller
  // composer from 24, a one-row strip below.
  expect(computeLayout({ ...base, columns: 100, rows: 24 }).hint).toBe(null)
  expect(computeLayout({ ...base, columns: 100, rows: 31 }).hint).toBe(null)
  expect(computeLayout({ ...base, columns: 100, rows: 32 }).hint).not.toBe(null)
  expect(computeLayout({ ...base, columns: 100, rows: 15, composerLines: 9 }).composer!.rows).toBe(2)
  expect(computeLayout({ ...base, columns: 100, rows: 16, composerLines: 9 }).composer!.rows).toBe(3)
  expect(computeLayout({ ...base, columns: 100, rows: 23, composerLines: 9 }).composer!.rows).toBe(3)
  expect(computeLayout({ ...base, columns: 100, rows: 24, composerLines: 9 }).composer!.rows).toBe(4)
  expect(computeLayout({ ...base, columns: 100, rows: 23, strip: true }).strip!.rows).toBe(1)
  expect(computeLayout({ ...base, columns: 100, rows: 24, strip: true }).strip!.rows).toBe(2)
  expect(computeLayout({ ...base, columns: 100, rows: 15 }).short).toBe(true)
  expect(computeLayout({ ...base, columns: 100, rows: 16 }).short).toBe(false)
  expect(computeLayout({ ...base, columns: 100, rows: 25 }).headerRows).toBeLessThanOrEqual(computeLayout({ ...base, columns: 100, rows: 26 }).headerRows)
  // The accessory row: only while writing on a compact screen that isn't short.
  expect(computeLayout({ ...base, columns: 60, rows: 20, composing: true }).accessory).not.toBe(null)
  expect(computeLayout({ ...base, columns: 60, rows: 15, composing: true }).accessory).toBe(null)
  expect(computeLayout({ ...base, columns: 60, rows: 30, composing: true }).accessory).toBe(null)
  // Details: beside the chat when wide, a side sheet on a desktop, the whole screen on one pane.
  const beside = computeLayout({ ...base, columns: 160, rows: 40, drawer: 1 })
  expect(beside.detailsMode).toBe("beside")
  expect(beside.sheet).toBe(false)
  expect(beside.details!.x + beside.details!.columns).toBe(160)
  expect(beside.conversation!.x + beside.conversation!.columns).toBe(beside.details!.x)
  const side = computeLayout({ ...base, columns: 159, rows: 40, drawer: 1 })
  expect(side.detailsMode).toBe("side")
  expect(side.conversation!.x + side.conversation!.columns).toBe(159)
  const full = computeLayout({ ...base, columns: 50, rows: 30, drawer: 1 })
  expect(full.detailsMode).toBe("full")
  expect(full.details).toEqual({ x: 0, y: 0, columns: 50, rows: 30 })
  expect(computeLayout({ ...base, columns: 50, rows: 30, drawer: 1, narrowPane: "rail" }).details).toBe(null)
  // Every part stacks from the top to the last row, with no status row under it.
  for (const [columns, rows] of [[40, 12], [80, 24], [200, 60], [97, 31], [45, 30]] as const) {
    const layout = computeLayout({ ...base, columns, rows, composerLines: 9, strip: true })
    const parts = [layout.header, layout.timeline, layout.strip, layout.composer, layout.accessory, layout.hint].filter((part) => part !== null)
    let y = 0
    for (const part of parts) {
      if (part === layout.strip) y += layout.edge ? 1 : 0
      expect(part!.y).toBe(y)
      y += part!.rows
    }
    expect(y).toBe(rows)
    expect(layout.band!.y + layout.band!.rows).toBe(rows)
  }
  // The same inputs give back the same layout, without building it again.
  const again = { ...base, columns: 120, rows: 36 }
  expect(computeLayout(again)).toBe(computeLayout({ ...again }))
})

test("the composer grows to its setting's cap", () => {
  const four = computeLayout({ ...base, columns: 100, rows: 40, composerLines: 12 })
  expect(four.composer?.rows).toBe(4)
  const eight = computeLayout({ ...base, columns: 100, rows: 40, composerLines: 12, composerMax: 8 })
  expect(eight.composer?.rows).toBe(8)
})

test("the editor moves by grapheme, words and wrapped rows, with undo", () => {
  const editor = createEditor()
  for (const text of ["h", "i", " ", "👩‍💻", "x"]) edit(editor, char(text), 10, 0)
  expect(editor.value).toBe("hi 👩‍💻x")
  edit(editor, key("left"), 10, 0)
  edit(editor, key("backspace"), 10, 0)
  expect(editor.value).toBe("hi x")
  edit(editor, key("left", { ctrl: true }), 10, 0)
  expect(editor.cursor).toBe(0)
  edit(editor, key("end", { ctrl: true }), 10, 0)
  edit(editor, char("w", { ctrl: true }), 10, 0)
  expect(editor.value).toBe("hi ")
  undo(editor)
  expect(editor.value).toBe("hi x")
  redo(editor)
  expect(editor.value).toBe("hi ")
  const rows = layoutRows("alpha beta gamma", 6)
  expect(rows.map((row) => "alpha beta gamma".slice(row.start, row.end))).toEqual(["alpha", "beta", "gamma"])
  expect(cursorPosition("alpha beta gamma", 8, 6)).toMatchObject({ row: 1, column: 2 })
  const big = createEditor()
  insert(big, "é".repeat(LIMIT + 10), 0)
  expect(Array.from(big.value).length).toBe(LIMIT)
  const selection = createEditor("select me")
  edit(selection, char("a", { ctrl: true, shift: true }), 20, 0)
  expect(edit(selection, char("c", { ctrl: true }), 20, 0).copy).toBe("select me")
})

test("readline keys: Ctrl+A and Ctrl+E ends, Ctrl+U and Ctrl+K delete to them", () => {
  const editor = createEditor("hello brave world")
  editor.cursor = 11
  edit(editor, char("a", { ctrl: true }), 40, 0)
  expect(editor.cursor).toBe(0)
  expect(editor.anchor).toBe(-1)
  edit(editor, char("e", { ctrl: true }), 40, 0)
  expect(editor.cursor).toBe(17)
  editor.cursor = 6
  edit(editor, char("u", { ctrl: true }), 40, 0)
  expect(editor.value).toBe("brave world")
  expect(editor.cursor).toBe(0)
  editor.cursor = 5
  expect(edit(editor, char("k", { ctrl: true }), 40, 0).handled).toBe(true)
  expect(editor.value).toBe("brave")
  // With nothing typed, Ctrl+K is left to the window: find a chat.
  expect(edit(createEditor(""), char("k", { ctrl: true }), 40, 0).handled).toBe(false)
  // Ctrl+X hands back what to cut; the text stays until the copy succeeds.
  const cut = createEditor("cut me")
  edit(cut, char("a", { ctrl: true, shift: true }), 40, 0)
  const result = edit(cut, char("x", { ctrl: true }), 40, 0)
  expect(result.copy).toBe("cut me")
  expect(result.cut).toEqual({ start: 0, end: 6, value: "cut me" })
  expect(cut.value).toBe("cut me")
})

test("agents: only the synthetic demo, never the composer, never a confirmation", () => {
  const live = new Client(new DemoBackend(), false)
  const step = (ref: string, action: string, args: string[] = []) => ({ ref, component: "surface", label: "", action, args })
  expect(allowAgent(step("rail", "press", ["down"]), live)).toBe(false)
  const demo = new Client(new DemoBackend(), true)
  expect(allowAgent(step("rail", "press", ["down"]), demo)).toBe(true)
  expect(allowAgent(step("rail", "open", ["work:x"]), demo)).toBe(true)
  expect(allowAgent(step("composer", "type", ["hi"]), demo)).toBe(false)
  expect(allowAgent(step("composer", "press", ["enter"]), demo)).toBe(false)
  expect(allowAgent(step("timeline", "press", ["enter"]), demo)).toBe(false)
  for (const ref of ["review", "react", "forward", "forwardConfirm", "features", "shortcutEdit", "commands", "help", "settings", "context", "chatMenu", "accounts", "emoji"]) {
    expect(allowAgent(step(ref, "press", ["enter"]), demo)).toBe(false)
    expect(allowAgent(step(ref, "press", ["escape"]), demo)).toBe(true)
  }
  demo.set({ modal: "confirm" })
  expect(allowAgent(step("", "press", ["enter"]), demo)).toBe(false)
  expect(allowAgent(step("rail", "press", ["down"]), demo)).toBe(false)
  // Keys and Settings: closing only, so Tab never reaches a command and arrows never flip a setting.
  for (const modal of ["help", "commands", "settings", "context", "chatMenu", "accounts", "emoji"] as const) {
    demo.set({ modal })
    for (const press of ["tab", "right", "left", "down", "enter"]) expect(allowAgent(step("", "press", [press]), demo)).toBe(false)
    expect(allowAgent(step("", "type", ["Quit"]), demo)).toBe(false)
    expect(allowAgent(step("", "press", ["escape"]), demo)).toBe(true)
  }
  demo.set({ modal: "finder" })
  expect(allowAgent(step("finder", "type", ["sam"]), demo)).toBe(true)
  expect(allowAgent(step("finder", "type", ["\u001b[2J"]), demo)).toBe(false)
})

test("every glyph set keeps its symbols narrow enough for their slots", () => {
  for (const set of ["unicode", "nerd", "ascii"] as const) {
    const g = glyphsFor(set)
    expect(widthOf(g.capLeft)).toBe(1)
    expect(widthOf(g.gutter)).toBe(1)
    expect(g.waveform).toHaveLength(8)
    for (const tick of Object.values(g.ticks)) expect(widthOf(tick)).toBeLessThanOrEqual(3)
  }
  const ascii = glyphsFor("ascii")
  for (const value of Object.values(ascii).flatMap((item) => (typeof item === "string" ? [item] : Array.isArray(item) ? item : Object.values(item)))) expect(/^[\x20-\x7e]*$/.test(value)).toBe(true)
})

test("terminals that draw joined emoji apart get them split, so the screen matches the layout", () => {
  expect(emojiMode({ TERM_PROGRAM: "rex", TERM: "xterm-rex" })).toBe("split")
  expect(emojiMode({ TERM: "xterm-rex" })).toBe("split")
  expect(emojiMode({ TERM: "alacritty" })).toBe("split")
  expect(emojiMode({ TERM: "xterm-kitty" })).toBe("joined")
  expect(emojiMode({ TERM_PROGRAM: "rex", OMAWHATSAPP_EMOJI: "joined" })).toBe("joined")
  const split = splitEmoji("layout? 👩‍💻 ok")
  expect(split.includes("‍")).toBe(false)
  expect(widthOf(split)).toBe(widthOf("layout? 👩 ok"))
})
