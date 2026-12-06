// A subsequence matcher for the palette, finder, Keys dialog, forward picker
// and emoji search. Bonuses favour word starts, camelCase humps, runs of
// consecutive letters and a prefix of the whole text. Smart case: a query
// with a capital letter matches case. Results are stable within a score.

export interface Match {
  score: number
  /** UTF-16 indexes of the matched characters, ascending. */
  positions: number[]
  /**
   * How the query matched, strongest first: 4 a whole word, 3 word starts, 2 inside a word,
   * 1 scattered letters. A stronger tier always ranks above a weaker one.
   */
  tier?: number
}

const isSeparator = (text: string, index: number) => index <= 0 || SEPARATORS.includes(text[index - 1]!)

/** The tier of a match: a literal hit at a word start or inside a word, word prefixes, or none. */
function tierOf(query: string, text: string, caseSensitive: boolean): { tier: number; positions: number[] } | null {
  const hay = caseSensitive ? text : text.toLowerCase()
  const needle = caseSensitive ? query : query.toLowerCase()
  // A literal hit: the best one, a word start first.
  let best = -1
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
    if (isSeparator(text, at)) {
      best = at
      break
    }
    if (best < 0) best = at
  }
  if (best >= 0) {
    const positions = Array.from({ length: needle.length }, (_, index) => best + index)
    const end = best + needle.length
    const whole = isSeparator(text, best) && (end >= text.length || SEPARATORS.includes(text[end]!))
    return { tier: whole ? 4 : isSeparator(text, best) ? 3 : 2, positions }
  }
  // Every word of the query starts a word of the text, in order: "fi ch" → "Find a chat".
  const words = needle.split(/\s+/).filter(Boolean)
  if (words.length > 1) {
    const positions: number[] = []
    let from = 0
    for (const word of words) {
      let found = -1
      for (let at = hay.indexOf(word, from); at >= 0; at = hay.indexOf(word, at + 1)) {
        if (isSeparator(text, at)) {
          found = at
          break
        }
      }
      if (found < 0) return null
      for (let index = 0; index < word.length; index++) positions.push(found + index)
      from = found + word.length
    }
    return { tier: 3, positions }
  }
  return null
}

export interface Query {
  /** What's left to match after the tokens. */
  text: string
  /** `@acct`: only this account. */
  account: string
  /** `#view`: only this view. */
  view: string
  /** `!`: only chats with unread messages. */
  unread: boolean
  /** `'exact`: a literal, contiguous match. */
  exact: boolean
}

const SEPARATORS = " _-./\\:·,()[]"

function isUpper(code: number) {
  return code >= 65 && code <= 90
}

function isLower(code: number) {
  return code >= 97 && code <= 122
}

function lower(code: number) {
  return isUpper(code) ? code + 32 : code
}

const positionsScratch: number[] = []

/**
 * How well `query` matches `text`: a whole word, a word start or a literal hit first, then the
 * letters in order. Null when it doesn't match at all.
 */
export function fuzzy(query: string, text: string): Match | null {
  if (!query) return { score: 0, positions: [], tier: 0 }
  const caseSensitive = /[A-Z]/.test(query)
  const literal = tierOf(query, text, caseSensitive)
  if (literal) {
    const at = literal.positions[0] ?? 0
    return { score: literal.tier * 1000 - at * 0.5 - text.length * 0.01, positions: literal.positions, tier: literal.tier }
  }
  return scattered(query, text, caseSensitive)
}

/** Letters in order, with bonuses for word starts and runs. */
function scattered(query: string, text: string, caseSensitive: boolean): Match | null {
  const positions = positionsScratch
  positions.length = 0
  let score = 0
  let from = 0
  let previous = -2
  for (let q = 0; q < query.length; q++) {
    const want = caseSensitive ? query.charCodeAt(q) : lower(query.charCodeAt(q))
    let found = -1
    for (let index = from; index < text.length; index++) {
      const code = caseSensitive ? text.charCodeAt(index) : lower(text.charCodeAt(index))
      if (code === want) {
        found = index
        break
      }
    }
    if (found < 0) return null
    let bonus = 1
    const before = found > 0 ? text.charCodeAt(found - 1) : -1
    if (found === 0) bonus += 8
    else if (SEPARATORS.includes(text[found - 1]!)) bonus += 6
    else if (isUpper(text.charCodeAt(found)) && isLower(before)) bonus += 5
    if (found === previous + 1) bonus += 4
    if (found === q) bonus += 2
    score += bonus - Math.min(3, (found - from) * 0.05)
    positions.push(found)
    previous = found
    from = found + 1
  }
  // Shorter texts win ties: the match covers more of them.
  score -= text.length * 0.01
  const found = positions.slice()
  // Initials ("fc" for "find chat") are a match of their own; other scattered letters the weakest.
  const initials = found.every((index) => isSeparator(text, index) || (isUpper(text.charCodeAt(index)) && isLower(text.charCodeAt(index - 1))))
  const tier = initials && found.length > 1 ? 1.5 : 1
  return { score: tier * 1000 + score, positions: found, tier }
}

/** A literal match, case by smart case, as a fuzzy match with contiguous positions. */
export function exactMatch(query: string, text: string): Match | null {
  if (!query) return { score: 0, positions: [] }
  const caseSensitive = /[A-Z]/.test(query)
  const at = caseSensitive ? text.indexOf(query) : text.toLowerCase().indexOf(query.toLowerCase())
  if (at < 0) return null
  const positions: number[] = []
  for (let index = 0; index < query.length; index++) positions.push(at + index)
  return { score: 100 - at - text.length * 0.01, positions, tier: 2 }
}

/** Splits the query tokens `@acct`, `#view`, `!` and `'exact` from the text to match. */
export function parseQuery(raw: string): Query {
  const query: Query = { text: "", account: "", view: "", unread: false, exact: false }
  const rest: string[] = []
  for (const part of raw.trim().split(/\s+/)) {
    if (!part) continue
    if (part.length > 1 && part.startsWith("@")) query.account = part.slice(1).toLowerCase()
    else if (part.length > 1 && part.startsWith("#")) query.view = part.slice(1).toLowerCase()
    else if (part === "!") query.unread = true
    else if (part.length > 1 && part.startsWith("'")) {
      query.exact = true
      rest.push(part.slice(1))
    } else rest.push(part)
  }
  query.text = rest.join(" ")
  return query
}

/**
 * Items that match, best first, stable within a score. When some match by words or literally,
 * scattered letters are left out: "pin" lists "Pin chat", never "Pending join requests".
 * `boost` nudges an item within its tier: recently used, or away from destructive.
 */
export function rank<T>(items: readonly T[], query: string, textOf: (item: T) => string, exact = false, boost?: (item: T) => number) {
  const out: { item: T; match: Match; index: number }[] = []
  let strong = false
  for (let index = 0; index < items.length; index++) {
    const item = items[index]!
    const match = exact ? exactMatch(query, textOf(item)) : fuzzy(query, textOf(item))
    if (!match) continue
    if (boost && query) match.score += Math.max(-50, Math.min(50, boost(item)))
    if ((match.tier ?? 0) >= 2) strong = true
    out.push({ item, match, index })
  }
  const kept = strong && query.length > 1 ? out.filter((entry) => (entry.match.tier ?? 0) >= 1.5) : out
  if (query) kept.sort((a, b) => b.match.score - a.match.score || a.index - b.index)
  return kept
}
