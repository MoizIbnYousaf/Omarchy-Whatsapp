import type { Client } from "../core/model.ts"

// What an AI agent may do through tui/agent, and only in the synthetic demo:
// look, move, search and open chats. It never writes, confirms a review,
// reacts, forwards, runs an action, types a message or changes a setting.

export interface AgentStepAction {
  ref: string
  component: string
  label: string
  action: string
  args: readonly string[]
}

/** Keys an agent may press: movement, opening and closing, never a write's confirmation. */
const MOVES = new Set(["up", "down", "left", "right", "j", "k", "pageup", "pagedown", "home", "end", "escape", "tab", "shift+tab", "/", "g", "shift+g", "f1", "f4", "ctrl+k", "ctrl+f", "ctrl+shift+f", "ctrl+p", "ctrl+b"])

/** Dialogs an agent may read and move through; Enter in them only opens chats or reads. */
const READING = new Set(["finder", "globalSearch"])

/**
 * Dialogs that review or perform a write, run commands or change settings: an agent may only close them.
 * Keys (F1) is the command palette on another scope, so it is guarded like Commands: Tab would reach
 * every command. Settings change on Left and Right, and the menus run their rows.
 */
const GUARDED = new Set([
  "review", "confirm", "react", "forward", "forwardNote", "forwardConfirm", "features", "shortcutEdit", "record", "quit",
  "attach", "mentions", "native", "actions", "media", "commands", "help", "notice", "settings", "context", "chatMenu",
  "accounts", "emoji",
])

export function allowAgent(action: AgentStepAction, client: Client) {
  if (!client.demo) return false
  const modal = client.state.modal
  const ref = action.ref
  const name = action.action
  const key = (action.args[0] ?? "").toLowerCase()
  if (name === "focus") return ref !== "composer"
  // The composer is secret and never takes an agent's keys or text.
  if (ref === "composer" || client.state.focus === "compose" && !modal && ref === "") return false
  // While a guarded dialog is open, the only step is closing it.
  if (modal && (GUARDED.has(modal) || GUARDED.has(ref))) return name === "press" && key === "escape"
  if (GUARDED.has(ref)) return name === "press" && key === "escape"
  if (name === "type") {
    // Typing goes only to search fields: the rail's search and the reading dialogs.
    const text = action.args.join("")
    if (/[\x00-\x1f\x7f]/.test(text)) return false
    return (ref === "rail" && client.state.focus === "search") || ref === "find" || READING.has(ref) || (modal !== null && READING.has(modal))
  }
  if (name === "press") {
    if (key === "enter") return ref === "rail" || ref === "timeline" ? ref === "rail" : READING.has(ref) || (modal !== null && READING.has(modal))
    return MOVES.has(key)
  }
  // tui 0.4 checks the destination of a focus transfer too. The timeline
  // receives focus from rail.open but exposes no component actions itself.
  return name === "open" && (ref === "rail" || ref === "timeline")
}
