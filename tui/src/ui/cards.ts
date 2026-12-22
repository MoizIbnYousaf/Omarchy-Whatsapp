import { widthOf } from "tui"
import { BOLD, DIM, formatLines, ITALIC, MENTION, mentionsYou, type Run } from "../core/format.ts"
import type { Message } from "../core/model.ts"
import { bytes, clip, fit, hash } from "../core/text.ts"
import type { Glyphs } from "./glyphs.ts"
import { BG, TONE } from "./tokens.ts"

/** A styled piece of a bubble row. `tone` picks the colour; `flags` bold, italic and so on. */
export interface Seg extends Run {
  tone: number
  /** A surface of its own, over the row's: a mention, a find hit, a chip. */
  bg?: number
}

/** A message's formatted text as segments: quotes readable, mentions marked. */
export function textSegs(line: readonly Run[]): Seg[] {
  const out: Seg[] = []
  for (const run of line) {
    if (run.flags & MENTION) {
      const you = mentionsYou(run.text)
      out.push({ text: run.text, flags: (run.flags & ~MENTION) | (you ? BOLD : 0), tone: you ? TONE.accent : TONE.info, ...(you ? { bg: BG.mentionIn } : {}) })
    } else if (run.flags & DIM) {
      // A > quote: its bar dim, its words at full strength in italics, never dimmed twice.
      const bar = run.text.match(/^\s*▍\s?/)
      if (bar) out.push({ text: bar[0], flags: 0, tone: TONE.dim })
      const rest = bar ? run.text.slice(bar[0].length) : run.text
      if (rest) out.push({ ...run, text: rest, flags: (run.flags & ~DIM) | ITALIC, tone: TONE.fg })
    } else out.push({ ...run, tone: TONE.fg })
  }
  return out
}

/** A row of a bubble before wrapping: text rows wrap, card rows are cut to fit. */
export interface CardLine {
  segs: Seg[]
  wrap: boolean
  /** What a tap on this row of the card does: `quote`, `voice`, `media`, `document`, `poll:N`, `votes`, `button:N`, `buttons`. */
  part?: string
  /** A forwarded label or a quote: what comes before a picture. */
  lead?: boolean
  /** A row of the quoted reply's inset, on its own surface. */
  inset?: boolean
  /** A poll option's meter: where it starts in the row, its width, its share and whether it is your vote. */
  meter?: { at: number; width: number; value: number; mine: boolean }
  /** A voice note's waveform: where it starts in the row, its width, and its samples. */
  wave?: { at: number; width: number; samples: readonly number[] }
}

const seg = (text: string, tone: number = TONE.fg, flags = 0, link?: string): Seg => (link ? { text, tone, flags, link } : { text, tone, flags })
/** A word on a chip of its own inside a bubble: Open, Vote, Choose, Retry. */
const chip = (text: string, tone: number = TONE.fg) => ({ text: ` ${text} `, tone, flags: BOLD, bg: BG.chip }) as Seg

function label(kind: string) {
  return ({ photo: "Photo", video: "Video", gif: "GIF", sticker: "Sticker", audio: "Voice message", voice: "Voice message", document: "Document" } as Record<string, string>)[kind] ?? "Attachment"
}

/** A message's attachment in words, for agents and previews: its kind, then its file's name. */
export function mediaLabel(message: Message) {
  if (!message.media_type) return message.poll ? `Poll: ${message.poll.question}` : ""
  const kind = label(glyphKind(message))
  return message.filename ? `${kind}: ${message.filename}` : kind
}

export type GlyphKind = "sticker" | "gif" | "voice" | "video" | "photo" | "document"

/** What kind of media a type and MIME type name: worked out once per message (see glyphKind). */
export function kindOf(mediaType: string, mimeType: string): GlyphKind {
  const type = mediaType.toLowerCase()
  const mime = mimeType.toLowerCase()
  if (type === "sticker") return "sticker"
  // A GIF is a "gif" media type whatever its MIME type (WhatsApp sends GIFs as MP4 video).
  if (type === "gif") return "gif"
  if (type === "audio" || type === "voice" || type === "ptt" || mime.startsWith("audio/")) return "voice"
  if (type === "video" || mime.startsWith("video/")) return "video"
  if (type === "image" || type === "photo" || mime.startsWith("image/")) return "photo"
  return "document"
}

