// Pictures in bubbles and avatars: which mode a terminal gets, how big a picture is, and how it
// draws in each mode and state. Every pixel is synthetic (code-made) and nothing is read from
// disk; kitty output is checked as the bytes a kitty terminal would get.
import type { Pixels, PixelRequest, PixelSource } from "../../src/core/media.ts"
import { avatarsRoot } from "../../src/core/media.ts"
import type { Message } from "../../src/core/model.ts"
import { readChat, readSettings } from "../../src/core/validate.ts"
import { applyGraphics, drawAvatar, imageBox, imageCarriesMeta, imageLabel, imageMode, imageModeOf, imagesFarewell, imageStats, setImageSource, showMetaOnImages, toggleImages } from "../../src/ui/images.ts"
import { openSettings } from "../../src/ui/settings.ts"
import { listHits } from "../../src/ui/touch.ts"
import { LONG_PRESS } from "../../src/ui/pointer.ts"
import { roundStats } from "../../src/ui/round.ts"
import { prefsFrom } from "../../src/ui/state.ts"
import { BG } from "../../src/ui/tokens.ts"
import { describe, expect, test } from "../expect.ts"
import { harness, type Harness, type HarnessOptions } from "../harness.ts"

const PLACEHOLDER = "\u{10EEEE}"
const sgr = (code: number, x: number, y: number, end: "M" | "m") => `\x1b[<${code};${x + 1};${y + 1}${end}`

/** Lets decodes finish and their redraws run. */
async function settle(h: Harness, rounds = 4) {
  for (let round = 0; round < rounds; round++) {
    h.timers.advance(200)
    await h.flush()
  }
}

/** The demo's Design team chat, its moodboard album and a picture still to download in view. */
async function designTeam(options: HarnessOptions = {}) {
  const h = await harness({ columns: 120, rows: 36, ...options, env: { OMAWHATSAPP_IMAGES: "blocks", ...options.env } })
  await h.press("alt+3")
  await settle(h)
  return h
}

/** Whether a cell is a picture's kitty placeholder, rather than a round corner's. */
function isKittyPicture(h: Harness, x: number, y: number) {
  const cell = h.app.cell(x, y)
  return cell.text.startsWith(PLACEHOLDER) && !roundStats(h.ui).ids.has(parseInt(String(cell.fg).slice(1), 16))
}

/** Cells of the timeline drawn as picture: half blocks, or kitty placeholders. */
function pictureCells(h: Harness, char = "▀") {
  const rect = h.ctx()!.layout.timeline!
  const cells: { x: number; y: number }[] = []
  for (let y = rect.y; y < rect.y + rect.rows; y++) {
    for (let x = rect.x; x < rect.x + rect.columns; x++) {
      if (char === PLACEHOLDER ? isKittyPicture(h, x, y) : h.app.cell(x, y).text.startsWith(char)) cells.push({ x, y })
    }
  }
  return cells
}

function indexOf(h: Harness, id: string) {
  return h.client.state.messages.findIndex((message) => message.id === id)
}

/** A source that answers only when the test says so. */
class HeldPixels implements PixelSource {
  waiting: { request: PixelRequest; resolve: (pixels: Pixels | null) => void }[] = []
  request(request: PixelRequest) {
    return new Promise<Pixels | null>((resolve) => this.waiting.push({ request, resolve }))
  }
  answer(pixels: Pixels | null) {
    for (const item of this.waiting.splice(0)) item.resolve(pixels)
  }
}

const solid = (width: number, height: number, rgba: [number, number, number, number]): Pixels => {
  const data = new Uint8Array(width * height * 4)
  for (let at = 0; at < data.length; at += 4) data.set(rgba, at)
  return { width, height, rgba: data, sourceWidth: width * 10, sourceHeight: height * 10 }
}

