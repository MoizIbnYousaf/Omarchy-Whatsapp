import { spawn } from "node:child_process"
import { colorDepthOf, createImage, createRenderer, createTestApp, drawImage, runApp } from "tui"
import { agentServer } from "tui/agent"
import { HelperBackend } from "./core/bridge.ts"
import { DemoBackend } from "./core/demo.ts"
import { Client } from "./core/model.ts"
import { createPresenceLook, createStoreLook, storeDirectoriesFrom, STORE_LOOK_MS } from "./core/storewatch.ts"
import { createPaletteSource, oscQueries, themeMode, themePath, themeStamp, readThemeOrNull } from "./core/theme.ts"
import { allowAgent } from "./ui/agent-policy.ts"
import { createView } from "./ui/app.ts"
import { REVIEW_SETTLE_MS } from "./ui/dialogs.ts"
import { applyGraphics, drawSample, imageMode, imagesFarewell, installImages } from "./ui/images.ts"
import { createUi, prefsFrom } from "./ui/state.ts"
import { launchMode } from "./launch.ts"
import { installEndings } from "./endings.ts"

// The terminal client's lifecycle: one Client for the whole run, and a
// terminal app that can step aside for an account-link handoff and come back.

const argv = process.argv.slice(2)
const has = (flag: string) => argv.includes(flag)

if (has("--help") || has("-h")) {
  process.stdout.write(`OmaWhatsApp terminal

  omawhatsapp tui              local history, through the private helper
  omawhatsapp tui --demo       synthetic chats only; nothing reaches WhatsApp
  omawhatsapp tui --demo --demo-large   adds a 50,000-message chat
  omawhatsapp tui --demo --agent        lets an AI agent drive the demo (tui/agent)
  omawhatsapp tui --bench      measures frame times on the large demo, then exits
  omawhatsapp tui --self-check drives the demo headlessly and checks the exact helper payloads
  omawhatsapp tui --graphics-check   says how pictures draw here and shows a synthetic one

Keys: F1 in the app. Ctrl+P runs any command.
`)
  process.exit(0)
}

if (has("--graphics-check")) {
  process.exit(graphicsCheck())
}

const gate = launchMode(argv)
if (gate.error) {
  process.stderr.write(gate.error + "\n")
  process.exit(2)
}
const demo = has("--demo") || has("--bench") || has("--self-check")
const helper = process.env.OMAW_TUI_HELPER ?? ""
if (!demo && !helper && gate.mode !== "mcp") {
  process.stderr.write("Launch with `omawhatsapp tui`, or use --demo for synthetic data.\n")
  process.exit(2)
}

const server = gate.mode === "agent" || gate.mode === "mcp" ? agentServer({ name: "omawhatsapp-tui", allow: (action) => allowAgent(action, client) }) : undefined
// `omawhatsapp tui mcp` is the MCP side of a running `--demo --agent` app: it never takes the
// terminal, and it ends when its client closes stdin.
if (gate.mode === "mcp") {
  if (!server?.serve()) {
    process.stderr.write("No running `omawhatsapp tui --demo --agent` app to connect to.\n")
    process.exit(1)
  }
  await new Promise<void>((resolve) => {
    process.stdin.once("end", resolve)
  })
  process.exit(0)
}

// A failed promise nobody awaited is a notice, never a crash that leaves the terminal raw.
process.on("unhandledRejection", (reason) => {
  try {
    client.fail(reason)
    app?.redraw()
  } catch {
    // Nothing more to do: the app keeps running.
  }
})

const nowSeconds = () => Math.floor(Date.now() / 1000)
const backend = demo ? new DemoBackend({ rich: true, large: has("--demo-large") || has("--bench"), now: nowSeconds }) : new HelperBackend(helper)
const client: Client = new Client(backend, demo)
// A send whose outcome is unknown stays locked across restarts until /reviewed. Never in the demo.
if (!demo) {
  const state = process.env.XDG_STATE_HOME?.startsWith("/") ? process.env.XDG_STATE_HOME : `${process.env.HOME ?? ""}/.local/state`
  client.uncertainFile = `${state}/omawhatsapp/terminal-uncertain.json`
  client.loadUncertain()
}
const ui = createUi(prefsFrom(process.env))
const colors = colorDepthOf(process.env)
const theme = themePath(process.env)
// Omarchy's palette first; the terminal's own colours may replace it once it answers (OMAWHATSAPP_THEME).
const source = createPaletteSource(themeMode(process.env), () => readThemeOrNull(theme), () => String(themeStamp(theme)))
const palette = source.palette()
let finished: (code: number) => void = () => {}
const done = new Promise<number>((resolve) => {
  finished = resolve
})
let exiting = false
let app: ReturnType<typeof runApp> | null = null

