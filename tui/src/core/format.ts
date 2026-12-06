import { clusterAt, clusterEnd, clusterWidth, widthOf } from "tui"
import { toHtml } from "../../shared/FormatModel.js"
import { extract } from "../../shared/LinkModel.js"

// WhatsApp formatting through the desktop's own FormatModel. Its toHtml emits
// a closed set of tags over escaped text, so the only markup here is b, i, s,
// three kinds of span (wrapper, code, quote colour), br and five entities.

export const BOLD = 1
export const ITALIC = 2
export const STRIKE = 4
export const CODE = 8
export const DIM = 16
export const LINK = 32
/** An @mention: not a style of its own, a mark the bubble draws with. */
export const MENTION = 64

export interface Run {
  text: string
  flags: number
  link?: string
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " }

function decode(text: string) {
  return text.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (entity) => ENTITIES[entity] ?? entity)
}

// Text with nothing for the formatter, links or mentions to find: most messages.
const PLAIN = /^[^*_~`<>&"'\n\r\u0000@]*$/
const MARKUP = /^\s*(?:[-*] |\d{1,3}\. )|:\/\/|www\./i

/** A message's text as lines of styled runs, unwrapped. */
export function formatLines(text: string): Run[][] {
  if (PLAIN.test(text) && !MARKUP.test(text)) return [text ? [{ text, flags: 0 }] : []]
  const html = toHtml(text, { dim: "#888888", code: "#333333" })
  const lines: Run[][] = [[]]
  const stack: number[] = []
  let flags = 0
  const tag = /<(\/?)(span|br|b|i|s)((?:\s[^>]*)?)>/g
  let at = 0
  const push = (raw: string) => {
    if (!raw) return
    const value = decode(raw)
    const line = lines[lines.length - 1]!
    const last = line[line.length - 1]
    if (last && last.flags === flags) last.text += value
    else line.push({ text: value, flags })
  }
  for (let match = tag.exec(html); match; match = tag.exec(html)) {
    push(html.slice(at, match.index))
    at = match.index + match[0].length
    const closing = match[1] === "/"
    const name = match[2]
    if (name === "br") {
      lines.push([])
      continue
    }
    if (closing) {
      flags = stack.pop() ?? 0
      continue
    }
    stack.push(flags)
    if (name === "b") flags |= BOLD
    else if (name === "i") flags |= ITALIC
    else if (name === "s") flags |= STRIKE
    else if (match[3]!.includes("monospace")) flags |= CODE
    else if (match[3]!.includes("color")) flags |= DIM
  }
  push(html.slice(at))
  return markMentions(markLinks(lines))
}

const MENTIONS = /@[\p{L}\p{N}_][\p{L}\p{N}_.\-]*/gu

/** Marks @mentions, outside code and links: the most important words in a group chat. */
function markMentions(lines: Run[][]) {
  return lines.map((line) => {
    const out: Run[] = []
    for (const run of line) {
      if (run.flags & (CODE | LINK) || !run.text.includes("@")) {
        out.push(run)
        continue
      }
      let at = 0
      for (const match of run.text.matchAll(MENTIONS)) {
        const index = match.index ?? 0
        // An address's @ follows a letter: only a word-start @ is a mention.
        if (index > 0 && /[\p{L}\p{N}]/u.test(run.text[index - 1]!)) continue
        if (index > at) out.push({ ...run, text: run.text.slice(at, index) })
        out.push({ ...run, text: match[0].replace(/[.\-]+$/, ""), flags: run.flags | MENTION })
        at = index + match[0].replace(/[.\-]+$/, "").length
      }
      if (at < run.text.length) out.push({ ...run, text: run.text.slice(at) })
    }
    return out
  })
}

/** Whether a mention names you. */
export const mentionsYou = (text: string) => /^@you$/i.test(text)

/** Marks the links LinkModel finds, so they draw as OSC 8 links. */
function markLinks(lines: Run[][]) {
  return lines.map((line) => {
    const out: Run[] = []
    for (const run of line) {
      const links = run.flags & CODE ? [] : extract(run.text, 8)
      if (!links.length) {
        out.push(run)
        continue
      }
      let rest = run.text
      for (const link of links) {
        const raw = rest.includes(link.url) ? link.url : link.label
        const index = rest.indexOf(raw)
        if (index < 0) continue
        if (index > 0) out.push({ text: rest.slice(0, index), flags: run.flags })
        out.push({ text: raw, flags: run.flags | LINK, link: link.url })
        rest = rest.slice(index + raw.length)
      }
      if (rest) out.push({ text: rest, flags: run.flags })
    }
    return out
  })
}

/** Plain text of runs. */
export function runsText(runs: readonly Run[]) {
  let text = ""
  for (const run of runs) text += run.text
  return text
}

export function runsWidth(runs: readonly Run[]) {
  let width = 0
  for (const run of runs) {
    let index = 0
    while (index < run.text.length) {
      const packed = clusterAt(run.text, index)
      width += clusterWidth(packed)
      index = clusterEnd(packed)
    }
  }
  return width
}

interface Piece<R extends Run> {
  text: string
  width: number
  run: R
  space: boolean
}

/** Breaks one line of runs into words and spaces, each with its width and the run it came from. */
function pieces<R extends Run>(line: readonly R[]) {
  const out: Piece<R>[] = []
  for (const run of line) {
    let index = 0
    let word = ""
    let width = 0
    const flush = () => {
      if (word) out.push({ text: word, width, run, space: false })
      word = ""
      width = 0
    }
    while (index < run.text.length) {
      const packed = clusterAt(run.text, index)
      const end = clusterEnd(packed)
      const cluster = run.text.slice(index, end)
      index = end
      if (cluster === " " || cluster === "\t") {
        flush()
        out.push({ text: " ", width: 1, run, space: true })
        continue
      }
      word += cluster
      width += clusterWidth(packed)
    }
    flush()
  }
  return out
}

function fits(line: readonly Run[], room: number) {
  let used = 0
  for (const run of line) {
    if (run.text.includes("\t")) return false
    used += widthOf(run.text)
    if (used > room) return false
  }
  return true
}

/**
 * Wraps formatted lines to `columns`, at spaces where it can and inside a word only when the word
 * is longer than a line. A character wider than a line goes alone. Runs keep their other fields.
 */
export function wrapRuns<R extends Run>(lines: readonly R[][], columns: number): R[][] {
  const room = Math.max(1, columns)
  const out: R[][] = []
  for (const line of lines) {
    // A line that fits as it is: most of them. Only its trailing spaces go.
    if (fits(line, room)) {
      const copy = line.map((run) => ({ ...run }))
      const last = copy[copy.length - 1]
      if (last) last.text = last.text.replace(/ +$/, "")
      out.push(copy.filter((run) => run.text !== ""))
      continue
    }
    let current: R[] = []
    let sources: R[] = []
    let used = 0
    const add = (value: string, run: R, width: number) => {
      const last = current[current.length - 1]
      if (last && sources[sources.length - 1] === run) last.text += value
      else {
        current.push({ ...run, text: value })
        sources.push(run)
      }
      used += width
    }
    const newline = () => {
      // Trailing spaces never end a wrapped row.
      const last = current[current.length - 1]
      if (last) last.text = last.text.replace(/ +$/, "")
      out.push(current.filter((run) => run.text !== ""))
      current = []
      sources = []
      used = 0
    }
    for (const piece of pieces(line)) {
      if (piece.space) {
        if (used === 0 && out.length && current.length === 0) continue
        if (used + 1 > room) {
          newline()
          continue
        }
        add(" ", piece.run, 1)
        continue
      }
      if (used + piece.width <= room) {
        add(piece.text, piece.run, piece.width)
        continue
      }
      if (piece.width <= room) {
        newline()
        add(piece.text, piece.run, piece.width)
        continue
      }
      // A word longer than a line: break it between clusters.
      let index = 0
      while (index < piece.text.length) {
        const packed = clusterAt(piece.text, index)
        const end = clusterEnd(packed)
        const width = clusterWidth(packed)
        if (used + width > room && used > 0) newline()
        add(piece.text.slice(index, end), piece.run, width)
        index = end
      }
    }
    newline()
  }
  return out
}