const kinds = new WeakMap<Message, GlyphKind>()

/** A message's media kind, kept on the message: the layout and every tile ask for it each frame. */
export function glyphKind(message: Message): GlyphKind {
  let kind = kinds.get(message)
  if (kind === undefined) {
    kind = kindOf(message.media_type ?? "", message.mime_type ?? "")
    kinds.set(message, kind)
  }
  return kind
}

/** m:ss for a duration in milliseconds. */
export function duration(milliseconds: number) {
  const seconds = Math.max(0, Math.round(milliseconds / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

function typeLabel(message: Message) {
  const mime = message.mime_type ?? ""
  if (mime === "application/pdf") return "PDF"
  const extension = (message.filename ?? "").split(".").pop() ?? ""
  return extension && extension !== message.filename ? extension.toUpperCase() : mime.split("/").pop()?.toUpperCase() ?? ""
}

/** A steady pseudo-waveform from a message's id, for voice notes the helper sends no samples for. */
export function pseudoSamples(id: string, count = 32) {
  let seed = hash(id) || 1
  const out: number[] = []
  let previous = 0.4
  for (let index = 0; index < count; index++) {
    seed = Math.imul(seed ^ (seed >>> 15), 2246822519) >>> 0
    const next = 0.15 + ((seed % 1000) / 1000) * 0.85
    previous = previous * 0.45 + next * 0.55
    out.push(Math.round(previous * 100) / 100)
  }
  return out
}

/** A voice note's waveform from its samples, or a steady one made from its id. */
function waveform(message: Message, glyphs: Glyphs, width: number) {
  const samples = message.waveform?.length ? message.waveform : pseudoSamples(message.id)
  let out = ""
  for (let index = 0; index < width; index++) {
    const sample = samples[Math.floor((index * samples.length) / width)] ?? 0
    out += glyphs.waveform[Math.min(glyphs.waveform.length - 1, Math.floor(sample * glyphs.waveform.length))]
  }
  return out
}

/** A link as the native app's chip shows it: its host, then the end of its path. */
export function shortLink(url: string) {
  const match = /^[a-z]+:\/\/([^/?#]+)([^?#]*)/i.exec(url)
  if (!match) return clip(url, 32)
  const host = match[1]!.replace(/^www\./, "")
  const path = match[2]!.replace(/\/$/, "")
  if (!path) return clip(host, 32)
  const shown = host + path
  return shown.length <= 32 ? shown : `${host}/…${path.slice(-Math.max(6, 30 - host.length))}`
}

const LINK = /https?:\/\/[^\s<>"')\]]+/i

/**
 * Every row a message's bubble holds before its meta: cards, then its text. `imaged` when the
 * bubble draws the picture itself: the media's label line goes, its caption stays.
 */
export function contentLines(message: Message, glyphs: Glyphs, width: number, album: Message[] | null, senderTone: (jid: string) => number, quotedKey = "", imaged = false): CardLine[] {
  const lines: CardLine[] = []
  if (message.revoked) {
    return [{ segs: [seg("This message was deleted", TONE.tertiary, ITALIC)], wrap: true }]
  }
  if (message.forwarded) lines.push({ segs: [seg(`${glyphs.forwarded} Forwarded`, TONE.tertiary, ITALIC)], wrap: false, lead: true })
  if (message.quoted_id || message.quoted_text) {
    const who = message.quoted_sender || "Message"
    const what = message.quoted_text || (message.quoted_media_type ? label(message.quoted_media_type) : "")
    const tone = senderTone(quotedKey || message.quoted_sender_jid || who)
    // Two rows on the inset's own surface: who, then what they said; one row when narrow.
    if (width >= 30) {
      lines.push({ segs: [seg(glyphs.quote, tone), seg(" " + clip(who, Math.max(4, width - 3)), tone, BOLD)], wrap: false, part: "quote", lead: true, inset: true })
      lines.push({ segs: [seg("  " + clip(what || " ", Math.max(4, width - 3)), TONE.dim)], wrap: false, part: "quote", lead: true, inset: true })
    } else {
      lines.push({ segs: [seg(glyphs.quote, tone), seg(" " + clip(who, 12), tone, BOLD), seg(" " + clip(what, Math.max(4, width - Math.min(12, who.length) - 4)), TONE.dim)], wrap: false, part: "quote", lead: true, inset: true })
    }
  }
  if (album && album.length > 1) {
    const kinds = album.map((item) => glyphKind(item))
    const photos = kinds.every((kind) => kind === "photo")
    if (!imaged) lines.push({ segs: [seg(`${glyphs.kinds.photo ?? ""} `, TONE.dim), seg(photos ? `Album · ${album.length} photos` : `Album · ${album.length} items`, TONE.fg, BOLD)], wrap: false, part: "media" })
    if (!imaged) for (const item of album) {
      const name = item.filename || label(glyphKind(item))
      const size = bytes(item.file_size)
      lines.push({ segs: [seg(`  ${glyphs.kinds[glyphKind(item)] ?? ""} `, TONE.tertiary), seg(clip(name, Math.max(4, width - 14))), seg(size ? `  ${size}` : "", TONE.tertiary), seg(item.media_unavailable ? "  not downloaded" : "", TONE.tertiary, ITALIC)], wrap: false, part: "media" })
    }
    const caption = album.map((item) => item.text).filter(Boolean).join("\n")
    if (caption) for (const line of formatLines(caption)) lines.push({ segs: textSegs(line), wrap: true })
    return lines
  }
  if (message.poll) {
    const poll = message.poll
    const total = poll.options.reduce((sum, option) => sum + option.votes, 0)
    lines.push({ segs: [seg(poll.question, TONE.fg, BOLD)], wrap: true, part: "votes" })
    const nameWidth = Math.min(16, Math.max(...poll.options.map((option) => Math.min(16, widthOf(option.text))), 4))
    // The mark, the name and the percentage keep their room; the meter takes what is left.
    const barWidth = Math.max(4, Math.min(20, width - widthOf(glyphs.pollOn) - nameWidth - 8))
    for (const [index, option] of poll.options.entries()) {
      const share = total ? option.votes / total : 0
      const filled = Math.round(share * barWidth)
      const lead = (option.mine ? glyphs.pollOn : glyphs.pollOff) + " " + fit(option.text, nameWidth) + " "
      lines.push({
        segs: [
          seg(option.mine ? glyphs.pollOn : glyphs.pollOff, option.mine ? TONE.accent : TONE.tertiary),
          seg(" " + fit(option.text, nameWidth) + " ", TONE.fg, option.mine ? BOLD : 0),
          // A heavy line over a light one: each option's bar stays apart from the row above it, and
          // the filled part shows without colour.
          seg(glyphs.meterOn.repeat(filled), TONE.accent),
          seg(glyphs.meterOff.repeat(barWidth - filled), TONE.faint),
          seg(` ${String(Math.round(share * 100)).padStart(3)}%`, option.mine ? TONE.fg : TONE.tertiary, option.mine ? BOLD : 0),
        ],
        wrap: false,
        part: `poll:${index}`,
        meter: { at: widthOf(lead), width: barWidth, value: share, mine: option.mine === true },
      })
    }
    lines.push({ segs: [seg(`${total} vote${total === 1 ? "" : "s"}${poll.selectable > 1 ? ` · up to ${poll.selectable}` : ""}  `, TONE.tertiary), chip("Vote")], wrap: false, part: "votes" })
    return lines
  }
  if (message.media_type) {
    const kind = glyphKind(message)
    if (kind === "voice") {
      const length = message.duration ? duration(message.duration) : bytes(message.file_size)
      const bars = Math.max(6, Math.min(24, width - 12))
      // Heard notes draw in the accent; a new one is dim with a dot after its length, as WhatsApp marks it.
      const heard = message.from_me || message.played === true
      const samples = message.waveform?.length ? message.waveform : pseudoSamples(message.id)
      lines.push({
        segs: [seg(glyphs.play + "  ", TONE.accent), seg(waveform(message, glyphs, bars), heard ? TONE.accent : TONE.dim), seg(length ? "  " + length : "", TONE.tertiary), seg(heard ? "" : " " + glyphs.unheard, TONE.accent, BOLD)],
        wrap: false,
        part: "voice",
        wave: { at: widthOf(glyphs.play + "  "), width: bars, samples },
      })
    } else if (kind === "document") {
      // A file tile: its type on a chip and its name, then its size and the way to open it.
      const type = typeLabel(message) || "FILE"
      lines.push({ segs: [{ text: ` ${clip(type, 5)} `, tone: TONE.dim, flags: BOLD, bg: BG.chip }, seg(" " + clip(message.filename || "Document", Math.max(4, width - 9)), TONE.fg, BOLD)], wrap: false, part: "document" })
      const size = bytes(message.file_size)
      lines.push({ segs: [seg(size ? size + "  " : "", TONE.tertiary), message.media_unavailable ? chip("Download", TONE.dim) : chip("Open", TONE.dim)], wrap: false, part: "document" })
    } else if (!imaged) {
      const name = message.filename ? ` · ${message.filename}` : ""
      const size = bytes(message.file_size)
      lines.push({ segs: [seg((glyphs.kinds[kind] ?? glyphs.kinds.document!) + " ", TONE.dim), seg(clip(label(kind) + name, Math.max(4, width - 12))), seg(size ? `  ${size}` : "", TONE.tertiary)], wrap: false, part: "media" })
    }
    if (message.media_unavailable && kind !== "document") lines.push({ segs: [seg("Not downloaded  ", TONE.tertiary, ITALIC), chip("Download", TONE.dim)], wrap: false, part: "media" })
  }
  if (message.latitude !== undefined && message.longitude !== undefined) {
    const url = `https://www.openstreetmap.org/?mlat=${message.latitude}&mlon=${message.longitude}#map=17/${message.latitude}/${message.longitude}`
    lines.push({ segs: [seg(glyphs.location + " ", TONE.dim), seg(clip(message.location_name || "Location", Math.max(4, width - 3)), TONE.fg, BOLD, url)], wrap: false })
    const where = message.location_address || `${message.latitude.toFixed(4)}, ${message.longitude.toFixed(4)}`
    lines.push({ segs: [seg("  " + clip(where, Math.max(4, width - 9)) + (message.location_live ? " · live" : ""), TONE.tertiary)], wrap: false })
  }
  for (const card of message.contacts ?? []) {
    lines.push({ segs: [seg(glyphs.contact + " ", TONE.dim), seg(clip(card.name, Math.max(4, width - 3)), TONE.fg, BOLD)], wrap: false })
    if (card.phone) lines.push({ segs: [seg("  " + clip(card.phone, Math.max(4, width - 2)), TONE.tertiary)], wrap: false })
  }
  if (message.text && !message.poll) {
    for (const line of formatLines(message.text)) lines.push({ segs: textSegs(line), wrap: true })
    // A link gets a chip of its own under the text, as the native app shows it.
    const link = LINK.exec(message.text)
    if (link) lines.push({ segs: [{ text: ` ${glyphs.forwarded === "->" ? "->" : "🔗"} ${shortLink(link[0])} `, tone: TONE.info, flags: 0, bg: BG.chip, link: link[0] }], wrap: false })
  }
  if (message.buttons?.length) {
    message.buttons.forEach((button, index) => lines.push({ segs: [seg(`${index + 1}. `, TONE.tertiary), seg(clip(button, Math.max(4, width - 4)))], wrap: false, part: `button:${index}` }))
    lines.push({ segs: [chip("Choose")], wrap: false, part: "buttons" })
  }
  // A picture with nothing else is not empty: the bubble draws it.
  if (!lines.length && !imaged) lines.push({ segs: [seg("(empty message)", TONE.tertiary, ITALIC)], wrap: false })
  return lines
}
