// The terminal's quick look at WhatsApp's local stores, so a message that lands shows within a
// fraction of a second rather than at the next 5 s poll. Only each store's database and its WAL
// are looked at, by size and modification time: nothing in them is read here. `statSync` rather
// than `fs.watch` keeps the optional scriptc native build working.
import { readFileSync, statSync } from "node:fs"
import { defaultStoreDirectory, storeDirectories } from "../../shared/AccountModel.js"

/** The files whose change means chat data changed: the desktop's store watch looks at the same two. */
const FILES = ["wacli.db", "wacli.db-wal"] as const

/** How often the stores are looked at. */
export const STORE_LOOK_MS = 250

type Stat = (path: string) => { size: number; mtimeMs: number }

// scriptc calls library functions directly, never passed as values: this wrapper is the default.
function fileStat(path: string) {
  const info = statSync(path)
  return { size: info.size, mtimeMs: info.mtimeMs }
}

/**
 * The stores' change marker: each file's size and modification time, "-" while missing. Equal
 * markers mean nothing was written; any difference (a write, a checkpoint, a new account) is a change.
 */
export function storeMark(directories: readonly string[], stat: Stat = fileStat): string {
  let mark = ""
  for (const directory of directories) {
    for (const name of FILES) {
      try {
        const info = stat(`${directory}/${name}`)
        mark += `${info.size}:${info.mtimeMs};`
      } catch {
        mark += "-;"
      }
    }
  }
  return mark
}

/**
 * The store directories to look at: each account's absolute `store` from the helper's status
 * reply, else the default store (WACLI_STORE_DIR, then XDG_STATE_HOME or ~/.local/state + /wacli).
 */
export function storeDirectoriesFrom(accounts: unknown, env: Record<string, string | undefined>): string[] {
  const listed = Array.isArray(accounts) ? accounts.slice(0, 64) : []
  const fallback = defaultStoreDirectory(env.WACLI_STORE_DIR ?? "", env.XDG_STATE_HOME ?? "", env.HOME ?? "")
  // Only plain absolute paths: no control bytes, no parent steps.
  return storeDirectories(listed, fallback).filter((path) => path.length <= 4096 && !/[\x00-\x1f\x7f]/.test(path) && !path.split("/").includes(".."))
}

/** Calls `changed` when the marker differs from the last look; the first look only sets it. */
export function createStoreLook(directories: () => readonly string[], changed: () => void, stat: Stat = fileStat) {
  let seen: string | undefined
  return () => {
    const mark = storeMark(directories(), stat)
    if (seen !== undefined && mark !== seen) changed()
    seen = mark
  }
}

/** The largest presence.json read: wacli's snapshot is a few kilobytes. */
const MAX_PRESENCE = 1 << 20

/** One store's presence.json as text, "" when missing, unreadable or too large. */
export function readPresence(directory: string): string {
  try {
    const path = `${directory}/presence.json`
    if (statSync(path).size > MAX_PRESENCE) return ""
    return readFileSync(path, "utf8")
  } catch {
    return ""
  }
}

/**
 * Calls `changed(store, text)` with a store's presence.json each time its size or time changes,
 * and once at the first look: who is typing reaches the terminal as it reaches the desktop.
 */
export function createPresenceLook(directories: () => readonly string[], changed: (store: string, text: string) => void, stat: Stat = fileStat, read: (store: string) => string = readPresence) {
  const seen = new Map<string, string>()
  return () => {
    for (const directory of directories()) {
      let mark = "-"
      try {
        const info = stat(`${directory}/presence.json`)
        mark = `${info.size}:${info.mtimeMs}`
      } catch {}
      if (seen.get(directory) === mark) continue
      seen.set(directory, mark)
      changed(directory, mark === "-" ? "" : read(directory))
    }
  }
}