const view = createView({ client, ui, colors, palette: source.palette, paletteStamp: source.stamp, quit, onReply: (text) => {
  if (source.reply(text)) app?.redraw()
} })

function quit(code = 0) {
  if (exiting) return
  cleanup()
  finished(code)
}

/** Closes the client, gives the screen back and deletes this run's pictures, once. */
function cleanup() {
  if (!exiting) {
    exiting = true
    client.close()
    app?.stop()
  }
  forgetGraphics()
}

/** Deletes every picture this run sent a kitty terminal, once the app has given the screen back. */
function forgetGraphics() {
  const out = imagesFarewell(ui)
  if (out && process.stdout.isTTY) process.stdout.write(out)
}

if (has("--bench")) {
  const problem = await bench()
  if (problem) process.stderr.write(`bench failed: ${problem}\n`)
  process.exit(problem ? 1 : 0)
}
if (has("--self-check")) {
  const problem = await selfCheck()
  process.stdout.write(problem ? `self-check failed: ${problem}\n` : "self-check ok\n")
  process.exit(problem ? 1 : 0)
}

function start() {
  const running = runApp({ view: view.view, keys: view.keys, colors, mouse: true, ...(server ? { agent: server } : {}) })
  applyGraphics(running, imageMode(process.env, colors, ui.prefs))
  view.attach(running.redraw)
  client.osc52 = (text) => running.frame.copy(text)
  void running.done().then((code) => {
    // Only an unhandled interrupt ends the app this way; a handoff stops it on purpose.
    if (!handingOff) quit(code)
  })
  return running
}

let handingOff = false
client.interactiveLink = async (token) => {
  handingOff = true
  app?.stop()
  forgetGraphics()
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(helper, ["link-token", token], { stdio: "inherit" })
      child.once("error", () => reject(new Error("The account linking helper could not start.")))
      child.once("close", (code) => (code === 0 ? resolve() : reject(new Error("Account linking did not complete. No retry was started."))))
    })
  } finally {
    handingOff = false
    if (!exiting) app = start()
  }
}

client.subscribe(() => app?.redraw())
let wasBusy = false
client.subscribe(() => {
  // After a write, look again sooner: the helper confirms what WhatsApp did.
  if (wasBusy && !client.state.busy) setTimeout(() => void client.refresh(), 2000)
  wasBusy = client.state.busy
})

// SIGTERM, SIGHUP, SIGINT and SIGQUIT quit; the exit event and a crash clean up the same way.
// scriptc lowers `process.on` only with a literal event, never `process` passed as a value.
const endingEvents = {
  on(event: string, listener: () => void) {
    if (event === "SIGTERM") process.on("SIGTERM", listener)
    else if (event === "SIGHUP") process.on("SIGHUP", listener)
    else if (event === "SIGINT") process.on("SIGINT", listener)
    else if (event === "SIGQUIT") process.on("SIGQUIT", listener)
    else if (event === "exit") process.on("exit", listener)
    else if (event === "uncaughtException") process.on("uncaughtException", listener)
  },
  exit(code?: number) {
    process.exit(code)
  },
}
installEndings(endingEvents, { quit, cleanup })
process.on("SIGUSR1" as "SIGINT", () => reloadTheme(true))

function reloadTheme(force = false) {
  if (source.reload(force)) app?.redraw()
}

/** Asks the terminal for its colours (OSC 10, 11 and 4): at start, on a resize and when it gets the focus back. */
function queryPalette() {
  if (!source.asks || exiting || handingOff || !process.stdout.isTTY || !process.stdin.isTTY) return
  source.asked()
  process.stdout.write(oscQueries())
}

