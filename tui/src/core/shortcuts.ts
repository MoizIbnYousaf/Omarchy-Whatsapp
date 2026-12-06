import type { Key } from "tui"
import type { CatalogAction } from "../../shared/ShortcutCatalog.js"
import { actions as sharedActions, bindings as sharedBindings, conflict } from "../../shared/ShortcutModel.js"
import { sequence } from "./keyseq.ts"

export type Action = CatalogAction

// Executed from the same ShortcutModel and catalog the desktop uses: no forked keymap.
export const actions: Action[] = sharedActions

export function bindings(id: string, overrides: Record<string, string[]>, enterSends = true): string[] {
  return sharedBindings(id, overrides, enterSends)
}

/** Whether a binding needs a key this terminal can't report. */
export function desktopOnlyBinding(binding: string) {
  return /(^|\+)(Meta|Super)\+/.test(binding)
}

/** The bindings the terminal routes: Super and Meta ones are shown as desktop only. */
export function terminalBindings(id: string, overrides: Record<string, string[]>, enterSends = true) {
  return bindings(id, overrides, enterSends).filter((binding) => !desktopOnlyBinding(binding))
}

export function matches(id: string, key: Key, overrides: Record<string, string[]>, enterSends: boolean) {
  const value = sequence(key)
  return value !== "" && terminalBindings(id, overrides, enterSends).includes(value)
}

/** What the composer does with a newline-ish or send key, given the shared settings. */
/**
 * What a key means to the composer. "pending" is an Enter that came with other input in one read:
 * it submits if it ended the read (typed fast: "hi⏎"), and is a newline if more text followed it.
 */
export function editorKey(key: Key, overrides: Record<string, string[]>, enterSends: boolean): "submit" | "newline" | "pending" | null {
  const value = sequence(key)
  const send = terminalBindings("send", overrides, enterSends)
  if (key.name === "enter" && !key.ctrl && !key.alt && !key.shift) {
    if (!send.includes("Enter")) return "newline"
    return key.alone ? "submit" : "pending"
  }
  if (value && send.includes(value) && key.name !== "paste") return key.alone || key.name !== "enter" ? "submit" : "newline"
  if (key.name === "newline" || value === "Ctrl+J" || value === "Shift+Enter" || value === "Alt+Enter" || value === "Ctrl+Enter") return "newline"
  return null
}

export const desktopOnly = new Set(["zoomIn", "zoomOut", "zoomReset", "play"])

export function terminalNote(action: Action) {
  if (desktopOnly.has(action.id)) return "Native app · graphical media/recorder"
  if (["paneUp", "paneDown", "paneNext", "panePrevious"].includes(action.id)) return "Terminal · moves focus between chats, messages and composer"
  if (action.id === "record") return "Terminal microphone recording · explicit start, stop and review"
  if (action.id === "paste") return "Read system clipboard · terminal bracketed paste also works"
  if (action.id === "expand") return "Open native OmaWhatsApp"
  if (action.id.startsWith("viewer")) return "Text attachment details"
  if (action.id === "italic") return "Terminal · Ctrl+I may arrive as Tab; Alt+I is an alias"
  if (action.id === "mono") return "Terminal · Alt+M is an alias on legacy keyboards"
  return "Terminal"
}

/** Keys shortcut capture refuses, because the terminal or the library owns them. */
export const RESERVED = ["Tab", "Shift+Tab", "Ctrl+C", "Ctrl+J", ":", "Escape"]

/** The refusal for a binding with Super: this terminal never reports it. */
export const SUPER_REFUSAL = "This terminal cannot report the Super key."

/**
 * Vim-style aliases, active only in NORMAL mode outside text fields. Each is checked against the
 * effective bindings in its context; one that collides is dropped and named in the Keys dialog.
 */
export interface Alias {
  keys: string
  context: "rail" | "timeline" | "panes" | "normal"
  action: string
  title: string
}

export const ALIASES: Alias[] = [
  { keys: "g g", context: "panes", action: "first", title: "First" },
  { keys: "G", context: "panes", action: "last", title: "Last / resume following" },
  { keys: "{", context: "rail", action: "tabPrevious", title: "Previous tab" },
  { keys: "}", context: "rail", action: "tabNext", title: "Next tab" },
  { keys: "{", context: "timeline", action: "halfPageUp", title: "Half page up" },
  { keys: "}", context: "timeline", action: "halfPageDown", title: "Half page down" },
  { keys: "e", context: "timeline", action: "edit", title: "Edit message" },
  { keys: "+", context: "timeline", action: "react", title: "React" },
  { keys: "f", context: "timeline", action: "forward", title: "Forward" },
  { keys: "y", context: "timeline", action: "copy", title: "Copy text" },
  { keys: "s", context: "timeline", action: "star", title: "Star (review)" },
  { keys: "d d", context: "timeline", action: "deleteForMe", title: "Delete for me (review)" },
  { keys: "o", context: "timeline", action: "openMedia", title: "Attachment details" },
  { keys: "n", context: "timeline", action: "nextHit", title: "Next search hit" },
  { keys: "N", context: "timeline", action: "previousHit", title: "Previous search hit" },
  { keys: "u", context: "timeline", action: "unreadDivider", title: "Jump to unread divider" },
  { keys: "] u", context: "panes", action: "nextUnread", title: "Next unread chat" },
  { keys: "[ u", context: "panes", action: "previousUnread", title: "Previous unread chat" },
  { keys: "] m", context: "panes", action: "nextMention", title: "Next chat with a mention" },
  { keys: "g q", context: "timeline", action: "jumpQuoted", title: "Jump to quoted message" },
  { keys: "g i", context: "panes", action: "drawer", title: "Details drawer" },
  { keys: "?", context: "normal", action: "help", title: "Keys" },
  { keys: ":", context: "normal", action: "palette", title: "Commands" },
]

/** The catalog scopes an alias competes with in its context. */
const CONTEXT_SCOPES: Record<Alias["context"], string[]> = {
  rail: ["navigation", "dropdown", "window"],
  timeline: ["navigation", "window"],
  panes: ["navigation", "dropdown", "window"],
  normal: ["navigation", "dropdown", "window"],
}

/** The key an alias starts with, as the catalog would write it. */
function aliasSequence(alias: Alias) {
  const first = alias.keys.split(" ")[0]!
  return /^[a-z]$/.test(first) ? first.toUpperCase() : first
}

/**
 * Aliases that stay on, and the ones dropped because a binding in their context uses the same key.
 * Bindings always win over aliases.
 */
export function effectiveAliases(overrides: Record<string, string[]>, enterSends: boolean) {
  const active: Alias[] = []
  const dropped: { alias: Alias; by: string }[] = []
  for (const alias of ALIASES) {
    const key = aliasSequence(alias)
    // Lowercase letters as typed: the catalog's "R" means r and R.
    const owner = actions.find((action) => CONTEXT_SCOPES[alias.context].includes(action.scope) && terminalBindings(action.id, overrides, enterSends).some((binding) => binding === key || (/^[A-Z]$/.test(key) && binding === "Shift+" + key)))
    if (owner) dropped.push({ alias, by: owner.title })
    else active.push(alias)
  }
  return { active, dropped }
}

export { conflict, sequence }
