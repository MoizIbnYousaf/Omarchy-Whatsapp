// A synthetic app on a screen of its own: the rich demo, a fixed clock and
// timers the test moves by hand. Nothing touches WhatsApp, the clipboard or
// the terminal.
import { createTestApp } from "tui"
import { DemoBackend, type DemoOptions } from "../src/core/demo.ts"
import { Client, type Backend } from "../src/core/model.ts"
import { fallback, type Palette } from "../src/core/theme.ts"
import { createView } from "../src/ui/app.ts"
import type { Ctx } from "../src/ui/ctx.ts"
import { installImages } from "../src/ui/images.ts"
import { createUi, prefsFrom, type Timers } from "../src/ui/state.ts"

process.env.TZ = "UTC"

/** 2027-01-15 18:00 UTC, as seconds. */
export const NOW = 1_800_036_000

export interface Harness {
  app: ReturnType<typeof createTestApp>
  client: Client
  ui: ReturnType<typeof createUi>
  timers: FakeTimers
  quits: number[]
  /** Lets promises settle, then draws. */
  flush: () => Promise<void>
  screen: () => string
  press: (...keys: string[]) => Promise<void>
  type: (text: string) => Promise<void>
  /** Moves the clock on by `ms`, firing the timers due, then draws: what a person's pause does. */
  wait: (ms: number) => Promise<void>
  /** The last frame's drawing context: for calling view code the way the app does. */
  ctx: () => Ctx | null
}

export class FakeTimers implements Timers {
  time = NOW * 1000
  queue: { at: number; callback: () => void; id: number }[] = []
  next = 1
  now = () => this.time
  setTimeout = (callback: () => void, ms: number) => {
    const id = this.next++
    this.queue.push({ at: this.time + ms, callback, id })
    return id
  }
  clearTimeout = (handle: unknown) => {
    this.queue = this.queue.filter((item) => item.id !== handle)
  }
  advance(ms: number) {
    this.time += ms
    const due = this.queue.filter((item) => item.at <= this.time)
    this.queue = this.queue.filter((item) => item.at > this.time)
    for (const item of due) item.callback()
  }
}

export async function flushPromises() {
  for (let round = 0; round < 6; round++) await new Promise((resolve) => setImmediate(resolve))
}

export interface HarnessOptions extends DemoOptions {
  columns?: number
  rows?: number
  backend?: Backend
  env?: Record<string, string>
  colors?: "truecolor" | "256" | "16" | "none"
  start?: boolean
  /** Draws images as a terminal with the kitty graphics protocol would get them. */
  graphics?: boolean
  /** The palette now: other colours are a theme change. The built-in one by default. */
  palette?: () => Palette
  /** A Client that is not the demo's: the app lock and the uncertain-send file apply. Default true. */
  demo?: boolean
}

export async function harness(options: HarnessOptions = {}): Promise<Harness> {
  const timers = new FakeTimers()
  const backend = options.backend ?? new DemoBackend({ rich: options.rich ?? true, large: options.large ?? false, now: () => Math.floor(timers.time / 1000) })
  const client = new Client(backend, options.demo ?? true)
  client.now = () => timers.time
  const env = { OMAWHATSAPP_REDUCE_MOTION: "1", OMAWHATSAPP_IMAGES: "off", ...options.env }
  const ui = createUi(prefsFrom(env), timers)
  const quits: number[] = []
  const colors = options.colors ?? "truecolor"
  const palette = options.palette ?? (() => fallback)
  const view = createView({ client, ui, colors, palette, paletteStamp: () => JSON.stringify(palette()), quit: () => quits.push(Date.now()) })
  const app = createTestApp({ view: view.view, keys: view.keys, columns: options.columns ?? 120, rows: options.rows ?? 36, mouse: true, ...(options.graphics !== undefined ? { graphics: options.graphics } : {}) })
  installImages(ui, client, env, colors)
  view.attach(() => app.frame.redraw())
  client.subscribe(() => app.frame.redraw())
  const flush = async () => {
    await flushPromises()
    app.settle()
  }
  if (options.start !== false) {
    await client.start()
    await flush()
  }
  return {
    app, client, ui, timers, quits, flush,
    screen: () => app.screen().join("\n"),
    press: async (...keys: string[]) => {
      for (const key of keys) {
        app.press(key)
        await flush()
      }
    },
    type: async (text: string) => {
      app.type(text)
      await flush()
    },
    wait: async (ms: number) => {
      timers.advance(ms)
      await flush()
    },
    ctx: () => view.context(),
  }
}
