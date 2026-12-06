import { clusterAt, clusterEnd, clusterWidth, type Key } from "tui"

// The composer's text editing: selection, undo and redo, word motion and
// wrapped-row movement, by grapheme cluster so emoji and ZWJ sequences move
// as one. Offsets are UTF-16 indexes, the shared FormatModel's units.

export const LIMIT = 4096

interface Snapshot {
  value: string
  cursor: number
  anchor: number
}

export interface EditorState {
  value: string
  cursor: number
  /** The selection's other end, or -1 for none. */
  anchor: number
  undo: Snapshot[]
  redo: Snapshot[]
  /** The column Up and Down keep to, or -1. */
  preferredColumn: number
  /** When typing last grouped into the open undo step. */
  lastEditAt: number
  /** Whether the open undo step takes more typing. */
  grouping: boolean
}

export function createEditor(value = ""): EditorState {
  return { value, cursor: value.length, anchor: -1, undo: [], redo: [], preferredColumn: -1, lastEditAt: 0, grouping: false }
}

export function selection(state: EditorState) {
  if (state.anchor < 0 || state.anchor === state.cursor) return null
  return { start: Math.min(state.anchor, state.cursor), end: Math.max(state.anchor, state.cursor) }
}

export function selectedText(state: EditorState) {
  const range = selection(state)
  return range ? state.value.slice(range.start, range.end) : ""
}

function after(text: string, index: number) {
  return index >= text.length ? text.length : clusterEnd(clusterAt(text, index))
}

function before(text: string, index: number) {
  let at = 0
  let previous = 0
  while (at < index && at < text.length) {
    previous = at
    at = clusterEnd(clusterAt(text, at))
  }
  return previous
}

