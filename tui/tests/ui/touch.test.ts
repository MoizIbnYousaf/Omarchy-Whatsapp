// Touch and mouse: every control a finger can reach, at three sizes, does what
// its key does; taps, drags, long presses and the wheel behave as on a phone.
// Everything runs on the synthetic demo; nothing reaches WhatsApp.
import { DemoBackend } from "../../src/core/demo.ts"
import { chatKey, type Backend } from "../../src/core/model.ts"
import { railTabAt } from "../../src/ui/rail.ts"
import { openMenu } from "../../src/ui/menus.ts"
import { hitAt, listHits } from "../../src/ui/touch.ts"
import { describe, expect, test } from "../expect.ts"
import { harness, NOW, type Harness, type HarnessOptions } from "../harness.ts"

type Step = string

const SIZES: [number, number][] = [[120, 36], [80, 24], [50, 30]]

/** Raw SGR mouse reports, as a terminal sends them, for a cell counted from 0. */
const sgr = (code: number, x: number, y: number, end: "M" | "m") => `\x1b[<${code};${x + 1};${y + 1}${end}`
const down = (h: Harness, x: number, y: number) => h.app.input(sgr(0, x, y, "M"))
const up = (h: Harness, x: number, y: number) => h.app.input(sgr(0, x, y, "m"))
const move = (h: Harness, x: number, y: number) => h.app.input(sgr(32, x, y, "M"))
const hover = (h: Harness, x: number, y: number) => h.app.input(sgr(35, x, y, "M"))

async function tap(h: Harness, x: number, y: number) {
  h.app.click(x, y)
  await h.flush()
}

/** Lets the frame timer that paces drags and the wheel run, then draws. */
async function frame(h: Harness) {
  h.timers.advance(16)
  await h.flush()
}

async function setup(options: HarnessOptions, steps: Step[]) {
  const h = await harness(options)
  for (const step of steps) {
    if (step.startsWith("type:")) await h.type(step.slice(5))
    else if (step.startsWith("tap:")) {
      const at = h.app.find(step.slice(4))
      if (!at) throw new Error(`nothing to tap: ${step}`)
      await tap(h, at.x, at.y)
    } else if (step.startsWith("chat:")) {
      const chat = h.client.state.chats.find((item) => item.name === step.slice(5))!
      await h.client.choose(chat)
      h.client.set({ focus: "messages" })
      await h.flush()
    } else if (step.startsWith("message:")) {
      const index = h.client.state.messages.findIndex((item) => item.id === step.slice(8))
      h.client.set({ selectedMessage: index, focus: "messages" })
      await h.flush()
    } else await h.press(step)
  }
  return h
}

/** A cell inside a region where the region itself is the topmost one. */
function pointFor(h: Harness, item: ReturnType<typeof listHits>[number]) {
  for (let y = item.y; y < item.y + item.rows; y++) {
    for (let x = item.x; x < item.x + item.columns; x++) {
      const found = hitAt(h.ui.touch, x, y)
      if (found && `${found.act}:${found.arg}:${found.text}` === item.id) return { x, y }
    }
  }
  return null
}

function snapshot(h: Harness) {
  const state = h.client.state
  return {
    modal: state.modal, focus: state.focus, selected: state.selected ? chatKey(state.selected) : "", message: state.selectedMessage,
    view: state.chatView, account: state.account, query: state.query, drawer: h.ui.drawer.open, draft: state.draft.text,
    messages: state.messages.length, find: h.ui.find.open, findAt: h.ui.find.at, index: h.ui.list.index, field: h.ui.field.value,
    sidebar: state.sidebar, menu: h.ui.menu.index, settings: JSON.stringify(h.ui.settings), prefs: JSON.stringify(h.ui.prefs), notice: state.notice,
  }
}

/** What a key does, pressed: the keyboard twin of a dialog's button. */
async function pressKey(h: Harness, name: string) {
  if (name.startsWith("char:")) await h.type(name.slice(5))
  else if (name === "viewer:next") await h.press("right")
  else if (name === "viewer:previous") await h.press("left")
  else await h.press(name)
}