describe("image mode", () => {
  const prefs = (env: Record<string, string> = {}) => prefsFrom(env)
  test("auto: kitty where the terminal is sure to show it, half blocks on other true-colour terminals", () => {
    expect(imageMode({ TERM: "xterm-kitty" }, "truecolor", prefs())).toBe("kitty")
    expect(imageMode({ TERM: "xterm-ghostty" }, "truecolor", prefs())).toBe("kitty")
    expect(imageMode({ TERM: "xterm-rex" }, "truecolor", prefs())).toBe("kitty")
    expect(imageMode({ TERM: "xterm-rex", TMUX: "/tmp/tmux-1/default,1,0" }, "truecolor", prefs())).toBe("blocks")
    expect(imageMode({ TERM: "xterm-rex" }, "truecolor", prefs({ OMAWHATSAPP_IMAGES: "blocks" }))).toBe("blocks")
    expect(imageMode({ TERM: "xterm-kitty", TMUX: "/tmp/tmux-1/default,1,0" }, "truecolor", prefs())).toBe("blocks")
    expect(imageMode({ TERM: "screen-256color" }, "truecolor", prefs())).toBe("blocks")
    // Only TERM says so: a Rex session under another TERM, and Alacritty, get half blocks.
    expect(imageMode({ TERM: "xterm-256color", REX_SESSION: "session:1" }, "truecolor", prefs())).toBe("blocks")
    expect(imageMode({ TERM: "alacritty" }, "truecolor", prefs())).toBe("blocks")
  })

  test("off without true colour, with NO_COLOR or in ASCII; an explicit choice wins", () => {
    expect(imageMode({ TERM: "xterm-kitty" }, "256", prefs())).toBe("off")
    expect(imageMode({ TERM: "xterm" }, "16", prefs())).toBe("off")
    expect(imageMode({ TERM: "xterm-kitty", NO_COLOR: "1" }, "truecolor", prefs())).toBe("off")
    expect(imageMode({ TERM: "xterm-kitty" }, "truecolor", prefs({ OMAWHATSAPP_ASCII: "1" }))).toBe("off")
    expect(imageMode({ TERM: "xterm-kitty" }, "truecolor", prefs({ OMAWHATSAPP_IMAGES: "off" }))).toBe("off")
    expect(imageMode({ TERM: "xterm-kitty" }, "truecolor", prefs({ OMAWHATSAPP_IMAGES: "blocks" }))).toBe("blocks")
    expect(imageMode({ TERM: "alacritty" }, "truecolor", prefs({ OMAWHATSAPP_IMAGES: "kitty" }))).toBe("kitty")
    // Forced kitty needs true colour all the same.
    expect(imageMode({ TERM: "xterm-kitty" }, "256", prefs({ OMAWHATSAPP_IMAGES: "kitty" }))).toBe("off")
  })

  test("applyGraphics tells the frame and redraws; it never changes TERM", () => {
    const env = { TERM: "xterm-256color" }
    let redraws = 0
    const running = { frame: { graphics: true } as never as { graphics: boolean }, redraw: () => redraws++ }
    applyGraphics(running as never, "blocks")
    expect(running.frame.graphics).toBe(false)
    applyGraphics(running as never, "kitty")
    expect(running.frame.graphics).toBe(true)
    expect(redraws).toBe(2)
    expect(env.TERM).toBe("xterm-256color")
  })
})

