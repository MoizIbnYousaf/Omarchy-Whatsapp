import type { Key } from "tui"

const NAMES: Record<string, string> = {
  enter: "Enter", newline: "Enter", escape: "Escape", tab: "Tab", backspace: "Backspace", delete: "Delete", insert: "Insert",
  up: "Up", down: "Down", left: "Left", right: "Right", home: "Home", end: "End", pageup: "PageUp", pagedown: "PageDown",
}

/**
 * A tui key as the shared catalog writes shortcuts: "Ctrl+Shift+V", "Alt+1", "F3", "Enter". Shift
 * on a symbol is the symbol itself, as on the desktop. "" for keys a shortcut can't be.
 */
export function sequence(key: Key) {
  if (key.name === "paste" || key.name === "mouse" || key.name === "reply" || key.name === "focus" || key.name === "blur") return ""
  if (key.name === "shift" || key.name === "ctrl" || key.name === "alt") return ""
  let name: string
  if (key.name === "char") {
    if (key.text === " ") name = "Space"
    else name = key.text.length === 1 || Array.from(key.text).length === 1 ? key.text.toUpperCase() : ""
  } else if (/^f\d+$/.test(key.name)) {
    name = key.name.toUpperCase()
  } else {
    name = NAMES[key.name] ?? ""
  }
  if (!name) return ""
  // A linefeed (Ctrl+J) arrives as a newline with no modifier: it is never Enter.
  if (key.name === "newline" && !key.ctrl && !key.alt && !key.shift) return "Ctrl+J"
  const parts: string[] = []
  if (key.ctrl) parts.push("Ctrl")
  if (key.alt) parts.push("Alt")
  if (key.shift && !/^[^A-Z0-9]$/.test(name)) parts.push("Shift")
  parts.push(name)
  return parts.join("+")
}

/** Whether a key is a modifier pressed alone, which capture ignores. */
export function isModifier(key: Key) {
  return key.name === "shift" || key.name === "ctrl" || key.name === "alt"
}
