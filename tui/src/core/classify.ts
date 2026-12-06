import { features } from "./features.ts"

// Fixed reads and writes, plus every feature command by its effect.
// `app-lock` never reaches WhatsApp: it reads the lock's state, checks a PIN or locks.
const READS = new Set(["status", "chats", "messages", "settings", "contacts-search", "paste", "launch", "voice-draft", "discard-stage", "prepare-inputs", "app-lock"])
const WRITES = new Set(["send", "files", "edit", "react", "forward", "send-new", "voice"])
for (const feature of features) {
  if (feature.effect !== "local-read" && feature.effect !== "remote-read") {
    WRITES.add(feature.command)
  }
}
for (const feature of features) {
  if (!WRITES.has(feature.command)) {
    READS.add(feature.command)
  }
}
// Read-only variants of commands that are otherwise writes.
const READ_GROUP_ACTIONS = new Set(["invite-get", "requests"])

/**
 * How long a read may take, in milliseconds, where the usual 30 s is too short: the first
 * `prepare-inputs` compiles the image worker, which the helper allows 150 s.
 */
export function readTimeout(command: string) {
  return command === "prepare-inputs" ? 160000 : 30000
}

/** The helper allows each upload 120 s, and an album holds at most 10. */
const UPLOAD = 120000
const MARGIN = 60000

/**
 * How long a write may take before the terminal stops waiting, in milliseconds: at least as long
 * as the helper itself allows the operation, so a slow upload is never cut short while it can
 * still succeed. Attachments go one by one, up to ten at 120 s each; a voice note or sticker is
 * one 120 s upload; every other write is one 120 s helper call.
 */
export function writeTimeout(command: string) {
  if (command === "files") return 10 * UPLOAD + MARGIN
  if (command === "voice" || command === "sticker") return UPLOAD + MARGIN
  return UPLOAD + 10000
}

/** Whether the helper knows `command` at all: everything else is refused before a process starts. */
export function allowed(command: string) {
  return READS.has(command) || WRITES.has(command)
}

/**
 * Whether a call writes. Two deliberate fixes over the first terminal client: a `settings` call
 * without a `settings` key only reads, and `group-action` invite-get and requests only read.
 */
export function isWrite(command: string, payload: Record<string, unknown> = {}) {
  if (command === "settings") {
    return payload.settings !== undefined
  }
  if (command === "group-action") {
    return !READ_GROUP_ACTIONS.has(String(payload.action ?? ""))
  }
  return WRITES.has(command)
}
