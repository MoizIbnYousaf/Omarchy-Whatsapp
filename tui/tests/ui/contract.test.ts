// The shared design contract: breakpoints, spacing, motion helpers, the new
// tokens and glyphs, the registries, the image hooks and the glass
// primitives. Other packages build on exactly these; nothing here changes
// what the existing screens show.
import { createSpring, createTransition, widthOf, type Rect } from "tui"
import { expect, test } from "../expect.ts"
import { harness } from "../harness.ts"
import type { Message } from "../../src/core/model.ts"
import { accountColor, contrast, draftColor, fallback, personColor, toHsl } from "../../src/core/theme.ts"
import { contentLines } from "../../src/ui/cards.ts"
import type { Ctx } from "../../src/ui/ctx.ts"
import { DIALOGS, registerDialog } from "../../src/ui/dialogs.ts"
import { markMatches } from "../../src/ui/find.ts"
import { buttons, capsule, capsuleWidth, field, glassBand, segmented, toggle } from "../../src/ui/glass.ts"
import { glyphsFor, type Glyphs } from "../../src/ui/glyphs.ts"
import { imageBox, imageMode } from "../../src/ui/images.ts"
import { computeLayout } from "../../src/ui/layout.ts"
import { bubbleMax, durationFor, move, MOTION, onePane, pace, play, quantize, spaceOf, tierOf } from "../../src/ui/look.ts"
import { onAct, run } from "../../src/ui/pointer.ts"
import { cellSize, createUi, prefsFrom, type Timers } from "../../src/ui/state.ts"
import { timelineView } from "../../src/ui/timeline.ts"
import { BG, SURFACES, TONE, TONES } from "../../src/ui/tokens.ts"
import { listHits, type Hit } from "../../src/ui/touch.ts"

test("tiers: every breakpoint lands where the design says", () => {
  const cases: [number, string][] = [[40, "tiny"], [49, "tiny"], [50, "mobile"], [59, "mobile"], [60, "narrow"], [79, "narrow"], [80, "compact"], [111, "compact"], [112, "desktop"], [159, "desktop"], [160, "wide"], [240, "wide"]]
  for (const [columns, tier] of cases) expect(tierOf(columns)).toBe(tier)
  expect(onePane("tiny") && onePane("mobile") && onePane("narrow")).toBe(true)
  expect(onePane("compact") || onePane("desktop") || onePane("wide")).toBe(false)
})

test("space: insets, gaps and header rows by size and density", () => {
  expect(spaceOf(45, 30)).toMatchObject({ inset: 1, margin: 1, pad: 1, runGap: 1, entryGap: 1, headerRows: 2, edge: true, touchRows: 2, readingMax: 120 })
  expect(spaceOf(45, 20)).toMatchObject({ inset: 1, entryGap: 0, headerRows: 1, edge: false, touchRows: 1 })
  expect(spaceOf(120, 40)).toMatchObject({ inset: 2, margin: 2, entryGap: 1, headerRows: 2, touchRows: 1 })
  expect(spaceOf(120, 40, "compact").entryGap).toBe(0)
  expect(spaceOf(120, 25).entryGap).toBe(0)
  // The same screen asked twice is the same object: nothing allocated per frame.
  expect(spaceOf(100, 30)).toBe(spaceOf(100, 30))
})

test("bubble widths: phone screens use most of the width, wide ones cap the reading column", () => {
  expect(bubbleMax(45, "tiny", 0)).toBe(Math.floor(41 * 0.92) - 2)
  expect(bubbleMax(10, "tiny", 0)).toBe(12)
  expect(bubbleMax(80, "compact", 3)).toBe(Math.floor(77 * 0.76))
  expect(bubbleMax(200, "wide", 0)).toBe(72)
})

test("motion: springs and transitions jump to their end under reduced motion", () => {
  const reduced = createUi(prefsFrom({ OMAWHATSAPP_REDUCE_MOTION: "1" }))
  const moving = createUi(prefsFrom({}))
  const spring = createSpring(0, MOTION.sheet)
  move(reduced, spring, 1)
  expect(spring.value).toBe(1)
  expect(spring.moving).toBe(false)
  const live = createSpring(0, MOTION.sheet)
  move(moving, live, 1)
  expect(live.target).toBe(1)
  expect(live.value).toBe(0)
  const fade = createTransition(0, { duration: MOTION.veil })
  play(reduced, fade, 0, 1)
  expect(fade.value).toBe(1)
  const veil = createTransition(1, { duration: MOTION.veil })
  play(moving, veil, 0, 1)
  expect(veil.value).toBe(0)
  expect(veil.target).toBe(1)
  expect(quantize(0.06)).toBe(0)
  expect(quantize(0.07)).toBe(0.125)
  expect(quantize(0.5)).toBe(0.5)
  expect(quantize(2)).toBe(1)
  const rex = createUi(prefsFrom({ TERM_PROGRAM: "rex" }))
  expect(durationFor(rex, 180, "mobile")).toBe(120)
  expect(durationFor(rex, 180, "desktop")).toBe(180)
  expect(durationFor(moving, 180, "mobile")).toBe(180)
  expect(durationFor(reduced, 180, "mobile")).toBe(0)
})