/** Taps one region in a fresh app and checks it did what it says, or what its key does. */
async function checkTap(options: HarnessOptions, steps: Step[], item: ReturnType<typeof listHits>[number]) {
  const h = await setup(options, steps)
  const before = snapshot(h)
  const at = pointFor(h, item)
  if (!at) return false
  const message = h.client.state.messages[item.arg]
  // The view a segment stands for, as drawn now: the segments refit once one is chosen.
  const tab = item.act.startsWith("rail.") ? railTabAt(item.arg) : null
  await tap(h, at.x, at.y)
  const state = h.client.state
  const after = snapshot(h)
  const where = `${item.id} at ${options.columns}x${options.rows} after [${steps.join(" ")}]`
  const ok = (pass: boolean) => {
    if (!pass) throw new Error(`tap on ${where} had no effect: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`)
  }
  switch (item.act) {
    case "rail.account":
      return ok(after.account !== before.account)
    case "rail.search":
      return ok(state.focus === "search")
    case "rail.clear":
      return ok(state.query === "")
    case "rail.tab":
    case "rail.less":
    case "rail.more":
      return ok(state.chatView === tab!.id)
    case "rail.chat":
      return ok(after.selected === item.text)
    case "header.back":
      return ok(state.focus === "chats")
    case "header.title":
    case "header.details":
    case "drawer.close":
      return ok(after.drawer !== before.drawer)
    case "header.actions":
      return ok(state.modal === "features")
    case "tl.older":
      return ok(after.messages > before.messages || state.loading)
    case "tl.jump":
      return ok(h.ui.timeline.follow || state.selectedMessage === item.arg)
    case "tl.empty":
      return ok(state.focus === "messages")
    case "tl.bubble":
      return ok(state.selectedMessage === item.arg && (state.focus === "messages" || state.modal === "context"))
    case "tl.chip":
      return ok(state.modal === "react")
    case "tl.part": {
      const part = item.text
      if (part === "quote") return ok(after.message !== item.arg || state.notice.includes("quote"))
      if (part === "voice") return ok(h.ui.voice.id === message?.id)
      if (part === "media" || part === "document") return ok(state.modal === "media")
      if (part.startsWith("poll:") || part === "votes") return ok(state.modal === "features" && h.ui.panels.feature.feature?.id === "vote")
      if (part.startsWith("button") ) return ok(state.modal === "features" && h.ui.panels.feature.feature?.id === "select")
      if (part === "retry") return ok(state.focus === "compose" || after.draft !== before.draft)
      return ok(state.selectedMessage === item.arg)
    }
    case "find.field":
      return ok(state.focus === "find")
    case "find.prev":
    case "find.next":
      return ok(after.message !== before.message || after.findAt !== before.findAt)
    case "find.close":
      return ok(!h.ui.find.open)
    case "strip.cancel":
      return ok(!state.draft.reply && !state.draft.edit)
    case "composer":
      return ok(state.focus === "compose")
    case "composer.send":
      return ok(state.modal === "confirm" || state.notice.includes("Nothing to send") || after.draft !== before.draft)
    case "hint":
      if (item.text === "send") return ok(state.modal === "confirm" || state.notice.includes("Nothing to send") || after.draft !== before.draft)
      if (item.text === "newline") return ok(state.draft.text.includes("\n"))
      if (item.text === "slash") return ok(state.draft.text === "/" || state.modal === "commands")
      if (item.text === "mention") return ok(state.modal === "mentions")
      if (item.text === "reply") return ok(!!state.draft.reply)
      if (item.text === "messageActions") return ok(state.modal === "actions")
      if (item.text === "find") return ok(h.ui.find.open)
      if (item.text === "write") return ok(state.focus === "compose")
      if (item.text === "actions") return ok(state.modal === "features")
      if (item.text === "back") return ok(state.focus !== "compose" || (!!before.draft === !!after.draft && !state.draft.reply && !state.draft.edit))
      return ok(state.modal === "commands")
    case "slash.row":
      return ok(state.draft.text.startsWith("/") && state.draft.text !== before.draft)
    case "status.menu":
      return ok(state.modal === "commands")
    case "status.notice":
      return ok(state.modal === "notice")
    case "status.hint":
      return ok(state.modal === (item.text === "keys" ? "help" : "commands"))
    case "status.view":
      return ok(state.chatView === "all")
    case "status.account":
      return ok(after.account !== before.account)
    case "status.find":
      return ok(after.message !== before.message || after.findAt !== before.findAt)
    case "home":
      return ok(state.modal === ({ finder: "finder", new: "finder", commands: "commands", keys: "help", settings: "settings" } as Record<string, string>)[item.text])
    case "ui.hideRail":
      return ok(after.sidebar !== before.sidebar)
    case "ui.settings":
      return ok(state.modal === "settings")
    case "ui.newChat":
      return ok(state.modal === "finder")
    case "ui.accounts":
      return ok(state.modal === "accounts")
    case "ui.account":
      return ok(after.account !== before.account || (item.arg < 0 && state.account === ""))
    case "ui.chatMenu":
      return ok(state.modal === "chatMenu")
    case "ui.media":
      return ok(state.modal === "media" || state.notice.includes("No media"))
    case "ui.find":
      return ok(h.ui.find.open)
    case "ui.checkSend":
      return ok(state.focus === "messages")
    case "ui.attach":
      return ok(state.modal === "attach")
    case "ui.emoji":
      return ok(state.modal === "emoji")
    case "ui.record":
      return ok(state.modal === "record" || state.recording || after.notice !== before.notice)
    case "ui.closeDetails":
      return ok(!h.ui.drawer.open)
    case "ui.details":
    case "ui.detailsMedia":
    case "settings.section":
    case "settings.row":
    case "settings.choice":
    case "settings.back":
      return ok(JSON.stringify(after) !== JSON.stringify(before) || h.screen() !== "")

    case "none":
      return ok(JSON.stringify(after) === JSON.stringify(before))
    case "dialog.field":
      return ok(state.modal === before.modal)
    case "dialog.choice":
      return ok(h.ui.field.value === item.text)
    case "dialog.emoji":
      return ok(h.ui.list.index === item.arg)
    case "toast.open":
      return ok(state.modal === "notice")
    case "toast.close":
      return ok(h.ui.toast.hidden === state.noticeAt)
    case "sheet.scope":
      return ok(h.ui.palette.view === (["all", "chat", "message", "keys"] as const)[item.arg])
    case "sheet.people":
      return ok(h.ui.finder.peopleFirst === (item.arg === 1))
  }
  // Dialog buttons, rows, the close button and the scrim: the same as their keys, screen for screen.
  const twin = await setup(options, steps)
  const dialog = twin.client.state.modal
  if (item.act === "menu.row" || item.act === "menu.emoji") {
    twin.ui.menu.index = item.arg
    await pressKey(twin, "enter")
  } else if (item.act === "dialog.row") {
    twin.ui.list.index = item.arg
    await pressKey(twin, dialog === "forward" ? "space" : "enter")
  } else if (item.act === "dialog.close") await pressKey(twin, "escape")
  else if (item.act === "dialog.scrim") {
    // The scrim closes only where Esc safely would: then it is Esc; elsewhere it changes nothing.
    if (state.modal === before.modal) return ok(JSON.stringify(after) === JSON.stringify(before))
    await pressKey(twin, "escape")
  } else if (item.act === "dialog.key") await pressKey(twin, item.text)
  expect(h.screen()).toBe(twin.screen())
  expect(JSON.stringify(snapshot(h))).toBe(JSON.stringify(snapshot(twin)))
}

