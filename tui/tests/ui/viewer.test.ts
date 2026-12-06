// The media viewer: what it shows, and every way to step, hide its bars, see details and leave,
// by key, by tap and by swipe. Synthetic pictures only; nothing reaches WhatsApp.
import { openMedia } from "../../src/ui/commands.ts"
import { describe, expect, test } from "../expect.ts"
import { harness, type Harness, type HarnessOptions } from "../harness.ts"

const sgr = (code: number, x: number, y: number, end: "M" | "m") => `\x1b[<${code};${x + 1};${y + 1}${end}`

async function settle(h: Harness, rounds = 3) {
  for (let round = 0; round < rounds; round++) {
    h.timers.advance(200)
    await h.flush()
  }
}

/** Opens the viewer on a message of a demo chat, as a tap on its picture would. */
async function viewer(id = "design-a1", options: HarnessOptions = {}, chat = "alt+3") {
  const h = await harness({ columns: 100, rows: 30, ...options, env: { OMAWHATSAPP_IMAGES: "blocks", ...options.env } })
  await h.press(chat)
  await settle(h)
  openMedia(h.ctx()!, h.client.state.messages.findIndex((message) => message.id === id))
  await settle(h)
  return h
}

const shown = (h: Harness) => h.ui.viewer.id
const top = (h: Harness) => h.app.screen()[0] ?? ""

async function press(h: Harness, ...keys: string[]) {
  for (const key of keys) {
    await h.press(key)
    await settle(h, 1)
  }
}