test("pace: one redraw per glyph step through the timers, never frame.animate", () => {
  let now = 1_000_000
  const queue: { at: number; callback: () => void }[] = []
  const timers: Timers = { now: () => now, setTimeout: (callback, ms) => queue.push({ at: now + ms, callback }), clearTimeout: () => {} }
  const ui = createUi(prefsFrom({}), timers)
  let redraws = 0
  let animates = 0
  const ctx = { ui, now, redraw: () => redraws++, frame: { animate: () => animates++ } } as unknown as Ctx
  expect(pace(ctx, 400)).toBe(Math.floor(now / 400))
  pace(ctx, 400)
  pace(ctx, 400)
  expect(queue).toHaveLength(1)
  expect(queue[0]!.at).toBe((Math.floor(now / 400) + 1) * 400)
  // Another period paces on its own.
  pace(ctx, 120)
  expect(queue).toHaveLength(2)
  now = queue[0]!.at
  queue.shift()!.callback()
  expect(redraws).toBe(1)
  ;(ctx as { now: number }).now = now
  pace(ctx, 400)
  expect(queue).toHaveLength(2)
  expect(animates).toBe(0)
})

test("prefs: images, avatars, cell size, density, glass, theme and Rex from the environment", () => {
  const base = prefsFrom({})
  expect(base).toMatchObject({ images: "auto", avatars: true, cell: { w: 8, h: 16 }, density: "comfortable", glass: true, theme: "auto", rex: false })
  expect(prefsFrom({ OMAWHATSAPP_PREVIEWS: "0" }).images).toBe("off")
  expect(prefsFrom({ OMAWHATSAPP_IMAGES: "kitty", OMAWHATSAPP_PREVIEWS: "0" }).images).toBe("kitty")
  expect(prefsFrom({ OMAWHATSAPP_IMAGES: "blocks" }).images).toBe("blocks")
  expect(prefsFrom({ OMAWHATSAPP_IMAGES: "sideways" }).images).toBe("auto")
  expect(prefsFrom({ OMAWHATSAPP_AVATARS: "0", OMAWHATSAPP_DENSITY: "compact", OMAWHATSAPP_GLASS: "0", OMAWHATSAPP_THEME: "terminal", TERM: "xterm-rex" })).toMatchObject({ avatars: false, density: "compact", glass: false, theme: "terminal", rex: true })
  expect(cellSize("10x22")).toEqual({ w: 10, h: 22 })
  for (const bad of ["", "8", "0x16", "8x0", "9999x16", "8x16x2", "-8x16", " 8x16"]) expect(cellSize(bad)).toEqual({ w: 8, h: 16 })
  const ui = createUi(base)
  expect(ui.sheet.kind).toBe("")
  expect(ui.toast.hidden).toBe(0)
  expect(ui.glide.tabs.value).toBe(0)
  expect(ui.viewer.index).toBe(-1)
  expect(ui.settings).toEqual({ section: 0, row: 0, pushed: false })
  expect(ui.details).toEqual({ auto: false, dismissed: false })
})

test("tokens: the new slots fit the style table, glass lifts off the app, accounts rotate", async () => {
  expect(TONE.sender).toBe(20)
  expect(TONE.sender + 12).toBeLessThanOrEqual(TONES)
  expect(BG.accentFill).toBeLessThan(SURFACES)
  const h = await harness({ columns: 80, rows: 24 })
  const s = h.ctx()!.s
  expect(s.accountTone(0)).toBe(TONE.account)
  expect(s.accountTone(7)).toBe(TONE.account + 1)
  expect(s.accountTone(-1)).toBe(TONE.account + 5)
  expect(s.bgOf(BG.accentFill)).toBe(s.tokens.accent)
  expect(s.bgOf(BG.glass)).not.toBe(s.tokens.bg)
  expect(s.bgOf(BG.sheet)).not.toBe(s.bgOf(BG.glass))
  expect(s.bgOf(BG.toast)).toBe(s.bgOf(BG.sheet))
  // Every new slot interns a style of its own, distinct from the app's.
  const app = s.style(BG.app, TONE.fg)
  for (let surface = BG.glass; surface <= BG.accentFill; surface++) expect(s.style(surface, TONE.fg)).not.toBe(app)
  for (let tone = TONE.tertiary; tone <= TONE.account + 5; tone++) expect(s.style(BG.app, tone)).not.toBe(app)
  // Tint.js: the first account is the accent; people and drafts keep their contrast on a dark app.
  expect(accountColor(0, fallback.accent)).toBe(fallback.accent)
  expect(accountColor(1, fallback.accent)).not.toBe(fallback.accent)
  expect(contrast(personColor("sam@s.whatsapp.net", fallback.accent), fallback.bg)).toBeGreaterThan(3)
  expect(Math.abs(toHsl(draftColor(fallback.accent)).h - 0.11)).toBeLessThan(0.02)
  expect(toHsl("#808080").h).toBe(-1)
})

