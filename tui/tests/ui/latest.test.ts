// Opening a chat lands on its newest message, every time: by key, by tap, after a
// slow load, after scrolling the last chat away, after a resize and on a phone.
import { DemoBackend } from "../../src/core/demo.ts"
import type { Backend } from "../../src/core/model.ts"
import { describe, expect, test } from "../expect.ts"
import { harness, NOW, type Harness } from "../harness.ts"

/** The newest message's last word, which ends its bubble's text. */
function newest(h: Harness) {
  const messages = h.client.state.messages
  const text = (messages[messages.length - 1]?.text ?? "").trim()
  const word = text.split(/\s+/).pop() ?? ""
  return word.replace(/[^\p{L}\p{N}]+$/u, "").slice(-8)
}

function atLatest(h: Harness) {
  expect(h.client.state.messages.length).toBeGreaterThan(0)
  expect(h.ui.timeline.follow).toBe(true)
  expect(h.ui.timeline.offset).toBe(0)
  const want = newest(h)
  if (want) expect(h.screen()).toContain(want)
}

/** A demo backend whose history reads wait until the test lets them through. */
function slow(large = false) {
  const demo = new DemoBackend({ rich: true, large, now: () => NOW })
  const waiting: (() => void)[] = []
  let hold = false
  const backend: Backend = {
    call: async (command, payload = {}) => {
      if (hold && command === "messages") await new Promise<void>((resolve) => waiting.push(resolve))
      return demo.call(command, payload)
    },
  }
  return { backend, hold: (on: boolean) => { hold = on }, release: () => { for (const resolve of waiting.splice(0)) resolve() } }
}

function railRow(h: Harness, name: string) {
  const at = h.app.find(name)
  expect(at).toBeTruthy()
  return at!
}

describe("opening a chat lands on the newest message", () => {
  for (const [columns, rows] of [[40, 12], [50, 30], [80, 24], [120, 40], [200, 60]] as const) {
    test(`every demo chat by Alt+N at ${columns}×${rows}`, async () => {
      const h = await harness({ columns, rows })
      const chats = h.client.filteredChats()
      for (let at = chats.length - 1; at >= 0; at--) {
        await h.press(`alt+${at + 1}`)
        expect(h.client.state.selected?.jid).toBe(chats[at]!.jid)
        atLatest(h)
      }
    })
  }

  test("a tap on a rail entry opens it at the bottom, also after scrolling the last chat up", async () => {
    const h = await harness({ columns: 120, rows: 30, large: true })
    await openBench(h)
    atLatest(h)
    for (let step = 0; step < 6; step++) h.app.wheel(80, 12, "up")
    await h.flush()
    expect(h.ui.timeline.follow).toBe(false)
    expect(h.ui.timeline.offset).toBeGreaterThan(0)
    const sam = railRow(h, "Sam Rivera")
    h.app.click(sam.x, sam.y)
    await h.flush()
    expect(h.client.state.selected?.name).toBe("Sam Rivera")
    atLatest(h)
    await openBench(h)
    atLatest(h)
    expect(h.screen()).toContain("50000")
  })

  test("history that arrives late still opens at the bottom, and a new chat never shows the old one", async () => {
    const gate = slow(true)
    const h = await harness({ columns: 100, rows: 30, backend: gate.backend })
    gate.hold(true)
    await openBench(h)
    expect(h.client.state.selected?.name).toBe("Benchmark")
    expect(h.client.state.loading).toBe(true)
    expect(h.client.state.messages).toHaveLength(0)
    gate.release()
    await h.flush()
    gate.hold(false)
    atLatest(h)
    expect(h.screen()).toContain("50000")
  })

  test("a phone-sized pane opens each chat on its newest message and back again", async () => {
    const h = await harness({ columns: 45, rows: 30 })
    for (const name of ["Sam Rivera", "Design team", "Lab bench", "Omarchy Lab"]) {
      await h.press("escape", "escape")
      const row = railRow(h, name)
      h.app.click(row.x, row.y)
      await h.flush()
      expect(h.client.state.selected?.name).toBe(name)
      atLatest(h)
      expect(h.screen()).toContain(`Message ${name}`.slice(0, 20))
    }
  })

  test("a flick still coasting in the last chat never scrolls the next one", async () => {
    const h = await harness({ columns: 45, rows: 30, large: true, env: { OMAWHATSAPP_REDUCE_MOTION: "0" } })
    await openBench(h)
    h.app.input("\x1b[<0;20;8M")
    for (const y of [11, 14, 18, 22]) {
      h.timers.advance(10)
      h.app.input(`\x1b[<32;20;${y}M`)
    }
    h.app.input("\x1b[<0;20;22m")
    await h.flush()
    expect(h.ui.touch.flingKind).toBe("timeline")
    await h.press("alt+2")
    expect(h.client.state.selected?.name).toBe("Sam Rivera")
    for (let frame = 0; frame < 30; frame++) h.app.advance(16)
    await h.flush()
    atLatest(h)
  })

  test("a resize keeps a following chat on its newest message and a scrolled one on what it showed", async () => {
    const h = await harness({ columns: 120, rows: 36, large: true })
    await openBench(h)
    for (const [columns, rows] of [[45, 30], [40, 12], [200, 60], [80, 24]] as const) {
      h.app.resize(columns, rows)
      await h.flush()
      atLatest(h)
    }
    for (let step = 0; step < 30; step++) h.app.wheel(60, 10, "up")
    h.timers.advance(50)
    await h.flush()
    const top = h.ui.timeline.anchorId
    expect(top).toBeTruthy()
    h.app.resize(160, 50)
    await h.flush()
    expect(h.ui.timeline.follow).toBe(false)
    expect(h.ui.timeline.anchorId).toBe(top)
    h.app.resize(60, 20)
    await h.flush()
    expect(h.ui.timeline.anchorId).toBe(top)
  })
})

/** Opens the 50,000-message chat with its Alt+N shortcut. */
async function openBench(h: Harness) {
  const at = h.client.filteredChats().findIndex((chat) => chat.jid === "bench@example.invalid")
  expect(at).toBeGreaterThan(-1)
  await h.press(`alt+${at + 1}`)
}
