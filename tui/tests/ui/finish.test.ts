// The end-to-end pass against the native app: the viewer's flat scrim, kitty cells that match
// the surface under a picture, faces that stay faces under a menu, a phone rail with no stray
// cap, the review's labels, an emoji grid with no empty rows, and the details' counts kept
// while older history loads. Synthetic data only; nothing reaches WhatsApp.
import { mediaCounts } from "../../src/ui/details.ts"
import { openMedia } from "../../src/ui/commands.ts"
import { openMenu } from "../../src/ui/menus.ts"
import { grownFrom, prependOlder, type Message } from "../../src/core/model.ts"
import { describe, expect, test } from "../expect.ts"
import { harness, type Harness, type HarnessOptions } from "../harness.ts"

const PLACEHOLDER = "\u{10EEEE}"

async function settle(h: Harness, rounds = 4) {
  for (let round = 0; round < rounds; round++) {
    h.timers.advance(200)
    await h.flush()
  }
}

async function designTeam(options: HarnessOptions = {}) {
  const h = await harness({ columns: 120, rows: 36, ...options, env: { OMAWHATSAPP_IMAGES: "blocks", ...options.env } })
  await h.press("alt+3")
  await settle(h)
  return h
}

describe("the viewer's scrim", () => {
  test("is one flat colour around the picture, never a dithered copy of it", async () => {
    const h = await designTeam()
    openMedia(h.ctx()!, h.client.state.messages.findIndex((message) => message.id === "design-a1"))
    await settle(h)
    expect(h.client.state.modal).toBe("viewer")
    // The middle row, left of the picture: blank cells of one background, the ‹ aside.
    const middle = Math.floor(h.app.screen().length / 2)
    const left = h.app.cell(0, middle)
    expect(left.text).toBe(" ")
    for (let x = 1; x < 8; x++) {
      const cell = h.app.cell(x, middle)
      expect(cell.text === " " || cell.text === "‹").toBe(true)
      expect(cell.bg).toEqual(left.bg)
    }
  })
})

describe("kitty pictures", () => {
  test("their cells take the bubble's colour, so a picture fitted inside them leaves no grey edge", async () => {
    const h = await designTeam({ graphics: true, env: { OMAWHATSAPP_IMAGES: "kitty" } })
    const timeline = h.ctx()!.layout.timeline!
    let checked = 0
    for (let y = timeline.y; y < timeline.y + timeline.rows; y++) {
      for (let x = timeline.x; x < timeline.x + timeline.columns; x++) {
        const cell = h.app.cell(x, y)
        if (!cell.text.startsWith(PLACEHOLDER)) continue
        // Never the terminal's default background: the surface under the picture.
        expect(cell.bg).not.toBe("default")
        checked++
      }
    }
    expect(checked).toBeGreaterThan(100)
  })

  test("a contact's face stays a face while a menu is open: it never turns into initials", async () => {
    const h = await designTeam({ graphics: true, env: { OMAWHATSAPP_IMAGES: "kitty" } })
    const row = h.app.screen().findIndex((line) => line.includes("Sam Rivera"))
    expect(row).toBeGreaterThan(-1)
    const before = h.app.screen()[row]!
    expect(before).not.toContain("SR")
    expect(before).toContain(PLACEHOLDER)
    // A popover with no veil leaves the picture as it is.
    openMenu(h.ctx()!, "emoji")
    await settle(h, 1)
    expect(h.client.state.modal).toBe("emoji")
    expect(h.app.screen()[row]!).toContain(PLACEHOLDER)
    expect(h.app.screen()[row]!).not.toContain("SR")
    await h.press("escape")
    // Under a veiling sheet it is its dark proxy: still not initials.
    await h.press("ctrl+p")
    await settle(h, 1)
    expect(h.client.state.modal).toBe("commands")
    const under = h.app.screen()[row]!
    expect(under).not.toContain("SR")
    expect(under).not.toContain(PLACEHOLDER)
  })
})

