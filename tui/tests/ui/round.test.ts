// Round corners in kitty mode: small images at a bubble's corners and a capsule's ends, and a
// poll's bars, in the shape's own colours. Checked as the bytes a kitty terminal would get and
// the cells that place them. Synthetic demo only.
import { fallback } from "../../src/core/theme.ts"
import { imagesFarewell, toggleImages } from "../../src/ui/images.ts"
import { BOTH, drawRoundRgb, LEFT, roundStats } from "../../src/ui/round.ts"
import { describe, expect, test } from "../expect.ts"
import { harness, type Harness, type HarnessOptions } from "../harness.ts"

const PLACEHOLDER = "\u{10EEEE}"
const KITTY = { OMAWHATSAPP_IMAGES: "kitty" }

async function settle(h: Harness, rounds = 4) {
  for (let round = 0; round < rounds; round++) {
    h.timers.advance(200)
    h.app.advance(200)
    await h.flush()
  }
}

async function open(chat: string, options: HarnessOptions = {}) {
  const h = await harness({ columns: 120, rows: 36, graphics: true, ...options, env: { ...KITTY, ...options.env } })
  await h.press(chat)
  await settle(h)
  return h
}

interface Sent {
  width: number
  height: number
  pixels: Uint8Array
}

/** The images in what the terminal was sent, by id. */
function sentImages(bytes: string) {
  const images = new Map<number, Sent>()
  const body: string[] = []
  let id = 0
  for (const match of bytes.matchAll(/\x1b_G([^;\x1b]*);?([^\x1b]*)\x1b\\/g)) {
    const keys = new Map(match[1]!.split(",").map((pair) => pair.split("=") as [string, string]))
    if (keys.get("a") === "t") {
      id = Number(keys.get("i"))
      images.set(id, { width: Number(keys.get("s")), height: Number(keys.get("v")), pixels: new Uint8Array(0) })
      body.length = 0
    }
    if (keys.get("a") === "t" || !keys.has("a")) {
      body.push(match[2]!)
      images.get(id)!.pixels = Buffer.from(body.join(""), "base64")
    }
  }
  return images
}

const deletedIds = (bytes: string) => new Set(Array.from(bytes.matchAll(/a=d,d=I,i=(\d+)/g), (match) => Number(match[1])))

/** The id of the corner image at (x, y), or 0. */
function cornerAt(h: Harness, x: number, y: number) {
  const cell = h.app.cell(x, y)
  const id = cell.text.startsWith(PLACEHOLDER) ? parseInt(String(cell.fg).slice(1), 16) : 0
  return roundStats(h.ui).ids.has(id) ? id : 0
}

function pixel(image: Sent, x: number, y: number) {
  const at = (y * image.width + x) * 4
  return "#" + Buffer.from(image.pixels.subarray(at, at + 3)).toString("hex")
}

/** Every cell of the screen, its colours and attributes included. */
function cellsOf(h: Harness) {
  const { columns, rows } = h.app.frame.rect
  return Array.from({ length: columns * rows }, (_, at) => h.app.cell(at % columns, Math.floor(at / columns)))
}

/** A one-row bubble's columns: its first and last cell, by the text in it. */
function bubble(h: Harness, text: string) {
  const at = h.app.find(text)!
  let end = at.x
  const fill = h.app.cell(at.x, at.y).bg
  while (h.app.cell(end + 1, at.y).bg === fill) end++
  // Past the padding is the cap: a half block, or an image's edge on the surface behind.
  return { x: at.x - 2, end: end + 1, y: at.y, fill: String(fill) }
}