// The replies, and the focus coming back, straight from the terminal: tui keeps focus reports to
// itself, and an open dialog would take a reply as a key.
const OSC_REPLY = /\x1b\](10|11|4;\d{1,2});([^\x07\x1b]{1,40})(?:\x07|\x1b\\)/g
function watchTerminal(chunk: Uint8Array) {
  // Bytes: stdin has no encoding set, so a reply arrives as raw bytes, read one byte a character.
  const text = Buffer.from(chunk).toString("latin1")
  if (text.length > 65536) return
  let changed = false
  for (const match of text.matchAll(OSC_REPLY)) {
    if (source.reply(`${match[1]};${match[2]}`)) changed = true
  }
  if (changed) app?.redraw()
  if (text.includes("\x1b[I")) queryPalette()
}

app = start()
if (source.asks && process.stdin.isTTY) {
  process.stdin.on("data", watchTerminal)
  process.stdout.on("resize", queryPalette)
  queryPalette()
}
installImages(ui, client, process.env, colors)
// The poll never runs during a write, a recording or a dialog, and waits longer after failures.
// It also asks after the shared app lock while it is on, and locks this terminal when it has been
// idle for the shared timeout.
const poll = setInterval(() => {
  if (exiting || handingOff) return
  client.lockPoll()
  if (client.pollDue()) void client.refresh()
}, 5000)
// Any input at all (a key, a tap, the wheel) is use: the idle timeout starts again.
client.touch()
if (!demo) process.stdin.on("data", () => client.touch())
const themeWatch = setInterval(() => reloadTheme(), 2000)
// New messages show within a fraction of a second: a quick look at each store's database and WAL
// (size and time only) refreshes when one changes; the 5 s poll above stays as the backstop.
client.storeDirs = storeDirectoriesFrom([], process.env)
client.onStatus = (reply) => {
  const listed = storeDirectoriesFrom(reply.accounts, process.env)
  if (listed.length) client.storeDirs = listed
  client.setAccountStores(reply.accounts)
}
const storeLook = createStoreLook(() => client.storeDirs, () => {
  if (!exiting && !handingOff) client.storeChanged()
})
// Who is typing comes from each store's presence.json, as the desktop reads it; never sent from here.
const presenceLook = createPresenceLook(() => client.storeDirs, (store, text) => client.applyPresence(store, text))
const storeWatch = demo ? undefined : setInterval(() => {
  storeLook()
  presenceLook()
  client.presenceTick()
}, STORE_LOOK_MS)
void client.start().then(() => app?.redraw())

const code = await done
clearInterval(poll)
clearInterval(themeWatch)
if (storeWatch) clearInterval(storeWatch)
process.exit(code)

/**
 * Frame times on the large demo: scrolls, pages back through all 50,000 messages, scrolls again
 * and types. p99 must stay under 4 ms (OMAWHATSAPP_BENCH_P99). A pass that misses is run again,
 * up to three times, so another process stealing the CPU can't fail it; every pass is printed.
 */
async function bench() {
  const budget = Number(process.env.OMAWHATSAPP_BENCH_P99 ?? 4)
  let problem = ""
  for (let attempt = 1; attempt <= 3; attempt++) {
    const result = await benchOnce()
    process.stdout.write(`pass ${attempt}: ${result.line}\n`)
    if (result.loaded < 50000) return `only ${result.loaded} of 50000 messages loaded`
    for (const item of result.cases) process.stdout.write(`  ${item.line}\n`)
    const over = result.cases.find((item) => item.p99 > budget)
    if (result.p99 <= budget && !over) {
      problem = ""
      break
    }
    problem = over ? `${over.name}: p99 ${over.p99.toFixed(2)} ms is over the ${budget} ms budget` : `p99 ${result.p99.toFixed(2)} ms is over the ${budget} ms budget`
  }
  return problem || (await benchImages()) || benchSizes()
}

/**
 * Pictures in view: the same scrolls through the demo's picture chats with pictures as text
 * cards, then in half blocks. Half blocks may cost at most 10% more at p99 (or 0.1 ms, below
 * which the clock is noise). Also prints what a kitty terminal's first picture costs to send.
 */