describe("imageBox", () => {
  const photo: Message = { id: "p", text: "", sender: "Sam", timestamp: 1, from_me: false, media_type: "image", mime_type: "image/jpeg", filename: "a.jpg", local_path: "/media/a.jpg" }
  test("a photo is 12 to 36 columns, its rows from the cell's shape and the timeline's height", () => {
    expect(imageBox(photo, null, 60, 40, "blocks")).toEqual({ columns: 36, rows: 14, kind: "photo", tiles: 1 })
    expect(imageBox(photo, null, 20, 40, "blocks")).toEqual({ columns: 20, rows: 8, kind: "photo", tiles: 1 })
    expect(imageBox(photo, null, 36, 10, "blocks")!.rows).toBe(6)
    expect(imageBox(photo, null, 36, 4, "blocks")!.rows).toBe(4)
    expect(imageBox(photo, null, 11, 40, "blocks")).toBeNull()
    // One not downloaded is a short recessed tile with its button, not a picture-sized hole.
    expect(imageBox({ ...photo, local_path: undefined }, null, 60, 40, "blocks")!.rows).toBe(5)
    expect(imageBox({ ...photo, media_unavailable: true }, null, 60, 40, "blocks")!.rows).toBe(5)
    expect(imageBox(photo, null, 40, 40, "off")).toBeNull()
  })

  test("stickers are 16 by 8; albums show up to four tiles; documents and deleted media none", () => {
    const sticker = { ...photo, media_type: "sticker", mime_type: "image/webp" }
    expect(imageBox(sticker, null, 40, 40, "kitty")).toEqual({ columns: 16, rows: 8, kind: "sticker", tiles: 1 })
    const video = { ...photo, media_type: "video", mime_type: "video/mp4" }
    expect(imageBox(video, null, 40, 40, "kitty")!.kind).toBe("video")
    const album = [1, 2, 3, 4, 5, 6].map((n) => ({ ...photo, id: `a${n}`, album_id: "x", album_count: 6 }))
    expect(imageBox(album[0]!, album, 40, 40, "blocks")).toMatchObject({ columns: 36, kind: "album", tiles: 4 })
    expect(imageBox(album[0]!, album.slice(0, 2), 40, 40, "blocks")!.tiles).toBe(2)
    expect(imageBox({ ...photo, media_type: "document", mime_type: "application/pdf" }, null, 40, 40, "blocks")).toBeNull()
    expect(imageBox({ ...photo, revoked: true }, null, 40, 40, "blocks")).toBeNull()
  })

  test("a captionless picture carries its own time, unless the layout keeps a meta row", () => {
    expect(imageCarriesMeta(photo, null)).toBe(true)
    expect(imageCarriesMeta({ ...photo, text: "Sunset" }, null)).toBe(false)
    expect(imageCarriesMeta(photo, [photo, { ...photo, id: "q", text: "Caption on the last" }])).toBe(false)
    showMetaOnImages(false)
    try {
      expect(imageCarriesMeta(photo, null)).toBe(false)
    } finally {
      showMetaOnImages(true)
    }
  })

  test("an agent reads a picture as a label, never placeholder characters", () => {
    expect(imageLabel(photo)).toBe("[Photo: a.jpg]")
    expect(imageLabel({ ...photo, media_type: "video", mime_type: "video/mp4", filename: "" })).toBe("[Video]")
    expect(imageLabel(photo, [photo, { ...photo, id: "q" }])).toBe("[Album: 2 items]")
  })
})