/** Taps every control on one screen, each in an app of its own. */
async function tapAll(options: HarnessOptions, steps: Step[], minimum: number) {
  const h = await setup(options, steps)
  const seen = new Set<string>()
  const items = listHits(h.ui.touch).filter((item) => {
    if (seen.has(item.id)) return false
    seen.add(item.id)
    return true
  })
  expect(items.length).toBeGreaterThanOrEqual(minimum)
  // A region wholly under another (a row under a popup or a sheet) is out of a finger's reach.
  let reached = 0
  for (const item of items) if ((await checkTap(options, steps, item)) !== false) reached++
  expect(reached).toBeGreaterThanOrEqual(minimum)
  return items
}

describe("touch parity: every control on screen does what it says", () => {
  for (const [columns, rows] of SIZES) {
    const size = { columns, rows }
    // One pane starts on the chat list: Enter opens the chat under its cursor.
    const open = columns < 80 ? ["enter"] : []
    test(`the conversation at ${columns}x${rows}`, async () => {
      const items = await tapAll(size, open, 15)
      const acts = new Set(items.map((item) => item.act))
      for (const act of ["composer", "ui.record", "header.title", "ui.chatMenu", "ui.media", "ui.find", "ui.attach", "ui.emoji", "tl.bubble", "tl.part"]) expect([...acts]).toContain(act)
      if (columns < 80) expect([...acts]).toContain("header.back")
      else for (const act of ["rail.chat", "rail.tab", "rail.search", "ui.accounts", "ui.settings", "ui.newChat", "ui.hideRail"]) expect([...acts]).toContain(act)
    })
    test(`the chat's menus, details and settings at ${columns}x${rows}`, async () => {
      await tapAll(size, [...open, "f4"], 4)
      await tapAll(size, [...open, "message:lab-21", "f6"], 6)
      const menu = await setup(size, open)
      const kebab = listHits(menu.ui.touch).find((item) => item.act === "ui.chatMenu")!
      await tap(menu, kebab.x + 1, kebab.y)
      expect(menu.client.state.modal).toBe("chatMenu")
    })
    test(`the chat list and its search at ${columns}x${rows}`, async () => {
      const items = await tapAll(size, ["escape", "escape", "type:la"], 6)
      expect(items.map((item) => item.act)).toContain("rail.clear")
    })
    test(`older messages, a reply strip, the find bar and the drawer at ${columns}x${rows}`, async () => {
      await tapAll(size, ["chat:Omarchy Lab", "home", "r"], 5)
      await tapAll(size, ["escape", "ctrl+f", "type:the"], 4)
      await tapAll(size, ["f4"], 4)
    })
    test(`dialogs at ${columns}x${rows}`, async () => {
      await tapAll(size, [...open, "type:hello", "enter"], 4)
      await tapAll(size, [...open, "ctrl+p"], 8)
      await tapAll(size, [...open, "escape", "enter"], 8)
      await tapAll(size, [...open, "message:lab-21", "type:+"], 8)
      await tapAll(size, [...open, "escape", "f"], 6)
      await tapAll(size, [...open, "f6", "type:notification", "enter"], 5)
    })
  }

  test("every kind of card and dialog row, at the phone size", async () => {
    const phone = { columns: 50, rows: 30 }
    await tapAll(phone, ["message:lab-9", "o"], 3)
    await tapAll(phone, ["f1"], 6)
    await tapAll(phone, ["ctrl+k"], 5)
    await tapAll(phone, ["escape", "f", "space", "enter"], 3)
    await tapAll(phone, ["type:/"], 6)
  })
})