async function benchImages() {
  let problem = ""
  for (let attempt = 1; attempt <= 3; attempt++) {
    const off = await benchImagesOnce("off")
    const blocks = await benchImagesOnce("blocks")
    const over = blocks.p99 / Math.max(0.001, off.p99) - 1
    process.stdout.write(`images pass ${attempt}: cards ${off.line} · half blocks ${blocks.line} · ${over >= 0 ? "+" : ""}${(over * 100).toFixed(1)}%\n`)
    if (blocks.p99 <= off.p99 * 1.1 || blocks.p99 - off.p99 <= 0.1) {
      problem = ""
      break
    }
    problem = `pictures in view cost ${(over * 100).toFixed(1)}% more at p99, over the 10% budget`
  }
  for (const [width, height] of [[256, 192], [768, 576]] as const) {
    const pixels = new Uint8Array(width * height * 4)
    for (let at = 0; at < pixels.length; at++) pixels[at] = (at * 37) & 255
    const image = createImage(pixels, width, height)
    const rect = { x: 0, y: 0, columns: Math.round(width / 8), rows: Math.round(height / 16) }
    let shown = false
    // A real frame (the test app's), not a stand-in: the native build checks a Frame's whole layout.
    const kitty = createTestApp({ columns: 120, rows: 40, graphics: true, view: (frame) => {
      if (shown) drawImage(frame, rect, image)
    } })
    shown = true
    kitty.frame.redraw()
    const start = performance.now()
    kitty.settle()
    const ms = performance.now() - start
    const bytes = kitty.graphics().length
    process.stdout.write(`kitty first draw ${width}x${height}: ${ms.toFixed(1)} ms, ${Math.round(bytes / 1024)} KB sent\n`)
  }
  return problem
}

async function benchImagesOnce(images: "off" | "blocks") {
  const env = { OMAWHATSAPP_REDUCE_MOTION: "1", OMAWHATSAPP_IMAGES: images }
  const benchClient = new Client(new DemoBackend({ rich: true, large: false, now: () => 1_800_000_000 }), true)
  benchClient.now = () => 1_800_000_000_000
  const benchUi = createUi(prefsFrom(env))
  const benchView = createView({ client: benchClient, ui: benchUi, colors: "truecolor", palette: () => palette, quit: () => {} })
  const test = createTestApp({ view: benchView.view, keys: benchView.keys, columns: 160, rows: 48 })
  benchView.attach(() => test.frame.redraw())
  benchClient.subscribe(() => test.frame.redraw())
  installImages(benchUi, benchClient, env, "truecolor")
  await benchClient.start()
  const times: number[] = []
  const measure = (step: () => void) => {
    const start = performance.now()
    step()
    test.settle()
    times.push(performance.now() - start)
  }
  // Lets every picture in view decode before frames are measured: this measures drawing them.
  const warm = async () => {
    for (let round = 0; round < 20; round++) {
      await new Promise((resolve) => setImmediate(resolve))
      test.settle()
    }
  }
  let cells = 0
  for (const jid of ["design@g.us", "studio@g.us"]) {
    const chat = benchClient.state.chats.find((item) => item.jid === jid)
    if (!chat) continue
    await benchClient.choose(chat)
    benchClient.set({ focus: "messages" })
    test.settle()
    for (let lap = 0; lap < 4; lap++) {
      for (let index = 0; index < 30; index++) {
        test.press("up")
        await warm()
      }
      cells += test.screen().join("").split("▀").length - 1
      for (let index = 0; index < 30; index++) measure(() => test.press("down"))
      for (let index = 0; index < 30; index++) measure(() => test.press("up"))
      for (let index = 0; index < 30; index++) measure(() => test.press("down"))
    }
  }
  times.sort((a, b) => a - b)
  const pick = (q: number) => times[Math.min(times.length - 1, Math.floor(q * times.length))]!
  benchClient.close()
  return { line: `p50 ${pick(0.5).toFixed(2)} ms p99 ${pick(0.99).toFixed(2)} ms (${times.length} frames, ${Math.round(cells / 8)} picture cells a lap)`, p99: pick(0.99) }
}