const NEW_GLYPHS = ["capTopLeft", "capTopRight", "capBottomLeft", "capBottomRight", "grabber", "newChat", "settings", "hide", "kebab", "media", "emoji", "mic", "switchOn", "switchOff", "radioOn", "radioOff", "prev", "next", "zoomIn", "zoomOut", "save", "download", "imageTile"] as const

test("glyphs: every set has the new symbols; Unicode icons are one cell and never emoji", () => {
  for (const set of ["unicode", "nerd", "ascii"] as const) {
    const g: Glyphs = glyphsFor(set)
    for (const name of NEW_GLYPHS) expect(g[name].length).toBeGreaterThan(0)
  }
  const unicode = glyphsFor("unicode")
  const icons = ["capTopLeft", "capTopRight", "capBottomLeft", "capBottomRight", "newChat", "settings", "hide", "kebab", "media", "emoji", "mic", "radioOn", "radioOff", "prev", "next", "zoomIn", "zoomOut", "save", "download", "imageTile"] as const
  for (const name of icons) {
    expect(widthOf(unicode[name])).toBe(1)
    expect(/\p{Extended_Pictographic}/u.test(unicode[name])).toBe(false)
  }
  for (const name of NEW_GLYPHS) expect(/^[\x20-\x7e]+$/.test(glyphsFor("ascii")[name])).toBe(true)
})

test("registries: a module's tap actions and dialogs, by prefix and kind", async () => {
  const seen: string[] = []
  onAct("ui.contract", (_ctx, item, gesture) => seen.push(`${item.act}:${item.arg}:${gesture}`))
  const item: Hit = { x: 0, y: 0, columns: 3, rows: 1, act: "ui.contract.poke", arg: 7, arg2: 0, text: "", flags: 0 }
  run({ client: { state: {} }, ui: {} } as unknown as Ctx, item, "long", 0, 0)
  expect(seen).toEqual(["ui.contract.poke:7:long"])
  // A registered dialog opens as a sheet over the screen; a tap on its scrim closes it.
  const drawn: Rect[] = []
  registerDialog("emoji", {
    title: "Contract",
    columns: 40,
    rows: 8,
    draw: (ctx, rect) => {
      drawn.push(rect)
      buttons(ctx, { x: rect.x, y: rect.y + rect.rows - 1, columns: rect.columns, rows: 1 }, [{ label: "Edit", act: "ui.edit" }, { label: "Send", act: "ui.send", primary: true }], "right")
    },
    keys: (ctx, key) => {
      if (key.name === "escape") ctx.client.closeModal()
      return true
    },
  })
  try {
    const h = await harness({ columns: 100, rows: 30 })
    h.client.openModal("emoji")
    await h.flush()
    expect(h.screen()).toContain("Contract")
    expect(drawn.length).toBeGreaterThan(0)
    const hits = listHits(h.ui.touch)
    const edit = hits.find((entry) => entry.act === "ui.edit")!
    const send = hits.find((entry) => entry.act === "ui.send")!
    expect(send.x).toBeGreaterThanOrEqual(edit.x + edit.columns + 2)
    expect(h.screen()).toContain("Send")
    h.app.click(1, 1)
    await h.flush()
    expect(h.client.state.modal).toBeNull()
  } finally {
    delete DIALOGS.emoji
  }
})

test("openMedia: a tap on an attachment opens it for that message", async () => {
  const h = await harness({ columns: 120, rows: 36 })
  const ctx = h.ctx()!
  const index = h.client.state.messages.findIndex((message) => !!message.media_type)
  expect(index).toBeGreaterThanOrEqual(0)
  const { openMedia } = await import("../../src/ui/commands.ts")
  openMedia(ctx, index)
  await h.flush()
  expect(h.client.state.modal).toBe("media")
  expect(h.client.state.selectedMessage).toBe(index)
})

test("layout: the toast has a rect at every size", () => {
  const base = { sidebar: true, narrowPane: "rail" as const, drawer: 0, chat: true, composerLines: 1, composerMax: 0, strip: false }
  for (const [columns, rows] of [[30, 10], [45, 30], [120, 40]] as const) {
    const layout = computeLayout({ ...base, columns, rows })
    expect(layout.toast.columns).toBeGreaterThan(0)
    expect(layout.toast.x + layout.toast.columns).toBeLessThanOrEqual(columns)
    expect(layout.toast.y + layout.toast.rows).toBeLessThanOrEqual(rows)
  }
})