describe("a phone's chat list", () => {
  test("the selected entry has no rounded cap left alone at the end of its preview", async () => {
    const h = await harness({ columns: 45, rows: 30 })
    await h.press("j")
    for (const line of h.app.screen()) {
      expect(line.trimEnd().endsWith("▘")).toBe(false)
      expect(line.trimEnd().endsWith("▖")).toBe(false)
    }
  })
})

describe("the review", () => {
  for (const [columns, rows] of [[45, 30], [100, 30]] as const) {
    test(`a reply's label keeps a space before what it quotes, at ${columns}x${rows}`, async () => {
      const h = await harness({ columns, rows })
      // One pane starts on the list: open the chat first.
      if (h.client.state.focus === "chats") await h.press("enter")
      await h.press("escape")
      await h.type("r")
      await h.type("Sounds good")
      await h.press("enter")
      expect(h.client.state.modal).toBe("confirm")
      const line = h.app.screen().find((text) => text.includes("Reply to"))!
      expect(line).toBeTruthy()
      expect(line).toMatch(/Reply to\s{2,}\S/)
    })
  }
})

describe("the emoji grid", () => {
  test("is as tall as its rows: no empty row under the last emoji", async () => {
    const h = await harness({ columns: 120, rows: 40 })
    openMenu(h.ctx()!, "emoji")
    await settle(h, 1)
    const box = h.ui.dialogBox!
    const screen = h.app.screen()
    // The last body row above the bottom edge holds emoji.
    let last = -1
    for (let y = box.y; y < box.y + box.rows; y++) {
      if ((screen[y] ?? "").slice(box.x, box.x + box.columns).includes("🚀")) last = y
    }
    expect(last).toBeGreaterThan(-1)
    expect(box.y + box.rows - last).toBeLessThan(3)
  })
})

describe("the details' counts", () => {
  const message = (id: string, extra: Partial<Message> = {}): Message => ({ id, text: "", sender: "Sam", timestamp: 1, from_me: false, ...extra })

  test("older history put before, or new messages after, give what counting afresh gives", () => {
    const recent = [message("r1", { media_type: "image" }), message("r2", { text: "see https://example.invalid" }), message("r3", { starred: true })]
    let counts = { ...mediaCounts(recent) }
    expect([counts.media, counts.links, counts.starred, counts.newestMedia]).toEqual([1, 1, 1, 0])
    const older = [message("o1", { media_type: "document", filename: "a.pdf", mime_type: "application/pdf" }), message("o2", { media_type: "image" })]
    const loaded = [...older, ...recent]
    counts = { ...mediaCounts(loaded) }
    const fresh = { ...mediaCounts([...loaded]) }
    expect(counts).toEqual({ ...fresh, messages: counts.messages })
    expect(counts.newestMedia).toBe(2)
    expect(counts.docs).toBe(1)
    const newer = [...loaded, message("n1", { media_type: "image" })]
    counts = { ...mediaCounts(newer) }
    expect(counts.newestMedia).toBe(5)
    expect(counts.media).toBe(3)
    // A message replaced in place (a star, an edit) counts the whole history again.
    const starred = newer.map((item) => (item.id === "o2" ? { ...item, starred: true } : item)).concat(message("n2"))
    expect(mediaCounts(starred).starred).toBe(2)
  })
})

describe("an older page", () => {
  const message = (id: string, timestamp: number): Message => ({ id, text: id, sender: "Sam", timestamp, from_me: false })

  test("the model says how the array grew, only when it put a page before an untouched one", () => {
    const recent = [message("b", 20), message("c", 30)]
    const loaded = prependOlder(recent, [message("a", 10), message("b", 20)])
    expect(loaded.map((item) => item.id)).toEqual(["a", "b", "c"])
    expect(grownFrom(loaded)).toEqual({ from: recent, before: 1 })
    // A copy or any other array carries no such claim.
    expect(grownFrom([...loaded])).toBe(undefined)
    // Nothing older: the same array, no claim made about it.
    expect(prependOlder(recent, [message("c", 30)])).toBe(recent)
    expect(grownFrom(recent)).toBe(undefined)
  })
})