describe("blocks", () => {
  test("the moodboard album and its +N draw in half blocks, and redrawing adds no styles", async () => {
    const h = await designTeam()
    expect(imageModeOf(h.ctx()!)).toBe("blocks")
    expect(pictureCells(h).length).toBeGreaterThan(300)
    expect(h.screen()).toContain("+3")
    const styles = h.app.frame.styles.foregrounds.length
    const stats = imageStats(h.ui)
    for (let round = 0; round < 6; round++) {
      h.app.frame.redraw()
      await settle(h, 1)
    }
    expect(h.app.frame.styles.foregrounds.length).toBe(styles)
    expect(imageStats(h.ui).entries).toBe(stats.entries)
    expect(imageStats(h.ui).bytes).toBeLessThanOrEqual(imageStats(h.ui).budget)
  })

  test("a picture still to download offers its download, which goes through review", async () => {
    const h = await designTeam()
    expect(h.screen()).toContain("↓ Download · 500 KB")
    const at = h.app.find("Download · 500 KB")!
    h.app.click(at.x + 2, at.y)
    await h.flush()
    expect(h.client.state.modal).toBe("features")
    expect(h.client.message()!.id).toBe("design-2")
  })

  test("a captionless picture shows its time over its corner, in every state, with no row of its own", async () => {
    const h = await designTeam()
    const at = h.app.find("Download")!
    // The mockup isn't on this computer: its time sits on the tile's last row, inside the bubble.
    const screen = h.app.screen()
    let row = at.y
    while (row + 1 < screen.length && screen[row + 1]!.includes("▌")) row++
    const last = screen[row]!
    expect(last).toMatch(/▐\d\d:\d\d▌/)
    // The bubble ends on the picture: the row under it is not a bubble row.
    expect(screen[row + 1]!.trim().startsWith("▐")).toBe(false)
  })

  test("a tap opens the viewer on that tile; holding it opens what can be done with it", async () => {
    const h = await designTeam()
    const cell = pictureCells(h)[0]!
    h.app.click(cell.x + 1, cell.y + 1)
    await settle(h, 1)
    expect(h.client.state.modal).toBe("viewer")
    h.press("escape")
    await h.flush()
    expect(h.client.state.modal).toBe(null)
    h.app.input(sgr(0, cell.x + 1, cell.y + 1, "M"))
    h.timers.advance(LONG_PRESS + 20)
    h.app.input(sgr(0, cell.x + 1, cell.y + 1, "m"))
    await h.flush()
    expect(["actions", "context"]).toContain(h.client.state.modal)
  })

  test("the cursor on a picture's message never restyles the picture", async () => {
    const h = await designTeam()
    const cells = pictureCells(h).slice(0, 80)
    const before = cells.map(({ x, y }) => JSON.stringify(h.app.cell(x, y)))
    h.client.set({ selectedMessage: indexOf(h, "design-a1"), focus: "messages" })
    await settle(h, 1)
    expect(cells.map(({ x, y }) => JSON.stringify(h.app.cell(x, y)))).toEqual(before)
  })

  test("a picture still decoding is a tile with its kind and size; one that fails says so", async () => {
    const h = await designTeam()
    const held = new HeldPixels()
    setImageSource(h.ui, held)
    h.app.frame.redraw()
    await settle(h, 1)
    expect(held.waiting.length).toBeGreaterThan(0)
    expect(h.screen()).toMatch(/◫  \d+ KB/)
    held.answer(solid(40, 30, [200, 40, 40, 255]))
    await settle(h, 1)
    expect(h.screen()).not.toMatch(/◫  \d+ KB/)
    // Red now fills the tiles, through rounded corners into the bubble.
    const reds = pictureCells(h).filter(({ x, y }) => {
      const color = String(h.app.cell(x, y).fg)
      return parseInt(color.slice(1, 3), 16) > 150 && parseInt(color.slice(3, 5), 16) < 80
    })
    expect(reds.length).toBeGreaterThan(200)
    setImageSource(h.ui, { request: () => Promise.resolve(null) })
    for (let round = 0; round < 4; round++) {
      h.app.frame.redraw()
      await settle(h, 1)
    }
    expect(h.screen()).toMatch(/Unavailable|Preview unavailable/)
  })

  test("a video with no poster is a dark tile with ▶ and its length, never Preview unavailable", async () => {
    const h = await harness({ columns: 120, rows: 40, env: { OMAWHATSAPP_IMAGES: "blocks" } })
    // A source that gives no poster, as the image worker does with films.
    setImageSource(h.ui, { request: () => Promise.resolve(null) })
    await h.press("alt+1")
    h.client.set({ focus: "messages" })
    for (let step = 0; step < 40 && !h.screen().includes("Rail animation walkthrough"); step++) await h.press("up")
    for (let round = 0; round < 4; round++) {
      h.app.frame.redraw()
      await settle(h, 1)
    }
    const screen = h.screen()
    expect(screen).toContain("Rail animation walkthrough")
    const lines = screen.split("\n")
    const caption = lines.findIndex((line) => line.includes("Rail animation walkthrough"))
    const tile = lines.slice(Math.max(0, caption - 14), caption).join("\n")
    expect(tile).toContain("0:42")
    expect(tile).toContain("►")
    expect(tile).not.toContain("Preview unavailable")
  })

  test("256 colours and ASCII keep text cards", async () => {
    const cases: HarnessOptions[] = [{ colors: "256", env: { OMAWHATSAPP_IMAGES: "auto" } }, { env: { OMAWHATSAPP_ASCII: "1", OMAWHATSAPP_IMAGES: "auto" } }]
    for (const options of cases) {
      const h = await designTeam(options)
      expect(imageModeOf(h.ctx()!)).toBe("off")
      expect(pictureCells(h)).toHaveLength(0)
    }
  })
})