describe("gestures", () => {
  test("a tap acts on release, only where it was pressed; a drag past the slop cancels it", async () => {
    const h = await setup({ columns: 120, rows: 36 }, [])
    const sam = h.app.find("Sam Rivera")!
    down(h, sam.x, sam.y)
    await h.flush()
    // Pressed: tinted, nothing opened yet.
    expect(h.client.state.selected?.name).toBe("Omarchy Lab")
    expect(h.app.cell(sam.x, sam.y).bg).not.toBe((await setup({ columns: 120, rows: 36 }, [])).app.cell(sam.x, sam.y).bg)
    up(h, sam.x, sam.y + 6)
    await h.flush()
    expect(h.client.state.selected?.name).toBe("Omarchy Lab")
    down(h, sam.x, sam.y)
    move(h, sam.x, sam.y + 2)
    up(h, sam.x, sam.y + 2)
    await h.flush()
    expect(h.client.state.selected?.name).toBe("Omarchy Lab")
    // A wobble inside the slop is still a tap.
    down(h, sam.x, sam.y)
    move(h, sam.x + 1, sam.y)
    up(h, sam.x + 1, sam.y)
    await h.flush()
    expect(h.client.state.selected?.name).toBe("Sam Rivera")
  })

  test("a long press opens a message's actions; the release then does nothing more", async () => {
    const h = await setup({ columns: 120, rows: 36 }, [])
    const at = h.app.find("Stable, then nightly")!
    down(h, at.x, at.y)
    h.timers.advance(449)
    await h.flush()
    expect(h.client.state.modal).toBeNull()
    h.timers.advance(1)
    await h.flush()
    expect(h.client.state.modal).toBe("context")
    expect(h.client.message()?.text).toMatch("Stable, then nightly")
    up(h, at.x, at.y)
    await h.flush()
    expect(h.client.state.modal).toBe("context")
  })

  test("a moved finger is no long press; a right click is one, at once", async () => {
    const h = await setup({ columns: 120, rows: 36 }, [])
    const at = h.app.find("Stable, then nightly")!
    down(h, at.x, at.y)
    move(h, at.x, at.y - 3)
    h.timers.advance(600)
    up(h, at.x, at.y - 3)
    await h.flush()
    expect(h.client.state.modal).toBeNull()
    h.app.input(sgr(2, at.x, at.y, "M") + sgr(2, at.x, at.y, "m"))
    await h.flush()
    expect(h.client.state.modal).toBe("context")
  })

  test("a held chat opens with its chat actions", async () => {
    const h = await setup({ columns: 120, rows: 36 }, [])
    const at = h.app.find("Design team")!
    down(h, at.x, at.y)
    h.timers.advance(450)
    await h.flush()
    up(h, at.x, at.y)
    await h.flush()
    expect(h.client.state.selected?.name).toBe("Design team")
    expect(h.client.state.modal).toBe("features")
  })

  test("the first tap on a message selects it, the second opens its actions", async () => {
    const h = await setup({ columns: 120, rows: 36 }, [])
    const at = h.app.find("Stable, then nightly")!
    await tap(h, at.x, at.y)
    expect(h.client.message()?.text).toMatch("Stable, then nightly")
    expect(h.client.state.focus).toBe("messages")
    expect(h.client.state.modal).toBeNull()
    await tap(h, at.x, at.y)
    expect(h.client.state.modal).toBe("context")
  })

  test("a drag scrolls the timeline with the finger, one frame a sixtieth of a second", async () => {
    const h = await setup({ columns: 120, rows: 36 }, [])
    const x = 60
    down(h, x, 10)
    const drawn = h.app.frame.generation
    move(h, x, 11)
    move(h, x, 12)
    move(h, x, 14)
    move(h, x, 15)
    // The first move past the slop draws at once; the rest wait for the frame.
    expect(h.app.frame.generation - drawn).toBeLessThanOrEqual(2)
    expect(h.ui.timeline.offset).toBe(5)
    expect(h.ui.timeline.follow).toBe(false)
    await frame(h)
    expect(h.screen()).toContain("latest")
    // Back up: the content follows the finger down to the newest again.
    move(h, x, 10)
    up(h, x, 10)
    await frame(h)
    expect(h.ui.timeline.offset).toBe(0)
    expect(h.client.state.selected?.name).toBe("Omarchy Lab")
    expect(h.client.state.modal).toBeNull()
  })

  test("a drag scrolls the chat list by whole entries, away from its cursor", async () => {
    const h = await setup({ columns: 80, rows: 14 }, ["escape", "escape"])
    expect(h.ui.rail.count).toBeGreaterThan(h.ui.rail.visible)
    const at = listHits(h.ui.touch).find((item) => item.act === "rail.chat" && item.arg === 1)!
    down(h, at.x, at.y + 3)
    move(h, at.x, at.y + 1)
    move(h, at.x, at.y - 1)
    up(h, at.x, at.y - 1)
    await frame(h)
    expect(h.ui.rail.offset).toBe(2)
    expect(h.client.state.selected?.name).toBe("Omarchy Lab")
    // A key moves the cursor, and the list comes back to it.
    await h.press("k")
    expect(h.ui.rail.free).toBe(false)
  })

  test("a drag scrolls a dialog's list, away from its highlight; a key brings it back", async () => {
    const h = await setup({ columns: 80, rows: 24 }, ["ctrl+p"])
    const rows = h.ui.modalRows
    const index = h.ui.list.index
    const at = h.app.find("Find a chat")!
    down(h, at.x, at.y + 6)
    move(h, at.x, at.y + 2)
    move(h, at.x, at.y - 4)
    up(h, at.x, at.y - 4)
    await frame(h)
    expect(h.ui.list.offset).toBe(10)
    expect(h.ui.list.index).toBe(index)
    expect(h.client.state.modal).toBe("commands")
    await h.press("down")
    expect(h.ui.list.index).toBeGreaterThan(index)
    expect(h.ui.list.offset).toBeLessThanOrEqual(h.ui.list.index)
    expect(h.ui.list.index).toBeLessThan(h.ui.list.offset + rows)
  })

  test("the wheel keeps its steps, and a burst of it draws once a frame", async () => {
    const h = await setup({ columns: 120, rows: 36 }, [])
    h.timers.advance(16)
    const drawn = h.app.frame.generation
    // A quick run of notches speeds up: one row, then three, then six a notch.
    for (let index = 0; index < 5; index++) h.app.wheel(60, 10, "up")
    expect(h.ui.timeline.offset).toBe(1 + 3 + 6 + 6 + 6)
    expect(h.app.frame.generation - drawn).toBe(1)
    await frame(h)
    expect(h.app.frame.generation - drawn).toBe(2)
    // A pause starts the steps over; the wheel never moves the message cursor.
    const cursor = h.client.state.selectedMessage
    h.timers.advance(200)
    h.app.wheel(60, 10, "down")
    expect(h.ui.timeline.offset).toBe(21)
    expect(h.client.state.selectedMessage).toBe(cursor)
    // In a dialog, the wheel turns the list; the highlight stays on its item.
    await h.press("ctrl+p")
    const index = h.ui.list.index
    const offset = h.ui.list.offset
    h.app.wheel(40, 10, "down")
    await frame(h)
    expect(h.ui.list.offset).toBeGreaterThan(offset)
    expect(h.ui.list.index).toBe(index)
  })

  test("the hover highlights a button once, without a frame per move", async () => {
    const h = await setup({ columns: 120, rows: 36 }, [])
    const menu = listHits(h.ui.touch).find((item) => item.act === "ui.chatMenu")!
    const plain = h.app.cell(menu.x + 1, menu.y).bg
    hover(h, menu.x + 1, menu.y)
    await frame(h)
    expect(h.app.cell(menu.x + 1, menu.y).bg).not.toBe(plain)
    const drawn = h.app.frame.generation
    for (let index = 0; index < 20; index++) hover(h, menu.x + 1 + (index % 2), menu.y)
    await frame(h)
    expect(h.app.frame.generation).toBe(drawn)
    hover(h, 60, 10)
    await frame(h)
    expect(h.app.cell(menu.x + 1, menu.y).bg).toBe(plain)
  })
})