async function benchOnce() {
  const benchClient = new Client(new DemoBackend({ rich: true, large: true, now: () => 1_800_000_000 }), true)
  benchClient.now = () => 1_800_000_000_000
  const benchUi = createUi(prefsFrom({ OMAWHATSAPP_REDUCE_MOTION: "1" }))
  const benchView = createView({ client: benchClient, ui: benchUi, colors: "truecolor", palette: () => palette, quit: () => {} })
  const test = createTestApp({ view: benchView.view, keys: benchView.keys, columns: 160, rows: 48 })
  benchView.attach(() => test.frame.redraw())
  benchClient.subscribe(() => test.frame.redraw())
  await benchClient.start()
  const bench = benchClient.state.chats.find((chat) => chat.jid === "bench@example.invalid")!
  await benchClient.choose(bench)
  benchClient.set({ focus: "messages" })
  test.settle()
  const times: number[] = []
  const measure = (step: () => void) => {
    const start = performance.now()
    step()
    test.settle()
    times.push(performance.now() - start)
  }
  for (let index = 0; index < 300; index++) measure(() => test.press("up"))
  // Every older page, until all 50,000 are loaded, with a frame after each.
  for (let index = 0; index < 400 && benchClient.state.messages.length < 50000; index++) {
    await benchClient.loadMessages(true)
    measure(() => test.press("pageup"))
  }
  for (let index = 0; index < 300; index++) measure(() => test.press("down"))
  for (let index = 0; index < 100; index++) measure(() => test.press("pagedown"))
  benchClient.set({ focus: "compose" })
  for (const char of "Synthetic benchmark typing with emoji 👩‍💻 and 中文") measure(() => test.type(char))
  const loaded = benchClient.state.messages.length
  // Find on all 50,000: each keystroke, then each frame of the scan until it is done.
  benchClient.set({ focus: "messages" })
  test.settle()
  const find: number[] = []
  const frameOf = (into: number[], step: () => void) => {
    const start = performance.now()
    step()
    test.settle()
    into.push(performance.now() - start)
  }
  frameOf(find, () => test.press("ctrl+f"))
  for (const char of "bench message") {
    frameOf(find, () => test.type(char))
    for (let frame = 0; frame < 200 && benchUi.find.value && test.frame.animating; frame++) frameOf(find, () => test.advance(16))
  }
  for (let index = 0; index < 50; index++) frameOf(find, () => test.press("enter"))
  benchClient.close()
  const cases = [summary("find on 50k", find), await benchVeil()]
  const all = summary("frames", times)
  const line = `frames ${times.length} · loaded ${loaded} messages · p50 ${all.p50.toFixed(2)} ms · p95 ${all.p95.toFixed(2)} ms · p99 ${all.p99.toFixed(2)} ms · max ${all.max.toFixed(2)} ms`
  return { line, loaded, p99: all.p99, cases }
}

/** A case's frame times as percentiles, and the line that reports them. */
function summary(name: string, values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b)
  const pick = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0
  const p99 = pick(0.99)
  return { name, p50: pick(0.5), p95: pick(0.95), p99, max: pick(1), line: `${name}: frames ${sorted.length} · p50 ${pick(0.5).toFixed(2)} ms · p95 ${pick(0.95).toFixed(2)} ms · p99 ${p99.toFixed(2)} ms · max ${pick(1).toFixed(2)} ms` }
}

/** A sheet's veil and rise at 200×60, with motion on: every frame of opening and closing the palette. */
async function benchVeil() {
  const veilClient = new Client(new DemoBackend({ rich: true, now: () => 1_800_000_000 }), true)
  veilClient.now = () => 1_800_000_000_000
  const veilUi = createUi(prefsFrom({ OMAWHATSAPP_REDUCE_MOTION: "0" }))
  const veilView = createView({ client: veilClient, ui: veilUi, colors: "truecolor", palette: () => palette, quit: () => {} })
  const test = createTestApp({ view: veilView.view, keys: veilView.keys, columns: 200, rows: 60 })
  veilView.attach(() => test.frame.redraw())
  veilClient.subscribe(() => test.frame.redraw())
  await veilClient.start()
  test.settle()
  const times: number[] = []
  const frame = (step: () => void) => {
    const start = performance.now()
    step()
    test.settle()
    times.push(performance.now() - start)
  }
  for (let round = 0; round < 40; round++) {
    frame(() => test.press("ctrl+p"))
    for (let index = 0; index < 20; index++) frame(() => test.advance(16))
    frame(() => test.press("escape"))
    test.advance(16)
  }
  veilClient.close()
  return summary("veil at 200x60", times)
}

/**
 * Frames the redesign must keep cheap, on the large demo: a resize that keeps the bubble width,
 * and back; frames with the details open beside a 120-column chat; frames on a 45x30 phone; and
 * how often an idle composer redraws. Each is printed; one over its budget fails the bench.
 */