describe("kitty", () => {
  test("a picture is sent once and placed with placeholders inside the timeline only", async () => {
    const h = await designTeam({ graphics: true, env: { OMAWHATSAPP_IMAGES: "kitty" } })
    expect(imageModeOf(h.ctx()!)).toBe("kitty")
    const sent = h.app.graphics()
    expect(sent).toContain("a=t,f=32")
    expect(sent).toContain("U=1")
    expect(pictureCells(h, PLACEHOLDER).length).toBeGreaterThan(100)
    const layout = h.ctx()!.layout
    const screen = h.app.screen()
    // Outside the timeline only avatar tiles are pictures: the rail's, and the header's beside the title.
    const header = layout.header!
    for (let y = 0; y < screen.length; y++) {
      const inside = y >= layout.timeline!.y && y < layout.timeline!.y + layout.timeline!.rows
      if (inside) continue
      for (let x = header.x + 8; x < header.x + header.columns; x++) expect(isKittyPicture(h, x, y)).toBe(false)
    }
    h.app.frame.redraw()
    await settle(h, 1)
    expect(h.app.graphics()).not.toContain("a=t")
  })

  test("pictures turned off, or the app stopping, delete what the terminal holds", async () => {
    const h = await designTeam({ graphics: true, env: { OMAWHATSAPP_IMAGES: "kitty" } })
    const sent = h.app.graphics()
    const ids = new Set(Array.from(sent.matchAll(/a=t,[^;]*\bi=(\d+)/g), (match) => match[1]!))
    expect(ids.size).toBeGreaterThan(0)
    toggleImages(h.ui)
    h.app.frame.redraw()
    await settle(h, 1)
    const deleted = h.app.graphics()
    for (const id of ids) expect(deleted).toContain(`a=d,d=I,i=${id},`)
    // Nothing left: stopping says nothing more.
    expect(imagesFarewell(h.ui)).toBe("")
    const again = await designTeam({ graphics: true, env: { OMAWHATSAPP_IMAGES: "kitty" } })
    expect(imagesFarewell(again.ui)).toContain("a=d,d=I,i=")
    expect(imagesFarewell(again.ui)).toBe("")
  })

  test("under a sheet the pictures are dark half blocks: none of their placeholders sits under a dialog", async () => {
    const h = await designTeam({ graphics: true, env: { OMAWHATSAPP_IMAGES: "kitty" } })
    await h.press("ctrl+p")
    await settle(h, 1)
    expect(h.client.state.modal).toBe("commands")
    const { columns, rows } = h.app.frame.rect
    for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) expect(isKittyPicture(h, x, y)).toBe(false)
  })
})

describe("avatars", () => {
  test("a contact picture draws once it is ready, and not where avatars are off", async () => {
    const h = await designTeam()
    const chat = h.client.state.chats.find((item) => item.name === "Sam Rivera")!
    expect(chat.avatar_path).toBeTruthy()
    // The rail already shows its 4x2 tile; a size not drawn yet decodes afresh.
    const rect = { x: 0, y: 0, columns: 8, rows: 4 }
    expect(drawAvatar(h.ctx()!, rect, chat, BG.rail)).toBe(false)
    await settle(h)
    expect(drawAvatar(h.ctx()!, rect, chat, BG.rail)).toBe(true)
    expect(drawAvatar(h.ctx()!, rect, { ...chat, avatar_path: undefined }, BG.rail)).toBe(false)
    // In blocks a face in a few cells is a smudge: the initials draw there instead.
    expect(drawAvatar(h.ctx()!, { x: 0, y: 0, columns: 4, rows: 2 }, chat, BG.rail)).toBe(false)
    const off = await designTeam({ env: { OMAWHATSAPP_AVATARS: "0" } })
    expect(drawAvatar(off.ctx()!, rect, chat, BG.rail)).toBe(false)
  })

  test("only the helper's own avatar files are taken, and the setting says whether to show them", () => {
    const hash = "ab".repeat(32)
    const own = avatarsRoot(process.env)
    expect(readChat({ jid: "1@s", account: "a", avatar_path: `${own}/${hash}.jpg` })!.avatar_path).toBe(`${own}/${hash}.jpg`)
    expect(readChat({ jid: "1@s", account: "a", avatar_path: `/c/avatars/${hash}.jpg` })!.avatar_path).toBeUndefined()
    expect(readChat({ jid: "1@s", account: "a", avatar_path: "/etc/passwd" })!.avatar_path).toBeUndefined()
    expect(readChat({ jid: "1@s", account: "a", avatar_path: `${own}/../${hash}.jpg` })!.avatar_path).toBeUndefined()
    expect(readSettings({ ok: true, show_avatars: false }).showAvatars).toBe(false)
    expect(readSettings({ ok: true }).showAvatars).toBe(true)
  })
})