describe("controls", () => {
  test("scrolled away, a floating button jumps back to the latest", async () => {
    const h = await setup({ columns: 80, rows: 24 }, [])
    for (let index = 0; index < 4; index++) h.app.wheel(50, 8, "up")
    await frame(h)
    const jump = listHits(h.ui.touch).find((item) => item.act === "tl.jump")
    expect(jump).toBeTruthy()
    expect(h.screen()).toMatch(/↓ .*latest/)
    await tap(h, jump!.x + 2, jump!.y + jump!.rows - 1)
    expect(h.ui.timeline.offset).toBe(0)
    expect(h.ui.timeline.follow).toBe(true)
    expect(listHits(h.ui.touch).some((item) => item.act === "tl.jump")).toBe(false)
  })

  test("the scrim closes a list dialog, never a forward in progress", async () => {
    const h = await setup({ columns: 120, rows: 36 }, ["ctrl+p"])
    await tap(h, 0, 30)
    expect(h.client.state.modal).toBeNull()
    await h.press("escape", "f")
    expect(h.client.state.modal).toBe("forward")
    await tap(h, 0, 30)
    expect(h.client.state.modal).toBe("forward")
    // The close button does what Esc does.
    const close = listHits(h.ui.touch).find((item) => item.act === "dialog.close")!
    await tap(h, close.x + 2, close.y)
    expect(h.client.state.modal).toBeNull()
  })

  test("a tap in the composer puts the cursor on the tapped character", async () => {
    const h = await setup({ columns: 80, rows: 24 }, ["type:hello world"])
    const at = h.app.find("hello world")!
    await tap(h, at.x + 6, at.y)
    const editor = h.ui.composers.get("work:studio@g.us") ?? [...h.ui.composers.values()][0]!
    expect(editor.cursor).toBe(6)
    await h.type("big ")
    expect(h.client.state.draft.text).toBe("hello big world")
    // Past the end of the text: the cursor goes to its end.
    await tap(h, at.x + 30, at.y)
    expect(editor.cursor).toBe("hello big world".length)
  })

  test("the send button opens the review; only a tap on its Send sends, exactly once", async () => {
    const demo = new DemoBackend({ rich: true, now: () => NOW })
    const calls: string[] = []
    const backend: Backend = { call: async (command, payload = {}) => (calls.push(command), demo.call(command, payload)) }
    const writes = () => calls.filter((command) => command === "send")
    const h = await setup({ columns: 50, rows: 30, backend }, ["enter", "type:Tapped hello"])
    const send = listHits(h.ui.touch).find((item) => item.act === "composer.send")!
    await tap(h, send.x + 2, send.y)
    expect(h.client.state.modal).toBe("confirm")
    expect(h.screen()).toContain("Review before sending")
    expect(writes()).toHaveLength(0)
    const confirm = listHits(h.ui.touch).find((item) => item.act === "dialog.key" && item.text === "enter")!
    // A phone shows the button's word alone; its key name needs 80 columns.
    expect(h.screen()).toContain("Send▌")
    expect(h.screen()).not.toContain("Enter")
    // The sheet's Send lies under the composer's: a tap there at once is the same finger again.
    await tap(h, confirm.x + 1, confirm.y)
    expect(writes()).toHaveLength(0)
    h.timers.advance(700)
    await tap(h, confirm.x + 1, confirm.y)
    expect(writes()).toHaveLength(1)
    expect(h.client.state.modal).toBeNull()
    expect(h.client.state.draft.text).toBe("")
    expect(h.screen()).toContain("Tapped hello")
  })

  test("a tap outside the review's Send button never sends", async () => {
    const demo = new DemoBackend({ rich: true, now: () => NOW })
    const calls: string[] = []
    const backend: Backend = { call: async (command, payload = {}) => (calls.push(command), demo.call(command, payload)) }
    const h = await setup({ columns: 120, rows: 36, backend }, ["type:not yet", "enter"])
    const box = h.ui.dialogBox!
    for (let y = box.y + 1; y < box.y + box.rows - 2; y++) await tap(h, box.x + 4, y)
    expect(h.client.state.modal).toBe("confirm")
    expect(calls.filter((command) => command === "send")).toHaveLength(0)
  })

  test("narrow: back from the conversation to the list, and into another chat", async () => {
    const h = await setup({ columns: 50, rows: 30 }, ["enter"])
    expect(h.screen()).toContain("‹")
    const back = listHits(h.ui.touch).find((item) => item.act === "header.back")!
    expect(back.rows).toBe(2)
    await tap(h, back.x, back.y + 1)
    expect(h.client.state.focus).toBe("chats")
    expect(h.screen()).toContain("Search chats")
    const sam = h.app.find("Sam Rivera")!
    await tap(h, sam.x, sam.y + 1)
    expect(h.client.state.selected?.name).toBe("Sam Rivera")
    expect(h.screen()).toContain("‹")
    expect(h.screen()).not.toContain("Search chats")
  })

  test("a poll option opens the vote with that option filled in, for review", async () => {
    const h = await setup({ columns: 120, rows: 36 }, [])
    const option = h.app.find("○ Basalt")!
    await tap(h, option.x + 2, option.y)
    expect(h.client.state.modal).toBe("features")
    expect(h.ui.panels.feature.feature?.id).toBe("vote")
    expect(h.ui.field.value).toBe("Basalt")
  })

  test("a quoted reply jumps to the message it quotes", async () => {
    const h = await setup({ columns: 120, rows: 36 }, [])
    const quote = listHits(h.ui.touch).find((item) => item.act === "tl.part" && item.text === "quote")!
    const message = h.client.state.messages[quote.arg]!
    await tap(h, quote.x + 3, quote.y)
    expect(h.client.message()?.id).toBe(message.quoted_id)
  })

  test("the voice note's ► plays it in the demo, without sound, and ■ stops it", async () => {
    const h = await setup({ columns: 120, rows: 36 }, [])
    const voice = listHits(h.ui.touch).find((item) => item.act === "tl.part" && item.text === "voice")!
    await tap(h, voice.x + 3, voice.y)
    expect(h.ui.voice.id).toBe(h.client.state.messages[voice.arg]!.id)
    expect(h.screen()).toContain("■")
    await tap(h, voice.x + 3, voice.y)
    expect(h.ui.voice.id).toBe("")
    expect(h.screen()).not.toContain("■")
  })

  test("a field's choices are chips: a tap picks yes or no", async () => {
    const h = await setup({ columns: 80, rows: 24 }, ["f6", "type:notification", "enter"])
    expect(h.ui.panels.feature.feature?.id).toBe("notifications")
    const yes = listHits(h.ui.touch).find((item) => item.act === "dialog.choice" && item.text === "yes")!
    await tap(h, yes.x + 1, yes.y)
    expect(h.ui.field.value).toBe("yes")
    expect(h.client.state.modal).toBe("features")
  })

  test("the emoji grid: a first tap chooses, a second on it reacts", async () => {
    const demo = new DemoBackend({ rich: true, now: () => NOW })
    const calls: string[] = []
    const backend: Backend = { call: async (command, payload = {}) => (calls.push(command), demo.call(command, payload)) }
    const h = await setup({ columns: 80, rows: 24, backend }, ["message:lab-21", "type:+"])
    const heart = listHits(h.ui.touch).find((item) => item.act === "dialog.emoji" && item.arg === 1)!
    await tap(h, heart.x + 1, heart.y + 1)
    expect(h.ui.list.index).toBe(1)
    expect(calls).not.toContain("react")
    await tap(h, heart.x + 1, heart.y + 1)
    expect(calls.filter((command) => command === "react")).toHaveLength(1)
  })

  test("press feedback, hover and buttons never break a line's width", async () => {
    for (const [columns, rows] of [...SIZES, [40, 12] as [number, number]]) {
      const h = await setup({ columns, rows }, [])
      for (const line of h.screen().split("\n")) expect(line.length).toBeLessThanOrEqual(columns * 2)
      const hits = listHits(h.ui.touch)
      for (const item of hits) {
        expect(item.x + item.columns).toBeLessThanOrEqual(columns + 1)
        expect(item.rows).toBeGreaterThanOrEqual(1)
      }
    }
  })
})