async function benchSizes() {
  const sizeClient = new Client(new DemoBackend({ rich: true, large: true, now: () => 1_800_000_000 }), true)
  sizeClient.now = () => 1_800_000_000_000
  const sizeUi = createUi(prefsFrom({ OMAWHATSAPP_REDUCE_MOTION: "1" }))
  const sizeView = createView({ client: sizeClient, ui: sizeUi, colors: "truecolor", palette: () => palette, quit: () => {} })
  const test = createTestApp({ view: sizeView.view, keys: sizeView.keys, columns: 132, rows: 40 })
  sizeView.attach(() => test.frame.redraw())
  sizeClient.subscribe(() => test.frame.redraw())
  await sizeClient.start()
  const chat = sizeClient.state.chats.find((item) => item.jid === "bench@example.invalid")!
  await sizeClient.choose(chat)
  for (let index = 0; index < 4; index++) await sizeClient.loadMessages(true)
  sizeClient.set({ focus: "messages" })
  test.settle()
  const worst = (steps: number, step: (index: number) => void) => {
    let most = 0
    for (let index = 0; index < steps; index++) {
      const start = performance.now()
      step(index)
      test.settle()
      most = Math.max(most, performance.now() - start)
    }
    return most
  }
  // Warm both widths once, then time going one column narrower and back: same bubble width.
  test.resize(131, 40)
  test.settle()
  test.resize(132, 40)
  test.settle()
  const narrower = worst(10, () => test.resize(131, 40) )
  const back = worst(10, (index) => test.resize(index % 2 ? 131 : 132, 40))
  test.resize(120, 36)
  test.press("f4")
  test.settle()
  const details = worst(120, (index) => test.press(index % 2 ? "down" : "up"))
  test.press("f4")
  test.resize(45, 30)
  test.settle()
  const phone = worst(120, (index) => test.press(index % 2 ? "down" : "up"))
  // An idle composer: nothing changes for a second, so at most a caret blink or two may draw.
  test.resize(120, 36)
  sizeClient.set({ focus: "compose" })
  test.settle()
  const before = test.frame.generation
  await new Promise((resolve) => setTimeout(resolve, 1000))
  test.settle()
  const idle = test.frame.generation - before
  sizeClient.close()
  process.stdout.write(`sizes: resize keeping the bubble width ${narrower.toFixed(2)} ms · back ${back.toFixed(2)} ms · details open at 120x36 ${details.toFixed(2)} ms · 45x30 ${phone.toFixed(2)} ms · idle composer ${idle} frames/s\n`)
  if (narrower >= 5 || back >= 5) return `a resize keeping the bubble width took ${Math.max(narrower, back).toFixed(2)} ms, over 5 ms`
  if (details >= 8) return `a frame with the details open took ${details.toFixed(2)} ms, over 8 ms`
  if (idle > 3) return `an idle composer drew ${idle} frames in a second, over 3`
  return ""
}

/**
 * Drives the synthetic demo headlessly through review-and-send, a reply and a reaction, and
 * compares the exact payloads the helper would receive. The launcher runs it before it trusts a
 * native build, so a compiler difference can never change what reaches WhatsApp.
 */