describe("viewer", () => {
  test("opens on the picture with who sent it, when, and where it is in the chat", async () => {
    const h = await viewer()
    expect(h.client.state.modal).toBe("viewer")
    expect(top(h)).toMatch(/‹ Riya Patel · \w{3}, \w{3} \d+ · \d\d:\d\d +1 \/ 6 +×/)
    expect(h.screen()).toContain("Open in OmaWhatsApp")
    expect(h.screen()).toContain("Details")
  })

  test("arrows, Space, Home and End step through the chat's pictures, round the ends", async () => {
    const h = await viewer()
    await press(h, "right")
    expect(shown(h)).toBe("design-a2")
    expect(top(h)).toContain("2 / 6")
    await press(h, "space")
    expect(shown(h)).toBe("design-a3")
    await press(h, "end")
    expect(shown(h)).toBe("design-a6")
    expect(h.screen()).toContain("Moodboard for the rail refresh")
    await press(h, "right")
    expect(shown(h)).toBe("design-a1")
    await press(h, "left")
    expect(shown(h)).toBe("design-a6")
    await press(h, "home")
    expect(shown(h)).toBe("design-a1")
  })

  test("Enter hides and shows the bars; i shows details; Esc closes details, then the viewer", async () => {
    const h = await viewer()
    await press(h, "enter")
    expect(top(h)).not.toContain("1 / 6")
    await press(h, "enter")
    expect(top(h)).toContain("1 / 6")
    await press(h, "i")
    expect(h.screen()).toContain("On this computer")
    expect(h.screen()).toMatch(/Pixels +\d+ × \d+/)
    await press(h, "escape")
    expect(h.client.state.modal).toBe("viewer")
    expect(h.screen()).not.toContain("On this computer")
    await press(h, "right", "escape")
    expect(h.client.state.modal).toBe(null)
    // Back in the timeline on the picture last shown.
    expect(h.client.message()!.id).toBe("design-a2")
  })

  test("q and Backspace close it too; zoom keys say where zoom is", async () => {
    const h = await viewer()
    await h.type("+")
    await settle(h, 1)
    expect(h.screen()).toContain("Zoom is in OmaWhatsApp")
    await press(h, "q")
    expect(h.client.state.modal).toBe(null)
    openMedia(h.ctx()!, h.client.state.messages.findIndex((message) => message.id === "design-a1"))
    await settle(h)
    expect(h.screen()).not.toContain("Zoom is in OmaWhatsApp")
    await press(h, "backspace")
    expect(h.client.state.modal).toBe(null)
  })

  test("taps: the thirds step and toggle the bars; every button does what its key does", async () => {
    const h = await viewer()
    h.app.click(95, 12)
    await settle(h, 1)
    expect(shown(h)).toBe("design-a2")
    h.app.click(4, 12)
    await settle(h, 1)
    expect(shown(h)).toBe("design-a1")
    h.app.click(50, 12)
    await settle(h, 1)
    expect(top(h)).not.toContain("1 / 6")
    h.app.click(50, 12)
    await settle(h, 1)
    for (const [label, id] of [["Next ›", "design-a2"], ["‹ Prev", "design-a1"]] as const) {
      const at = h.app.find(label)!
      h.app.click(at.x + 1, at.y)
      await settle(h, 1)
      expect(shown(h)).toBe(id)
    }
    const details = h.app.find("Details")!
    h.app.click(details.x + 1, details.y)
    await settle(h, 1)
    expect(h.screen()).toContain("On this computer")
    const close = h.app.find("×")!
    h.app.click(close.x, close.y)
    await settle(h, 1)
    expect(h.client.state.modal).toBe(null)
  })

  test("Open in OmaWhatsApp hands over to the native app; Save… goes through review", async () => {
    const h = await viewer()
    const open = h.app.find("Open in OmaWhatsApp")!
    h.app.click(open.x + 1, open.y)
    await settle(h, 1)
    expect(h.client.state.modal).toBe("native")
    await press(h, "escape")
    openMedia(h.ctx()!, h.client.state.messages.findIndex((message) => message.id === "design-a3"))
    await settle(h)
    const save = h.app.find("Save…")!
    h.app.click(save.x + 1, save.y)
    await settle(h, 1)
    expect(h.client.state.modal).toBe("features")
    expect(h.client.message()!.id).toBe("design-a3")
  })

  test("a swipe across steps; a swipe down closes", async () => {
    const h = await viewer()
    h.app.input(sgr(0, 60, 12, "M"))
    for (const x of [57, 54, 50, 46]) h.app.input(sgr(32, x, 12, "M"))
    await settle(h, 1)
    h.app.input(sgr(0, 46, 12, "m"))
    await settle(h, 2)
    expect(shown(h)).toBe("design-a2")
    h.app.input(sgr(0, 40, 8, "M"))
    for (const y of [9, 10, 11, 12]) h.app.input(sgr(32, 40, y, "M"))
    await settle(h, 1)
    h.app.input(sgr(0, 40, 12, "m"))
    await settle(h, 2)
    expect(h.client.state.modal).toBe(null)
  })

  test("a video shows its poster with ▶, and plays in the native app", async () => {
    const h = await viewer("lab-p4", {}, "alt+1")
    expect(h.client.state.modal).toBe("viewer")
    expect(h.screen()).toContain("▶ Play in OmaWhatsApp")
    expect(h.screen()).toContain("Rail animation walkthrough")
    await press(h, "p")
    expect(h.client.state.modal).toBe("native")
  })

  test("a picture still to download, or any where pictures don't draw, opens its details instead", async () => {
    const h = await viewer("design-2")
    expect(h.client.state.modal).toBe("media")
    const off = await viewer("design-a1", { env: { OMAWHATSAPP_IMAGES: "off" } })
    expect(off.client.state.modal).toBe("media")
  })

  test("on a phone-sized screen the buttons shorten and the caption keeps two lines", async () => {
    const h = await viewer("design-a6", { columns: 45, rows: 30 })
    expect(h.screen()).toContain("6 / 6")
    expect(h.screen()).toContain("Details")
    expect(h.screen()).not.toContain("Open in OmaWhatsApp")
    expect(h.screen()).toContain("Moodboard for the rail refresh")
  })

  test("in kitty mode the picture is sent and placed; stepping adds no styles", async () => {
    const h = await viewer("design-a1", { graphics: true, env: { OMAWHATSAPP_IMAGES: "kitty" } })
    expect(h.app.graphics()).toContain("a=t,f=32")
    expect(h.screen()).toContain("\u{10EEEE}")
    await press(h, "right", "left")
    const styles = h.app.frame.styles.foregrounds.length
    await press(h, "right", "left", "right", "left")
    expect(h.app.frame.styles.foregrounds.length).toBe(styles)
  })
})
