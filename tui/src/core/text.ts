import { truncate, widthOf } from "tui"
import { safe } from "./safe.ts"

/** Columns a string takes in the terminal, by Unicode 17 grapheme clusters. */
export const cells = (text: string) => widthOf(text)

/** One line of terminal text: whitespace collapsed, cut by display cells with "…", never mid-cluster. */
export function clip(value: unknown, width: number) {
  const text = safe(value, 16384).replace(/\s+/g, " ").trim()
  if (width <= 0) return ""
  return truncate(text, width)
}

/**
 * One line cut at a word boundary to `width` columns, with `ellipsis` when cut. A cut that would
 * keep no whole word gives "": a hint is better gone than reduced to a fragment.
 */
export function clipWords(value: unknown, width: number, ellipsis = "…") {
  const text = safe(value, 16384).replace(/\s+/g, " ").trim()
  if (widthOf(text) <= width) return text
  const room = width - widthOf(ellipsis)
  let kept = ""
  for (const word of text.split(" ")) {
    const next = kept ? `${kept} ${word}` : word
    if (widthOf(next) > room) break
    kept = next
  }
  kept = kept.replace(/[\s,.;:·—–-]+$/u, "")
  return kept ? kept + ellipsis : ""
}

/** `text` padded with spaces to exactly `width` columns, cut first when wider. */
export function fit(text: string, width: number) {
  const cut = clip(text, width)
  return cut + " ".repeat(Math.max(0, width - widthOf(cut)))
}

/** A byte count as people read it. */
export function bytes(size: number | undefined) {
  if (!size || size <= 0) return ""
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

/** Two letters for an avatar: initials of the first two words, or the first two letters. */
export function initials(name: string) {
  const words = safe(name, 128).replace(/[^\p{L}\p{N}\s]/gu, "").trim().split(/\s+/).filter(Boolean)
  if (!words.length) return "··"
  const first = Array.from(words[0]!)
  const pair = words.length > 1 ? first[0]! + Array.from(words[1]!)[0]! : first.slice(0, 2).join("")
  const result = pair.toUpperCase()
  return widthOf(result) === 2 ? result : widthOf(result) > 2 ? Array.from(result)[0]! : (result + " ").slice(0, 2)
}

/** A stable hash of a string, for colours picked from an identity. */
export function hash(text: string) {
  let value = 2166136261
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index)
    value = Math.imul(value, 16777619)
  }
  return value >>> 0
}

export const viewLabel = (view: string) => (({ all: "All chats", archived: "Archived", groups: "Groups", reply: "To reply", pinned: "Pinned", muted: "Muted", unread: "Unread" }) as Record<string, string>)[view] ?? view