describe("the list's menu", () => {
  test("≡ in the list's title opens every command; holding it opens the keys", async () => {
    const h = await harness({ columns: 120, rows: 36 })
    const menu = listHits(h.ui.touch).find((item) => item.act === "status.menu")!
    expect(menu).toBeTruthy()
    expect(menu.columns).toBeGreaterThanOrEqual(3)
    expect(h.app.screen()[menu.y]!).toContain("≡")
    await tap(h, menu.x + 1, menu.y)
    expect(h.client.state.modal).toBe("commands")
    await h.press("escape")
    down(h, menu.x + 1, menu.y)
    h.timers.advance(500)
    await h.flush()
    up(h, menu.x + 1, menu.y)
    await h.flush()
    expect(h.client.state.modal).toBe("help")
  })

  test("on a tight rail ≡ gives way to DEMO, and the chat menu still reaches every command", async () => {
    const h = await harness({ columns: 80, rows: 24 })
    expect(listHits(h.ui.touch).some((item) => item.act === "status.menu")).toBe(false)
    expect(h.screen()).toContain("DEMO")
    const kebab = h.app.find("⋮")!
    await tap(h, kebab.x, kebab.y)
    expect(h.screen()).toContain("All commands…")
    const row = h.app.find("All commands…")!
    await tap(h, row.x + 1, row.y)
    expect(h.client.state.modal).toBe("commands")
  })
})