describe("round corners", () => {
  test("a bubble's corner is a smooth curve that meets the half block of its side", async () => {
    const h = await open("alt+3")
    const images = sentImages(h.app.graphics())
    const sender = h.app.find("Riya Patel")!
    const x = sender.x - 2
    const image = images.get(cornerAt(h, x, sender.y))!
    // Both of its cells, the cap and the padding beside it.
    expect(cornerAt(h, x + 1, sender.y)).toBe(cornerAt(h, x, sender.y))
    expect(h.app.cell(x, sender.y + 1).text).toBe("▐")
    const fill = String(h.app.cell(x, sender.y + 1).fg)
    const under = String(h.app.cell(x, sender.y + 1).bg)
    // Two cells of 8x16, at twice their pixels.
    expect(image.width).toBe(32)
    expect(image.height).toBe(32)
    expect(pixel(image, 0, 0)).toBe(under)
    expect(pixel(image, 8, 0)).toBe(under)
    expect(pixel(image, 31, 0)).toBe(fill)
    // Its last row is the half block's: the surface to the middle of the first cell, then the fill.
    expect(pixel(image, 7, 31)).toBe(under)
    expect(pixel(image, 8, 31)).toBe(fill)
    const colors = new Set<string>()
    for (let y = 0; y < 32; y++) for (let column = 0; column < 32; column++) colors.add(pixel(image, column, y))
    expect(colors.size).toBeGreaterThan(6)
    for (let at = 3; at < image.pixels.length; at += 4) expect(image.pixels[at]).toBe(255)
    // The cells behind it, for a terminal that leaves a gap.
    expect(h.app.cell(x, sender.y).bg).toBe(under)
    expect(h.app.cell(x + 1, sender.y).bg).toBe(fill)
  })

  test("the last bubble of a run stays square on its sender's side", async () => {
    const h = await open("alt+2")
    const images = sentImages(h.app.graphics())
    const out = bubble(h, "See you at 7  16:28")
    const right = images.get(cornerAt(h, out.end, out.y))!
    expect(pixel(right, 31, 0)).not.toBe(out.fill)
    // Its foot runs straight down to the half block's edge.
    expect(pixel(right, 23, 31)).toBe(out.fill)
    expect(pixel(right, 23, 16)).toBe(out.fill)
    const left = images.get(cornerAt(h, out.x, out.y))!
    expect(pixel(left, 8, 0)).not.toBe(out.fill)
    expect(pixel(left, 8, 31)).not.toBe(out.fill)
    const received = bubble(h, "Coffee after work?")
    expect(pixel(images.get(cornerAt(h, received.x, received.y))!, 8, 31)).toBe(received.fill)
    expect(pixel(images.get(cornerAt(h, received.end, received.y))!, 23, 31)).not.toBe(received.fill)
    // In a bubble of several rows that corner is the plain half block.
    const group = await open("alt+3")
    const last = group.app.find("Keep it simple and quick.")!
    expect(group.app.cell(last.x - 2, last.y).text).toBe("▐")
    expect(cornerAt(group, last.x - 2, last.y - 1)).toBeGreaterThan(0)
  })

  test("capsules, fields, the selected chat and a sender's initials end round", async () => {
    const h = await open("alt+1")
    // How far before the words the end is: the padding, and the field's glyph. RP is a sender's
    // chip beside a bubble.
    for (const [label, before] of [["DEMO", 1], ["3 unread messages", 2], ["Vote", 1], ["Search chats", 3], ["RP", 1]] as const) {
      const at = h.app.find(label)!
      expect(cornerAt(h, at.x - before, at.y)).toBeGreaterThan(0)
    }
    // The selected chat's row, its corners in the rail's margin.
    const y = h.app.screen().findIndex((_, row) => row > 2 && h.app.cell(7, row).text === "O" && h.app.cell(8, row).text === "m")
    const rail = h.ctx()!.layout.rail!
    for (const x of [1, rail.x + rail.columns - 2]) {
      expect(cornerAt(h, x, y)).toBeGreaterThan(0)
      expect(cornerAt(h, x, y + 1)).toBeGreaterThan(0)
      expect(cornerAt(h, x, y)).not.toBe(cornerAt(h, x, y + 1))
    }
  })

  test("a chat with no picture has its initials in the middle of a capsule beside its name", async () => {
    const h = await open("alt+1", { env: { OMAWHATSAPP_AVATARS: "0" } })
    const images = sentImages(h.app.graphics())
    const rail = h.ctx()!.layout.rail!
    // A group, a person and a group in the list, then the open chat in the header.
    const chats = [["OL", "Omarchy Lab"], ["SR", "Sam Rivera"], ["DT", "Design team"]].map(([letters, name]) => {
      const y = h.app.screen().findIndex((_, row) => row > 2 && Array.from(name!, (_, at) => h.app.cell(7 + at, row).text).join("") === name)
      return { x: 2, y, letters: letters! }
    })
    chats.push({ x: rail.x + rail.columns + 2, y: 0, letters: "OL" })
    for (const { x, y, letters } of chats) {
      expect(h.app.cell(x + 1, y).text + h.app.cell(x + 2, y).text).toBe(letters)
      const fill = String(h.app.cell(x + 1, y).bg)
      const under = String(h.app.cell(x, y).bg)
      for (const [column, edge] of [[0, 0], [3, 15]] as const) {
        const image = images.get(cornerAt(h, x + column, y))!
        // Round above and below, so it is as tall as the letters' row and centred on it.
        expect([image.width, image.height]).toEqual([16, 32])
        for (const row of [0, 31]) expect(pixel(image, edge, row)).toBe(under)
        for (const row of [0, 31]) expect(pixel(image, 15 - edge, row)).not.toBe(under)
        expect(pixel(image, 15 - edge, 16)).toBe(fill)
      }
      // Nothing of it under them.
      for (let column = 0; column < 4; column++) expect(h.app.cell(x + column, y + 1).text.trim()).toBe("")
    }
  })

  test("a poll's bars are thin and round, and filled to an eighth of a cell", async () => {
    const h = await open("alt+1")
    const images = new Map<number, Sent>()
    /** An option's bar: its images side by side, `[column, row]` in their pixels, two to each of a cell's. */
    const barOf = (option: string) => {
      for (const [id, image] of sentImages(h.app.graphics())) images.set(id, image)
      const at = h.app.find(option)!
      const cells = Array.from({ length: 20 }, (_, column) => images.get(cornerAt(h, at.x + 7 + column, at.y))!)
      expect(cornerAt(h, at.x + 27, at.y)).toBe(0)
      return { look: (x: number, y: number) => pixel(cells[Math.floor(x / 16)]!, x % 16, y), ids: new Set(cells) }
    }
    const under = String(h.app.cell(h.app.find("Aurora")!.x, h.app.find("Aurora")!.y).bg)
    const aurora = barOf("Aurora")
    const basalt = barOf("Basalt")
    const fill = aurora.look(100, 16)
    const track = aurora.look(300, 16)
    expect(new Set([fill, track, under]).size).toBe(3)
    // Six of a cell's sixteen rows of pixels, in the middle: the bars of two rows never touch.
    for (const x of [100, 300]) for (const [y, color] of [[9, under], [10, x === 100 ? fill : track], [21, x === 100 ? fill : track], [22, under]] as const) expect(aurora.look(x, y)).toBe(color)
    // Round at both ends of the bar and where the filled part stops.
    for (const [x, y] of [[0, 10], [0, 21], [319, 10], [319, 21]] as const) expect(aurora.look(x, y)).toBe(under)
    // Two of three votes and one of three: 107 and 53 of the bar's 160 eighths.
    for (const [bar, stop] of [[aurora, 214], [basalt, 106]] as const) {
      expect(bar.look(stop - 2, 16)).toBe(fill)
      expect(bar.look(stop + 1, 16)).toBe(track)
      expect(bar.look(stop - 1, 10)).toBe(track)
      expect(bar.ids.size).toBeLessThanOrEqual(6)
    }
    // All of the votes fill it to its end; none leave the track alone.
    const { state } = h.client
    state.messages = state.messages.map((message) => (message.poll ? { ...message, poll: { ...message.poll, options: message.poll.options.map((option, index) => ({ ...option, votes: index ? 0 : 3 })) } } : message))
    h.app.frame.redraw()
    await h.flush()
    expect(h.screen()).toContain("100%")
    const all = barOf("Aurora")
    const none = barOf("Basalt")
    for (const x of [8, 100, 200, 312]) {
      expect(all.look(x, 16)).toBe(fill)
      expect(none.look(x, 16)).toBe(track)
    }
    expect(all.look(319, 10)).toBe(under)
    expect(none.ids.size).toBe(3)
  })

  test("blocks, off and ASCII draw glyphs, whatever the terminal could show", async () => {
    for (const env of [{ OMAWHATSAPP_IMAGES: "blocks" }, { OMAWHATSAPP_IMAGES: "off" }, { ...KITTY, OMAWHATSAPP_ASCII: "1" }]) {
      const h = await open("alt+3", { env })
      const plain = await open("alt+3", { env, graphics: false })
      expect(h.screen()).not.toContain(PLACEHOLDER)
      expect(h.app.graphics()).toBe("")
      expect(roundStats(h.ui).count).toBe(0)
      expect(cellsOf(h)).toEqual(cellsOf(plain))
    }
  })
})