test("images: image rows appear only where a box is laid out, never while images are off", () => {
  expect(imageMode({ TERM: "xterm-kitty", COLORTERM: "truecolor" }, "truecolor", prefsFrom({ OMAWHATSAPP_IMAGES: "off" }))).toBe("off")
  const photo: Message = { id: "p1", text: "Sunset", sender: "Sam", timestamp: 1_800_000_000, from_me: false, media_type: "image", mime_type: "image/jpeg", filename: "sunset.jpg" }
  expect(imageBox(photo, null, 40, 30, "off")).toBeNull()
  const box = imageBox(photo, null, 40, 30, "kitty")!
  const g = glyphsFor("unicode")
  const options = { columns: 80, group: false, g, timeFormat: "HH:mm", unreadAnchor: "", unread: 0, now: new Date(1_800_000_000_000), senders: 8 }
  const off = timelineView([photo], { ...options, imageMode: "off" })
  expect(off.blocks[0]!.rows.some((row) => row.kind === "image")).toBe(false)
  const kitty = timelineView([photo], { ...options, imageMode: "kitty", timelineRows: 30 })
  expect(kitty.blocks[0]!.rows.filter((row) => row.kind === "image")).toHaveLength(box.rows)
  // A drawn picture replaces the label line; the caption stays.
  const tone = () => TONE.sender
  const labelled = contentLines(photo, g, 40, null, tone)
  const imaged = contentLines(photo, g, 40, null, tone, "", true)
  expect(labelled.map((line) => line.segs.map((seg) => seg.text).join(""))).toContain("Sunset")
  expect(imaged).toHaveLength(labelled.length - 1)
  expect(imaged.map((line) => line.segs.map((seg) => seg.text).join("")).join("|")).toBe("Sunset")
  expect(contentLines({ ...photo, text: "" }, g, 40, null, tone, "", true)).toHaveLength(0)
})

test("find: matches split out of a row in the match style, from its new home", () => {
  const out = markMatches([{ text: "Hello world", tone: TONE.fg, flags: 0 }], "world", false)
  expect(out.map((seg) => seg.text)).toEqual(["Hello ", "world"])
  expect(out[1]!.bg).toBe(BG.match)
})

test("glass primitives: capsules, a field that scrolls by columns, a toggle, segments, a band", async () => {
  const h = await harness({ columns: 100, rows: 30 })
  registerDialog("details", {
    title: "Primitives",
    columns: 60,
    rows: 10,
    draw: (ctx, rect) => {
      const row = (n: number) => ({ x: rect.x, y: rect.y + n, columns: rect.columns, rows: 1 })
      const end = capsule(ctx, rect.x, rect.y, "Chip", { fill: BG.chip, tone: TONE.fg, on: BG.dialog }, rect)
      expect(end - rect.x).toBe(capsuleWidth("Chip"))
      toggle(ctx, end + 2, rect.y, true, "settings.toggle", 3)
      field(ctx, { x: rect.x, y: rect.y + 1, columns: 12, rows: 1 }, "日本語のテキスト", 8, "Search", "⌕", true, "dialog.field")
      segmented(ctx, row(2), [{ label: "All" }, { label: "Unread", count: 3 }, { label: "Groups" }], 1, "ui.segment", ctx.ui.glide.tabs)
      glassBand(ctx, { x: rect.x, y: rect.y + 4, columns: rect.columns, rows: 2 }, "bottom")
    },
    keys: () => true,
  })
  try {
    h.client.openModal("details")
    await h.flush()
    const screen = h.screen()
    expect(screen).toContain("▐Chip▌")
    expect(screen).toContain("Unread 3")
    const hits = listHits(h.ui.touch)
    const toggleHit = hits.find((entry) => entry.act === "settings.toggle")!
    expect(toggleHit.columns).toBeGreaterThanOrEqual(3)
    expect(toggleHit.arg).toBe(3)
    expect(hits.filter((entry) => entry.act === "ui.segment").map((entry) => entry.arg)).toEqual([0, 1, 2])
    const fieldHit = h.ui.touch.hits.slice(0, h.ui.touch.count).find((entry) => entry.act === "dialog.field")!
    // Sixteen columns of wide characters before the cursor in eight of room: it scrolled nine,
    // and the character the scroll's edge cuts through is left out, never drawn in half.
    expect(fieldHit.arg2).toBe(9)
    const cursor = h.app.frame.cursor!
    expect(cursor.x).toBe(fieldHit.x + 10)
    const fieldRow = h.app.screen()[cursor.y]!
    expect(fieldRow).toContain(" キスト")
    expect(fieldRow).not.toContain("テ")
  } finally {
    delete DIALOGS.details
  }
})