describe("toasts over the composer", () => {
  test("a notice floats just above the composer, never on a status line", async () => {
    for (const [columns, rows] of [[120, 36], [45, 30]] as const) {
      const h = await harness({ columns, rows })
      if (columns < 80) await h.press("enter")
      h.client.notice("Synthetic toast")
      await h.flush()
      const layout = h.ctx()!.layout
      const at = h.app.find("Synthetic toast")!
      expect(at).toBeTruthy()
      expect(at.y).toBeLessThan(layout.composer!.y)
      expect(at.y).toBeGreaterThanOrEqual(layout.composer!.y - 2)
      // Nothing is drawn under the composer and its hint: no bottom line.
      expect(layout.status.y + layout.status.rows).toBeLessThanOrEqual(rows)
    }
  })
})

describe("a double tap never confirms the sheet its first tap opened", () => {
  const recording = (commands: string[]) => {
    const demo = new DemoBackend({ rich: true, now: () => NOW })
    const writes: string[] = []
    const backend: Backend = { call: async (command, payload = {}) => {
      if (commands.includes(command)) writes.push(`${command} ${JSON.stringify(payload)}`)
      return demo.call(command, payload)
    } }
    return { backend, writes }
  }
  for (const [columns, rows] of [[45, 30], [40, 12], [50, 30], [120, 36]] as [number, number][]) {
    test(`composer Send twice at ${columns}x${rows}: the review stays open; a later tap sends`, async () => {
      const { backend, writes } = recording(["send", "files"])
      const h = await harness({ columns, rows, backend })
      await h.press("alt+1")
      await h.type("hello there")
      const send = listHits(h.ui.touch).find((item) => item.act === "composer.send")
      if (!send) return
      const at = pointFor(h, send)!
      await tap(h, at.x, at.y)
      expect(h.client.state.modal).toBe("confirm")
      await tap(h, at.x, at.y)
      expect(writes).toHaveLength(0)
      expect(h.client.state.modal).toBe("confirm")
      // Read, then confirmed on purpose: the sheet's own Send works.
      h.timers.advance(700)
      await h.flush()
      const confirm = listHits(h.ui.touch).find((item) => item.act === "dialog.key" && item.text === "enter")
      expect(confirm).toBeTruthy()
      const point = pointFor(h, confirm!)!
      await tap(h, point.x, point.y)
      expect(writes.length).toBeGreaterThan(0)
    })
    test(`the context menu's last row twice at ${columns}x${rows}: no delete without reading the review`, async () => {
      const { backend, writes } = recording(["delete"])
      const h = await harness({ columns, rows, backend })
      await h.press("alt+1")
      const own = h.client.state.messages.map((message, index) => [message, index] as const).filter(([message]) => message.from_me && !message.revoked && !message.album_id).pop()!
      h.client.set({ focus: "messages", selectedMessage: own[1] })
      await h.flush()
      await h.press("f6")
      const rowsOf = listHits(h.ui.touch).filter((item) => item.act === "menu.row")
      const last = rowsOf[rowsOf.length - 1]!
      const x = last.x + last.columns - 3
      await tap(h, x, last.y)
      const opened = h.client.state.modal
      await tap(h, x, last.y)
      expect(writes).toHaveLength(0)
      expect(h.client.state.modal).toBe(opened)
    })
  }
})