describe("the corner images' budget", () => {
  test("each is sent once, and a screen seen before makes none", async () => {
    const h = await open("alt+1")
    expect(h.app.graphics()).toContain("a=t")
    const lap = async () => {
      await h.press("escape")
      for (let index = 0; index < 20; index++) await h.press("up")
      for (let index = 0; index < 20; index++) await h.press("down")
      await h.press("ctrl+p")
      await settle(h)
      await h.press("escape", "alt+1")
      await settle(h)
    }
    await lap()
    h.app.graphics()
    const { count } = roundStats(h.ui)
    await lap()
    expect(h.app.graphics()).not.toContain("a=t")
    expect(roundStats(h.ui).count).toBe(count)
  })

  test("a veil fading in makes images for its end only, and they match the cells beside them", async () => {
    const h = await open("alt+2", { env: { OMAWHATSAPP_REDUCE_MOTION: "0" } })
    const { count } = roundStats(h.ui)
    const at = bubble(h, "See you at 7  16:28")
    const bright = cornerAt(h, at.x, at.y)
    await h.press("ctrl+n")
    const seen = new Set<number>()
    for (let frame = 0; frame < 40; frame++) {
      h.timers.advance(16)
      h.app.advance(16)
      await h.flush()
      // Never a frame without its corner.
      const id = cornerAt(h, at.x, at.y)
      expect(id).toBeGreaterThan(0)
      seen.add(id)
    }
    expect(seen.size).toBeLessThanOrEqual(2)
    const images = sentImages(h.app.graphics())
    const dim = cornerAt(h, at.x, at.y)
    expect(dim).not.toBe(bright)
    expect(pixel(images.get(dim)!, 31, 16)).toBe(String(h.app.cell(at.x + 2, at.y).bg))
    expect(pixel(images.get(dim)!, 0, 0)).toBe(String(h.app.cell(at.x - 2, at.y).bg))
    // The bright ones, their dimmed twins, and the dialog's own.
    expect(roundStats(h.ui).count).toBeLessThan(count * 2 + 20)
  })

  test("there are never more than the most, and those out of use are deleted", async () => {
    const h = await open("alt+3")
    h.app.graphics()
    const { most } = roundStats(h.ui)
    const clip = { x: 0, y: 0, columns: 120, rows: 36 }
    /** Asks for more colours than there is room for, then draws the next frame. */
    const flood = async (from: number) => {
      const before = roundStats(h.ui).ids
      let refused = 0
      for (let color = from; color < from + most; color++) if (!drawRoundRgb(h.ctx()!, 0, 0, LEFT | BOTH, color, 0, clip)) refused++
      expect(refused).toBeGreaterThan(0)
      expect(roundStats(h.ui).count).toBe(most)
      const made = [...roundStats(h.ui).ids].filter((id) => !before.has(id))
      h.app.frame.redraw()
      await h.flush()
      return made
    }
    const first = await flood(0x100000)
    // What the frame before drew is still on the screen, so it stays for this one.
    for (const id of first) expect(roundStats(h.ui).ids.has(id)).toBe(true)
    await flood(0x200000)
    const deleted = deletedIds(h.app.graphics())
    for (const id of first) {
      expect(roundStats(h.ui).ids.has(id)).toBe(false)
      expect(deleted.has(id)).toBe(true)
    }
    // The screen itself kept its own throughout.
    const sender = h.app.find("Riya Patel")!
    expect(cornerAt(h, sender.x - 2, sender.y)).toBeGreaterThan(0)
  })

  test("another theme, another cell size, pictures turned off and stopping each delete them", async () => {
    let palette = fallback
    const h = await open("alt+3", { palette: () => palette })
    const gone = async (change: () => void) => {
      const held = roundStats(h.ui).ids
      expect(held.size).toBeGreaterThan(20)
      h.app.graphics()
      change()
      h.app.frame.redraw()
      await settle(h, 1)
      const deleted = deletedIds(h.app.graphics())
      for (const id of held) expect(deleted.has(id)).toBe(true)
    }
    await gone(() => (palette = { ...fallback, accent: "#e0a050" }))
    await gone(() => (h.ui.prefs.cell = { w: 10, h: 22 }))
    await gone(() => toggleImages(h.ui))
    expect(roundStats(h.ui).count).toBe(0)
    toggleImages(h.ui)
    h.app.frame.redraw()
    await settle(h)
    const held = roundStats(h.ui).ids
    const farewell = deletedIds(imagesFarewell(h.ui))
    for (const id of held) expect(farewell.has(id)).toBe(true)
    expect(roundStats(h.ui)).toMatchObject({ count: 0, bytes: 0 })
  })
})