async function selfCheck(): Promise<string> {
  const now = 1_800_036_000
  const demoBackend = new DemoBackend({ rich: true, now: () => now })
  const seen: string[] = []
  const reads = new Set(["chats", "messages", "settings", "status", "contacts-search", "members"])
  const checkClient = new Client({
    call: async (command, payload = {}) => {
      if (!reads.has(command)) seen.push(command + " " + canonical(payload))
      return demoBackend.call(command, payload)
    },
  }, true)
  checkClient.now = () => now * 1000
  const checkUi = createUi(prefsFrom({ OMAWHATSAPP_REDUCE_MOTION: "1" }))
  const checkView = createView({ client: checkClient, ui: checkUi, colors: "truecolor", palette: () => palette, quit: () => {} })
  const test = createTestApp({ view: checkView.view, keys: checkView.keys, columns: 100, rows: 30 })
  checkView.attach(() => test.frame.redraw())
  checkClient.subscribe(() => test.frame.redraw())
  const settle = async () => {
    for (let index = 0; index < 5; index++) await new Promise((resolve) => setTimeout(resolve, 0))
    test.settle()
  }
  // A review takes Enter only once it has shown for REVIEW_SETTLE_MS: pause as a person would.
  const pause = () => new Promise((resolve) => setTimeout(resolve, REVIEW_SETTLE_MS + 20))
  await checkClient.start()
  await settle()
  test.type("Synthetic check 👩‍💻 *bold*")
  await settle()
  test.press("enter")
  await settle()
  if (!test.screen().join("\n").includes("Review before sending")) return "the review did not open"
  await pause()
  test.press("enter")
  await settle()
  test.press("escape")
  await settle()
  test.press("r")
  await settle()
  test.type("on it")
  await settle()
  test.press("enter")
  await settle()
  await pause()
  test.press("enter")
  await settle()
  const sent = checkClient.state.messages.at(-1)?.id ?? ""
  test.press("escape")
  await settle()
  test.type("+")
  await settle()
  test.press("enter")
  await settle()
  checkClient.close()
  const expected = [
    'send {"account":"work","jid":"studio@g.us","text":"Synthetic check 👩‍💻 *bold*","mentions":[]}',
    `send {"account":"work","jid":"studio@g.us","text":"on it","reply_id":"${checkClient.state.messages.at(-2)?.id ?? ""}","mentions":[]}`,
    `react {"account":"work","jid":"studio@g.us","id":"${sent}","emoji":"👍"}`,
  ]
  for (let index = 0; index < expected.length; index++) {
    const space = expected[index]!.indexOf(" ")
    expected[index] = expected[index]!.slice(0, space) + " " + canonical(JSON.parse(expected[index]!.slice(space + 1)) as Record<string, unknown>)
    if (seen[index] !== expected[index]) return `payload ${index + 1} was ${seen[index] ?? "missing"}`
  }
  if (seen.length !== expected.length) return `expected ${expected.length} writes, saw ${seen.length}`
  return ""
}

/** JSON with sorted keys at every depth: the helper reads fields by name, so order is not part of the contract. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]"
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>
    return "{" + Object.keys(record).sort().filter((key) => record[key] !== undefined).map((key) => JSON.stringify(key) + ":" + canonical(record[key])).join(",") + "}"
  }
  return JSON.stringify(value)
}

/**
 * Says how this terminal draws pictures, and why, then shows a synthetic landscape that way: a
 * person can see whether kitty placeholders or half blocks really show. Reads no media, and
 * starts neither the helper nor the app.
 */
function graphicsCheck() {
  const env = process.env
  const colors = colorDepthOf(env)
  const prefs = prefsFrom(env)
  const mode = imageMode(env, colors, prefs)
  const why = [
    `TERM=${env.TERM ?? ""}`,
    `colours ${colors}`,
    env.TMUX ? "inside tmux" : "",
    env.NO_COLOR ? "NO_COLOR set" : "",
    prefs.images !== "auto" ? `OMAWHATSAPP_IMAGES=${prefs.images}` : "",
    `cell ${prefs.cell.w}x${prefs.cell.h}`,
  ].filter(Boolean).join(", ")
  const lines = [`images: ${mode}`, `because: ${why}`]
  if (mode === "off" || !process.stdout.isTTY) {
    lines.push(mode === "off" ? "Pictures show as text cards here." : "Not a terminal: no sample drawn.")
    process.stdout.write(lines.join("\n") + "\n")
    return 0
  }
  const rect = { x: 2, y: 0, columns: 32, rows: 9 }
  // A real frame (the test app's), not a stand-in: the native build checks a Frame's whole layout.
  const sample = createTestApp({ columns: rect.columns + 4, rows: rect.rows, graphics: mode === "kitty", view: (frame) => {
    drawSample(frame, rect, mode, prefs.cell, 0x000000)
  } })
  const renderer = createRenderer(sample.frame.styles, { colors, inline: true })
  process.stdout.write(lines.join("\n") + "\n\n")
  process.stdout.write(sample.graphics())
  process.stdout.write(renderer.render(sample.frame.cells, null))
  process.stdout.write(renderer.leave())
  process.stdout.write(`\n\nA moon over mountains above means pictures work in ${mode === "kitty" ? "kitty graphics" : "half blocks"}.\n`)
  if (mode === "kitty") {
    process.stdout.write("Empty or garbled cells instead: set OMAWHATSAPP_IMAGES=blocks.\n")
  }
  return 0
}