describe("the Image previews switch", () => {
  test("off forgets the pictures and their taps; on brings them back", async () => {
    const h = await harness({ columns: 120, rows: 36, env: { OMAWHATSAPP_IMAGES: "blocks" } })
    await h.press("alt+3")
    for (let i = 0; i < 4; i++) {
      h.timers.advance(200)
      await h.flush()
    }
    const pictures = () => listHits(h.ui.touch).filter((item) => item.act.startsWith("img.")).length
    expect(imageModeOf(h.ctx()!)).toBe("blocks")
    expect(pictures()).toBeGreaterThan(0)
    openSettings(h.ctx()!, "Media")
    await h.flush()
    await h.press("right", "space")
    expect(h.ui.prefs.images).toBe("off")
    await h.press("escape", "escape")
    expect(imageModeOf(h.ctx()!)).toBe("off")
    expect(pictures()).toBe(0)
    openSettings(h.ctx()!, "Media")
    await h.flush()
    await h.press("right", "space", "escape", "escape")
    for (let i = 0; i < 4; i++) {
      h.timers.advance(200)
      await h.flush()
    }
    expect(h.ui.prefs.images).toBe("blocks")
    expect(imageModeOf(h.ctx()!)).toBe("blocks")
    expect(pictures()).toBeGreaterThan(0)
  })
  test("a run started with pictures off turns them on from Settings", async () => {
    const h = await harness({ columns: 120, rows: 36, env: { OMAWHATSAPP_IMAGES: "off", COLORTERM: "truecolor" }, colors: "truecolor" })
    await h.press("alt+3")
    expect(imageModeOf(h.ctx()!)).toBe("off")
    openSettings(h.ctx()!, "Media")
    await h.flush()
    await h.press("right", "space", "escape", "escape")
    for (let i = 0; i < 4; i++) {
      h.timers.advance(200)
      await h.flush()
    }
    expect(imageModeOf(h.ctx()!)).not.toBe("off")
  })
})

test("an own captionless album's ticks follow its last item's status", async () => {
  const h = await harness({ columns: 120, rows: 40, env: { OMAWHATSAPP_IMAGES: "blocks" } })
  await h.press("alt+1")
  const base = h.client.state.messages
  const at = base[base.length - 1]!.timestamp + 60
  const picture = (id: string, index: number, status: string): Message => ({ id, sender: "You", from_me: true, text: "", timestamp: at, media_type: "image", mime_type: "image/png", filename: `${id}.png`, file_size: 1000, album_id: "own-album", album_index: index, album_count: 2, status })
  h.client.set({ messages: [...base, picture("own-a1", 0, "pending"), picture("own-a2", 1, "pending")], selectedMessage: base.length })
  await settle(h, 5)
  expect(h.screen()).toContain("◷")
  const now = h.client.state.messages
  h.client.set({ messages: [...now.slice(0, -1), { ...now[now.length - 1]!, status: "read" }] })
  await settle(h, 5)
  expect(h.screen()).not.toContain("◷")
  expect(h.screen()).toContain("✓✓")
})