function isWord(char: string) {
  return char !== "" && !/\s/.test(char) && !/[.,;:!?'"()[\]{}<>/\\|`~@#$%^&*+=-]/.test(char)
}

function wordAfter(text: string, index: number) {
  let at = index
  while (at < text.length && !isWord(text[at] ?? "")) at = after(text, at)
  while (at < text.length && isWord(text[at] ?? "")) at = after(text, at)
  return at
}

function wordBefore(text: string, index: number) {
  let at = index
  while (at > 0 && !isWord(text[before(text, at)] ?? "")) at = before(text, at)
  while (at > 0 && isWord(text[before(text, at)] ?? "")) at = before(text, at)
  return at
}

/** Cuts text to the composer's limit, by whole code points. */
export function cap(text: string) {
  let count = 0
  let index = 0
  while (index < text.length) {
    if (count === LIMIT) return text.slice(0, index)
    const code = text.codePointAt(index) ?? 0
    index += code > 0xffff ? 2 : 1
    count++
  }
  return text
}

export interface Row {
  start: number
  end: number
}

/**
 * The composer's text as rows of at most `columns`, as offsets: broken at spaces where it can,
 * inside a word only when it must. A row's `end` excludes the space or newline that ended it.
 */
export function layoutRows(value: string, columns: number): Row[] {
  const room = Math.max(1, columns)
  const rows: Row[] = []
  let start = 0
  let index = 0
  let used = 0
  let breakAt = -1
  while (index <= value.length) {
    if (index === value.length) {
      rows.push({ start, end: index })
      break
    }
    if (value[index] === "\n") {
      rows.push({ start, end: index })
      index++
      start = index
      used = 0
      breakAt = -1
      continue
    }
    const packed = clusterAt(value, index)
    const end = clusterEnd(packed)
    const width = clusterWidth(packed)
    if (value[index] === " ") breakAt = index
    if (used + width > room && used > 0) {
      if (breakAt > start) {
        rows.push({ start, end: breakAt })
        start = breakAt + 1
        index = start
      } else {
        rows.push({ start, end: index })
        start = index
      }
      used = 0
      breakAt = -1
      continue
    }
    used += width
    index = end
  }
  return rows
}

/** The row a cursor is on, and its column there. */
export function cursorPosition(value: string, cursor: number, columns: number) {
  const rows = layoutRows(value, columns)
  let row = rows.length - 1
  for (let index = 0; index < rows.length; index++) {
    const next = rows[index + 1]
    if (cursor <= rows[index]!.end && (!next || cursor < next.start)) {
      row = index
      break
    }
  }
  const current = rows[row]!
  let column = 0
  let at = current.start
  while (at < cursor && at < current.end) {
    const packed = clusterAt(value, at)
    column += clusterWidth(packed)
    at = clusterEnd(packed)
  }
  return { row, column, rows }
}

/** The offset at a cell of the wrapped text: its row, clamped, and its column, by grapheme. */
export function cursorAt(value: string, columns: number, row: number, column: number) {
  const rows = layoutRows(value, columns)
  const line = rows[Math.max(0, Math.min(rows.length - 1, row))]!
  return offsetAt(value, line, Math.max(0, column))
}

function offsetAt(value: string, row: Row, column: number) {
  let at = row.start
  let used = 0
  while (at < row.end) {
    const packed = clusterAt(value, at)
    const width = clusterWidth(packed)
    if (used + width > column) break
    used += width
    at = clusterEnd(packed)
  }
  return at
}

function snapshot(state: EditorState): Snapshot {
  return { value: state.value, cursor: state.cursor, anchor: state.anchor }
}

/** Starts a new undo step, unless typing continues the open one. */
function record(state: EditorState, now: number, kind: "type" | "step", boundary: boolean) {
  const continues = kind === "type" && state.grouping && now - state.lastEditAt < 800 && !boundary
  if (!continues) {
    state.undo.push(snapshot(state))
    if (state.undo.length > 200) state.undo.shift()
  }
  state.redo.length = 0
  state.grouping = kind === "type" && !boundary
  state.lastEditAt = now
}

/** Replaces the selection, or inserts at the cursor. */
export function insert(state: EditorState, text: string, now: number, kind: "type" | "step" = "step") {
  const range = selection(state)
  const start = range ? range.start : state.cursor
  const end = range ? range.end : state.cursor
  const next = cap(state.value.slice(0, start) + text + state.value.slice(end))
  if (next === state.value) return false
  record(state, now, range ? "step" : kind, /\s/.test(text))
  state.value = next
  state.cursor = Math.min(next.length, start + text.length)
  state.anchor = -1
  state.preferredColumn = -1
  return true
}

export function remove(state: EditorState, start: number, end: number, now: number) {
  if (start === end) return false
  record(state, now, "step", true)
  state.value = state.value.slice(0, start) + state.value.slice(end)
  state.cursor = start
  state.anchor = -1
  state.preferredColumn = -1
  return true
}

/** Puts new text in, as one undo step: a wrap, a paste, or a value from outside. */
export function replaceAll(state: EditorState, value: string, now: number, select?: { start: number; end: number }) {
  if (value === state.value && !select) return false
  record(state, now, "step", true)
  state.value = cap(value)
  state.cursor = select ? Math.min(state.value.length, select.end) : state.value.length
  state.anchor = select ? Math.min(state.value.length, select.start) : -1
  state.preferredColumn = -1
  return true
}

/** Takes on a value set elsewhere (a mention, an edit, a helper paste) without an undo step. */
export function adopt(state: EditorState, value: string) {
  if (value === state.value) return
  state.value = value
  state.cursor = value.length
  state.anchor = -1
  state.grouping = false
}

export function undo(state: EditorState) {
  const previous = state.undo.pop()
  if (!previous) return false
  state.redo.push(snapshot(state))
  state.value = previous.value
  state.cursor = previous.cursor
  state.anchor = previous.anchor
  state.grouping = false
  return true
}

export function redo(state: EditorState) {
  const next = state.redo.pop()
  if (!next) return false
  state.undo.push(snapshot(state))
  state.value = next.value
  state.cursor = next.cursor
  state.anchor = next.anchor
  state.grouping = false
  return true
}

export interface EditResult {
  handled: boolean
  /** The text changed. */
  changed: boolean
  /** Text for the clipboard: Ctrl+C or Ctrl+X with a selection. */
  copy?: string
  /** Ctrl+X: the range to remove once the copy has succeeded, never before. */
  cut?: { start: number; end: number; value: string }
  /** Up on the first row, Down on the last: for edit-last and history. */
  edge?: "up" | "down"
}

const NONE: EditResult = { handled: false, changed: false }

/**
 * What a key does to the text. Newline and submit are the caller's: this handles typing, motion,
 * selection, deletion, clipboard keys and undo.
 */
export function edit(state: EditorState, key: Key, columns: number, now: number): EditResult {
  const { value } = state
  const cursor = Math.max(0, Math.min(value.length, state.cursor))
  state.cursor = cursor
  const char = (letter: string) => key.name === "char" && key.text.toLowerCase() === letter
  const ctrl = (letter: string) => key.ctrl && !key.alt && char(letter)
  const alt = (letter: string) => key.alt && !key.ctrl && char(letter)
  const moved = (to: number, extend: boolean) => {
    if (extend) {
      if (state.anchor < 0) state.anchor = cursor
    } else {
      state.anchor = -1
    }
    state.cursor = to
    state.grouping = false
    return { handled: true, changed: false }
  }
  if (key.name === "char" && !key.ctrl && !key.alt) {
    state.preferredColumn = -1
    return { handled: true, changed: insert(state, key.text, now, "type") }
  }
  if (ctrl("z") && !key.shift) return { handled: true, changed: undo(state) }
  if ((ctrl("z") && key.shift) || ctrl("y")) return { handled: true, changed: redo(state) }
  // Readline: Ctrl+A to the line's start, Ctrl+Shift+A selects everything.
  if (ctrl("a") && key.shift) {
    state.anchor = 0
    state.cursor = value.length
    return { handled: true, changed: false }
  }
  if (ctrl("a")) {
    const { row, rows } = cursorPosition(value, cursor, columns)
    state.preferredColumn = -1
    return moved(rows[row]!.start, false)
  }
  if (ctrl("u")) {
    const range = selection(state)
    if (range) return { handled: true, changed: remove(state, range.start, range.end, now) }
    const { row, rows } = cursorPosition(value, cursor, columns)
    const start = rows[row]!.start
    return { handled: true, changed: remove(state, start === cursor ? before(value, cursor) : start, cursor, now) }
  }
  // Ctrl+K deletes to the line's end; with nothing typed it is the window's (find a chat).
  if (ctrl("k") && !key.shift && value) {
    const { row, rows } = cursorPosition(value, cursor, columns)
    const end = rows[row]!.end
    return { handled: true, changed: remove(state, cursor, end === cursor ? after(value, cursor) : end, now) }
  }
  if (ctrl("c") || ctrl("x")) {
    const text = selectedText(state)
    if (!text) return NONE
    if (ctrl("x")) {
      const range = selection(state)!
      return { handled: true, changed: false, copy: text, cut: { start: range.start, end: range.end, value } }
    }
    return { handled: true, changed: false, copy: text }
  }
  if (key.name === "left" || key.name === "right") {
    state.preferredColumn = -1
    const range = selection(state)
    if (range && !key.shift && !key.ctrl && !key.alt) return moved(key.name === "left" ? range.start : range.end, false)
    const word = key.ctrl || key.alt
    const to = key.name === "left" ? (word ? wordBefore(value, cursor) : before(value, cursor)) : word ? wordAfter(value, cursor) : after(value, cursor)
    return moved(to, key.shift)
  }
  if (key.name === "home" || key.name === "end" || ctrl("e")) {
    const { row, rows } = cursorPosition(value, cursor, columns)
    const current = rows[row]!
    state.preferredColumn = -1
    return moved(key.name === "home" ? (key.ctrl ? 0 : current.start) : key.ctrl ? value.length : current.end, key.shift)
  }
  if (alt("b")) return moved(wordBefore(value, cursor), false)
  if (alt("f")) return moved(wordAfter(value, cursor), false)
  if (key.name === "up" || key.name === "down") {
    const { row, column, rows } = cursorPosition(value, cursor, columns)
    const target = key.name === "up" ? row - 1 : row + 1
    if (target < 0 || target >= rows.length) {
      if (!key.shift) return { handled: false, changed: false, edge: key.name }
      return moved(key.name === "up" ? 0 : value.length, true)
    }
    if (state.preferredColumn < 0) state.preferredColumn = column
    const keep = state.preferredColumn
    const result = moved(offsetAt(value, rows[target]!, keep), key.shift)
    state.preferredColumn = keep
    return result
  }
  if (key.name === "backspace") {
    const range = selection(state)
    if (range) return { handled: true, changed: remove(state, range.start, range.end, now) }
    const start = key.alt || key.ctrl ? wordBefore(value, cursor) : before(value, cursor)
    return { handled: true, changed: remove(state, start, cursor, now) }
  }
  if (ctrl("w")) {
    const range = selection(state)
    if (range) return { handled: true, changed: remove(state, range.start, range.end, now) }
    return { handled: true, changed: remove(state, wordBefore(value, cursor), cursor, now) }
  }
  if (key.name === "delete" || ctrl("d")) {
    const range = selection(state)
    if (range) return { handled: true, changed: remove(state, range.start, range.end, now) }
    return { handled: true, changed: remove(state, cursor, after(value, cursor), now) }
  }
  if (alt("d")) return { handled: true, changed: remove(state, cursor, wordAfter(value, cursor), now) }
  return NONE
}