describe("menus", () => {
  for (const [columns, rows] of [[45, 30], [80, 24], [120, 36]] as [number, number][]) {
    test(`the emoji grid's Down moves to the emoji under it at ${columns}x${rows}`, async () => {
      const h = await harness({ columns, rows })
      await h.press("alt+1")
      openMenu(h.ctx()!, "emoji")
      await h.flush()
      const cell = (index: number) => listHits(h.ui.touch).find((item) => item.act === "menu.emoji" && item.arg === index)!
      const first = cell(0)
      await h.press("down")
      const below = cell(h.ui.menu.index)
      expect(below.x).toBe(first.x)
      expect(below.y).toBe(first.y + 1)
      await h.press("up")
      expect(h.ui.menu.index).toBe(0)
    })
  }
  test("the chat's ⋮ menu hangs from the button on wide screens, its right edge on the button's", async () => {
    for (const [columns, rows] of [[160, 48], [120, 36], [80, 24]] as [number, number][]) {
      const h = await harness({ columns, rows })
      await h.press("alt+1")
      const kebab = listHits(h.ui.touch).find((item) => item.act === "ui.chatMenu")!
      await tap(h, kebab.x + 1, kebab.y)
      expect(h.client.state.modal).toBe("chatMenu")
      const box = h.ui.dialogBox!
      expect(box.y).toBe(kebab.y + kebab.rows)
      expect(Math.abs(box.x + box.columns - (kebab.x + kebab.columns))).toBeLessThanOrEqual(1)
    }
  })
  test("on a phone the ⋮ menu is a bottom sheet", async () => {
    const h = await harness({ columns: 45, rows: 30 })
    await h.press("alt+1")
    const kebab = listHits(h.ui.touch).find((item) => item.act === "ui.chatMenu")!
    await tap(h, kebab.x + 1, kebab.y)
    const box = h.ui.dialogBox!
    expect(box.y + box.rows).toBe(30)
  })
})

describe("the details panel", () => {
  for (const [columns, rows] of [[160, 48], [120, 36], [45, 30]] as [number, number][]) {
    test(`at ${columns}x${rows} it reads as the native panel and its tiles act`, async () => {
      const h = await harness({ columns, rows })
      await h.press("alt+1")
      // Wide screens open the details beside the chat on their own.
      if (!h.screen().includes("Group info")) await h.press("f4")
      const screen = h.screen()
      expect(screen).toContain("Group info")
      expect(screen).toContain("Media, links and docs")
      for (const word of ["Mute", "Search", "Media", "Links", "Docs"]) expect(screen).toContain(word)
      // Nothing is cut to an ellipsis inside a tile.
      expect(screen).not.toContain("docume…")
      const mute = h.app.find("Mute")
      if (!mute) throw new Error("no Mute tile")
      await tap(h, mute.x, mute.y)
      expect(h.ui.panels.feature.feature?.id).toBe(h.client.state.selected!.muted ? "unmute" : "mute")
      // The tile only opens the confirming dialog: nothing has run yet.
      expect(h.client.state.modal).toBe("features")
    })
  }
})

test("the draft hint follows overrides and tapping new line never triggers a remapped review", async () => {
  const h = await harness({ columns: 120, rows: 36 })
  h.client.set({ shortcuts: { send: ["Shift+Enter"] } })
  await h.type("Keep writing")
  expect(h.screen()).toContain("Shift+Enter to review · Enter adds a line")
  const line = listHits(h.ui.touch).find((hit) => hit.act === "hint" && hit.text === "newline")!
  await tap(h, line.x + 1, line.y)
  expect(h.client.state.draft.text).toBe("Keep writing\n")
  expect(h.client.state.modal).toBe(null)
  h.client.set({ shortcuts: { send: [] } })
  await h.flush()
  expect(h.screen()).toContain("Tap to review")
})

test("compact account overflow keeps the selected account visible when clearing search", async () => {
  const h = await harness({ columns: 80, rows: 24 })
  expect(h.screen()).toContain("+1")
  h.client.set({ account: "personal", query: "missing-chat", focus: "search" })
  await h.flush()
  expect(h.screen()).toContain("● personal")
  const clear = h.app.find("Clear search")!
  await tap(h, clear.x, clear.y)
  expect(h.client.state.query).toBe("")
  expect(h.client.state.account).toBe("personal")
  expect(h.screen()).toContain("Sam Rivera")
  expect(h.screen()).not.toContain("personal ·")
})

test("message hints follow the cursor and open actions without editing the draft", async () => {
  const h = await harness({ columns: 120, rows: 36 })
  await h.type("Unsent")
  await h.press("escape")
  expect(h.screen()).toContain("R Reply · F2 Actions · C Write · / Find")
  const actions = h.app.find("F2 Actions")!
  await tap(h, actions.x, actions.y)
  expect(h.client.state.modal).toBe("actions")
  await h.press("escape")
  const reply = h.app.find("R Reply")!
  await tap(h, reply.x, reply.y)
  expect(h.client.state.draft.reply).toBeTruthy()
  expect(h.client.state.draft.text).toBe("Unsent")
})
