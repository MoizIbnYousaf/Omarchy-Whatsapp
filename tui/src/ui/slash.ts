import { BOLD } from "../core/format.ts"
import { widthOf, type Rect } from "tui"
import { BG, TONE } from "./tokens.ts"
import { fill, put, putRight, type Ctx } from "./ctx.ts"
import { clip } from "../core/text.ts"
import { chatKey } from "../core/model.ts"
import { replaceAll } from "./editor.ts"
import { composerFor } from "./state.ts"
import { hit } from "./touch.ts"

/** The composer's slash commands, with what each does: the list that completes them. */
export const SLASH: { name: string; args: string; about: string }[] = [
  { name: "/features", args: "", about: "Chat and account actions" },
  { name: "/help", args: "", about: "Keys" },
  { name: "/refresh", args: "", about: "Reload local history" },
  { name: "/unread", args: "", about: "Unread chats only, or back" },
  { name: "/view", args: "all|unread|groups|pinned|archived|muted|reply", about: "Chat view" },
  { name: "/media", args: "media|docs|links", about: "Only messages with attachments" },
  { name: "/search", args: "words", about: "Search this chat's history" },
  { name: "/account", args: "name", about: "Show one account" },
  { name: "/attach", args: "/absolute/path", about: "Attach a file" },
  { name: "/detach", args: "number", about: "Remove an attachment" },
  { name: "/cancel", args: "", about: "Discard this draft" },
  { name: "/reviewed", args: "", about: "Unlock after checking an uncertain send" },
  { name: "/quit", args: "", about: "Quit" },
]

/** Commands the draft could be completing, while it's a lone "/word" the user hasn't dismissed. */
export function slashMatches(ctx: Ctx) {
  const text = ctx.client.state.draft.text
  if (!/^\/[a-z]*$/.test(text) || ctx.ui.slash.hiddenFor === text) return []
  return SLASH.filter((command) => command.name.startsWith(text) && command.name !== text + " ")
}

/** Keys for the open list: arrows move, Enter or Right completes, Esc hides it for this text. */
export function slashKeys(ctx: Ctx, name: string, complete: (text: string) => void) {
  const matches = slashMatches(ctx)
  if (!matches.length) return false
  const slash = ctx.ui.slash
  slash.index = Math.min(slash.index, matches.length - 1)
  if (name === "up" || name === "down") {
    slash.index = (slash.index + (name === "down" ? 1 : -1) + matches.length) % matches.length
    return true
  }
  // Enter or Right completes a partial command; Enter on a whole one runs it as typed.
  if (name === "enter" || name === "right") {
    const chosen = matches[slash.index]!
    if (name === "enter" && chosen.name === ctx.client.state.draft.text && !chosen.args) return false
    complete(chosen.name + (chosen.args ? " " : ""))
    slash.index = 0
    return true
  }
  if (name === "escape") {
    slash.hiddenFor = ctx.client.state.draft.text
    return true
  }
  return false
}

/** Completes the highlighted command, as Right does: what a tap on its row does. */
export function slashComplete(ctx: Ctx) {
  const matches = slashMatches(ctx)
  const chosen = matches[Math.min(ctx.ui.slash.index, matches.length - 1)]
  const chat = ctx.client.state.selected
  if (!chosen || !chat) return
  const text = chosen.name + (chosen.args ? " " : "")
  const editor = composerFor(ctx.ui, chatKey(chat), ctx.client.state.draft.text)
  replaceAll(editor, text, ctx.now, { start: text.length, end: text.length })
  ctx.client.draft(editor.value)
  ctx.ui.slash.index = 0
  ctx.client.set({ focus: "compose" })
}

/** The list, drawn over the bottom of the timeline just above the composer. */
export function drawSlash(ctx: Ctx, composer: Rect, top: number) {
  const matches = slashMatches(ctx)
  if (!matches.length || ctx.client.state.focus !== "compose") return
  const { s } = ctx
  // A glass list anchored over the composer band, its heading first: never over the field.
  const bottom = ctx.layout.band ? ctx.layout.band.y : composer.y
  const rows = Math.min(matches.length, Math.max(0, bottom - top - 2), 8)
  if (rows <= 0) return
  const columns = Math.min(composer.columns - 2, 64)
  const rect = { x: composer.x + 1, y: bottom - rows, columns, rows }
  const heading = { x: rect.x, y: rect.y - 1, columns, rows: 1 }
  fill(ctx, heading, s.style(BG.sheet, TONE.fg))
  put(ctx, heading.x + 2, heading.y, "COMMANDS", s.style(BG.sheet, TONE.tertiary), heading)
  const index = Math.min(ctx.ui.slash.index, matches.length - 1)
  const first = Math.max(0, Math.min(index - rows + 1, matches.length - rows))
  if (matches.length > rows) putRight(ctx, heading.x + heading.columns - 1, heading.y, `${index + 1}/${matches.length}`, s.style(BG.sheet, TONE.tertiary), heading)
  for (let row = 0; row < rows; row++) {
    const command = matches[first + row]!
    const on = first + row === index
    const surface = on ? BG.selected : BG.sheet
    const line = { x: rect.x, y: rect.y + row, columns: rect.columns, rows: 1 }
    fill(ctx, line, s.style(surface, TONE.fg))
    if (on) put(ctx, line.x, line.y, ctx.g.gutter, s.style(surface, TONE.accent), line)
    // The name, then what it does; its arguments only where there's room for both.
    const x = put(ctx, line.x + 2, line.y, command.name, s.style(surface, TONE.fg, BOLD), line) + 1
    const about = clip(command.about, Math.max(0, line.x + line.columns - x - 2))
    const aboutX = line.x + line.columns - 1 - widthOf(about)
    if (command.args && aboutX - x > 6) put(ctx, x, line.y, clip(command.args, aboutX - x - 2), s.style(surface, TONE.tertiary), line)
    putRight(ctx, line.x + line.columns - 1, line.y, about, s.style(surface, on ? TONE.fg : TONE.dim), line)
    hit(ctx.ui.touch, line.x, line.y, line.columns, 1, "slash.row", first + row)
  }
}
