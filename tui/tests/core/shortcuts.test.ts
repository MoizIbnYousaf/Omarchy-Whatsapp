import type { Key } from "tui"
import { expect, test } from "../expect.ts"
import { actions, bindings, editorKey, effectiveAliases, matches, sequence, terminalBindings, terminalNote } from "../../src/core/shortcuts.ts"

const key = (name: string, mods: Partial<Key> = {}): Key => ({ name, text: name.length === 1 ? name : "", base: name, event: "press", ctrl: false, alt: false, shift: false, alone: true, ...mods }) as Key
const char = (text: string, mods: Partial<Key> = {}) => key("char", { text, base: text.toLowerCase(), ...mods })

test("every shared catalog action has a terminal route or explicit native handoff", () => {
  const routed = "find sidebar newChat switchChat chat1 chat2 chat3 chat4 chat5 chat6 chat7 chat8 chat9 documents photos record quit search next previous panePrevious paneNext paneUp paneDown reply compose openChat openMedia back pageUp pageDown send paste bold italic strike mono dropdownRefresh expand dropdownCompose panelNext panelPrevious viewerClose viewerPrevious viewerNext zoomIn zoomOut zoomReset play forwardSend".split(" ")
  expect(actions.map((a) => a.id).sort()).toEqual(routed.sort())
  for (const a of actions) {
    expect(bindings(a.id, {})).toEqual(a.keys)
    expect(terminalNote(a)).toBeTruthy()
  }
})

test("saved overrides, disabled bindings and Enter preference are authoritative", () => {
  expect(bindings("send", {}, false)).toEqual(["Ctrl+Enter"])
  expect(bindings("send", { send: [] }, true)).toEqual([])
  expect(matches("chat1", char("2", { alt: true }), { chat1: ["Alt+2"] }, true)).toBe(true)
  expect(matches("chat1", char("1", { alt: true }), { chat1: ["Alt+2"] }, true)).toBe(false)
  expect(editorKey(key("enter"), { send: [] }, true)).toBe("newline")
  expect(editorKey(key("f3"), { send: ["F3"] }, true)).toBe("submit")
  expect(sequence(char("x", { ctrl: true, shift: true }))).toBe("Ctrl+Shift+X")
})

test("key sequences follow the desktop's spelling, Shift dropped on symbols", () => {
  expect(sequence(char("k", { ctrl: true }))).toBe("Ctrl+K")
  expect(sequence(char("?", { shift: true }))).toBe("?")
  expect(sequence(key("pageup"))).toBe("PageUp")
  expect(sequence(key("newline"))).toBe("Ctrl+J")
  expect(sequence(key("newline", { ctrl: true }))).toBe("Ctrl+Enter")
  expect(sequence(key("f6"))).toBe("F6")
  expect(sequence(key("paste"))).toBe("")
})

test("Enter with other input waits for the read to end; Ctrl+Enter submits when Enter makes newlines", () => {
  expect(editorKey(key("enter"), {}, true)).toBe("submit")
  // It submits only if it ended the read ("hi⏎" typed fast), else it was a newline.
  expect(editorKey(key("enter", { alone: false }), {}, true)).toBe("pending")
  expect(editorKey(key("enter", { alone: false }), {}, false)).toBe("newline")
  expect(editorKey(key("enter"), {}, false)).toBe("newline")
  expect(editorKey(key("newline", { ctrl: true }), {}, false)).toBe("submit")
  expect(editorKey(key("newline", { shift: true }), {}, true)).toBe("newline")
  expect(editorKey(char("a"), {}, true)).toBe(null)
})

test("Super bindings show as desktop only and never route", () => {
  expect(terminalBindings("find", { find: ["Meta+F", "Ctrl+F"] })).toEqual(["Ctrl+F"])
})

test("a binding that takes an alias's key drops the alias, named in Keys", () => {
  const base = effectiveAliases({}, true)
  expect(base.active.some((alias) => alias.keys === "e")).toBe(true)
  const taken = effectiveAliases({ compose: ["E"] }, true)
  expect(taken.active.some((alias) => alias.keys === "e")).toBe(false)
  expect(taken.dropped.find((item) => item.alias.keys === "e")?.by).toBe("Write a message")
})
