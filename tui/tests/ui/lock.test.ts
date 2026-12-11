// The app lock in the terminal, against a stand-in helper that keeps the shared lock the way the
// real one does (status, check, lock, verify, a throttle). The Client here is not the demo's: the
// demo is exempt from the lock.
import { DemoBackend } from "../../src/core/demo.ts"
import { BackendError } from "../../src/core/safe.ts"
import type { Reply } from "../../src/core/model.ts"
import { expect, test } from "../expect.ts"
import { harness, NOW } from "../harness.ts"

const PIN = "2468"

/** The demo's chats behind a helper with a shared app lock. Extends the demo so pictures are code-drawn. */
class LockBackend extends DemoBackend {
  enabled = true
  locked = false
  failures = 0
  retryAfter = 0
  timeout = 15
  old = false
  calls: { command: string; payload: Record<string, unknown> }[] = []
  constructor() {
    super({ rich: true, large: false, now: () => NOW })
  }
  summary() {
    return { app_lock_enabled: this.enabled, app_lock_locked: this.enabled && this.locked, app_lock_retry_after: this.retryAfter }
  }
  override async call(command: string, payload: Record<string, unknown> = {}): Promise<Reply> {
    this.calls.push({ command, payload: { ...payload } })
    if (command === "app-lock") {
      if (this.old) {
        const error = new BackendError("The installed helper does not support this.")
        error.unsupported = true
        throw error
      }
      const action = payload.action
      if (action === "status") return { ok: true, kind: "app-lock", ...this.summary() }
      if (action === "lock") {
        if (this.enabled) this.locked = true
        return { ok: true, kind: "app-lock", ...this.summary() }
      }
      if (action === "check" || action === "verify") {
        if (!this.enabled) throw new BackendError("App lock is not on.")
        if (this.retryAfter > 0) return { ok: true, kind: "app-lock", verified: false, ...this.summary() }
        const verified = payload.pin === PIN
        if (verified) this.failures = 0
        else if (++this.failures >= 5) this.retryAfter = 30
        if (verified && action === "verify") this.locked = false
        return { ok: true, kind: "app-lock", verified, ...this.summary() }
      }
      throw new BackendError("That app lock action is not supported.")
    }
    const reply = await super.call(command, payload)
    return command === "settings" ? { ...reply, ...this.summary(), app_lock_timeout: this.timeout } : reply
  }
  reads() {
    return this.calls.filter((call) => call.command !== "app-lock" && call.command !== "status").map((call) => call.command)
  }
}

async function locked(columns = 100, rows = 30, setup: (backend: LockBackend) => void = () => {}) {
  const backend = new LockBackend()
  setup(backend)
  const h = await harness({ columns, rows, backend, demo: false })
  return { h, backend }
}

test("with no lock set, the terminal starts as before after one cheap status call", async () => {
  const { h, backend } = await locked(100, 30, (b) => (b.enabled = false))
  expect(h.client.state.locked).toBe(false)
  expect(h.client.state.chats.length).toBeGreaterThan(0)
  const asks = backend.calls.filter((call) => call.command === "app-lock")
  expect(asks.map((call) => call.payload)).toEqual([{ action: "status" }])
  expect(backend.calls[0]!.command).toBe("app-lock")
  // Off, the poll still asks every 5 s (only `status`), and nothing else changes.
  for (let round = 0; round < 3; round++) {
    await h.wait(5000)
    h.client.lockPoll()
    await h.flush()
  }
  const polls = backend.calls.filter((call) => call.command === "app-lock")
  expect(polls).toHaveLength(4)
  expect(polls.every((call) => call.payload.action === "status")).toBe(true)
  expect(h.client.state.locked).toBe(false)
  expect(h.screen()).not.toContain("OmaWhatsApp is locked")
})

test("the lock turned on and engaged at the desktop covers a chat already open here", async () => {
  const { h, backend } = await locked(100, 30, (b) => (b.enabled = false))
  await h.press("alt+1")
  expect(h.client.state.messages.length).toBeGreaterThan(0)
  // Turned on at the desktop but not engaged yet: the terminal knows, and stays open.
  backend.enabled = true
  await h.wait(5000)
  h.client.lockPoll()
  await h.flush()
  expect(h.client.state.lockEnabled).toBe(true)
  expect(h.client.state.locked).toBe(false)
  // Then engaged (Lock now, or closing the window): the terminal is covered within one poll.
  backend.locked = true
  await h.wait(5000)
  h.client.lockPoll()
  await h.flush()
  expect(h.client.state.locked).toBe(true)
  expect(h.client.state.messages).toEqual([])
  expect(h.client.state.chats).toEqual([])
  expect(h.screen()).toContain("OmaWhatsApp is locked")
})

test("turned on and engaged in one step at the desktop, the lock still covers the terminal", async () => {
  const { h, backend } = await locked(100, 30, (b) => (b.enabled = false))
  await h.press("alt+1")
  backend.enabled = true
  backend.locked = true
  await h.wait(5000)
  h.client.lockPoll()
  await h.flush()
  expect(h.client.state.locked).toBe(true)
  expect(h.client.state.messages).toEqual([])
})

test("a helper that predates the lock counts as off; the demo never locks", async () => {
  const { h, backend } = await locked(100, 30, (b) => (b.old = true))
  expect(h.client.state.locked).toBe(false)
  expect(h.client.state.chats.length).toBeGreaterThan(0)
  // Asked once: a helper without `app-lock` is not asked again by the poll.
  for (let round = 0; round < 3; round++) {
    await h.wait(5000)
    h.client.lockPoll()
    await h.flush()
  }
  expect(backend.calls.filter((call) => call.command === "app-lock")).toHaveLength(1)
  const demo = await harness({ columns: 100, rows: 30 })
  demo.client.lock("", true)
  expect(demo.client.state.locked).toBe(false)
})

test("an enabled lock covers the terminal from the start: nothing is read until the PIN", async () => {
  const { h, backend } = await locked()
  expect(h.client.state.locked).toBe(true)
  expect(backend.reads()).toEqual([])
  const screen = h.screen()
  expect(screen).toContain("OmaWhatsApp is locked")
  for (const name of ["Omarchy Lab", "Sam Rivera", "Design team"]) expect(screen).not.toContain(name)
  // Shortcuts are swallowed: no finder, no palette, no quit dialog.
  await h.press("ctrl+k", "ctrl+p", "f6", "alt+1")
  expect(h.client.state.modal).toBe(null)
  expect(backend.reads()).toEqual([])
  // The PIN is masked, travels only in the check's payload, and is forgotten once sent.
  await h.type(PIN)
  expect(h.screen()).toContain("●●●●")
  expect(h.screen()).not.toContain(PIN)
  await h.press("enter")
  expect(h.ui.lockPin).toBe("")
  const checks = backend.calls.filter((call) => call.command === "app-lock" && call.payload.action !== "status")
  expect(checks).toEqual([{ command: "app-lock", payload: { action: "check", pin: PIN } }])
  expect(h.client.state.locked).toBe(false)
  expect(h.client.state.chats.length).toBeGreaterThan(0)
  // check, never verify: the desktop's lock is its own.
  expect(backend.calls.some((call) => call.payload.action === "verify")).toBe(false)
})

test("a wrong PIN says so, and the shared throttle's wait counts down without asking again", async () => {
  const { h, backend } = await locked()
  await h.type("1111")
  await h.press("enter")
  expect(h.client.state.locked).toBe(true)
  expect(h.screen()).toContain("That PIN is not right.")
  for (let tries = 0; tries < 4; tries++) {
    await h.type("0000")
    await h.press("enter")
  }
  expect(h.screen()).toContain("Try again in 30 s")
  const before = backend.calls.length
  await h.type(PIN)
  await h.press("enter")
  expect(backend.calls.length).toBe(before)
  expect(h.client.state.locked).toBe(true)
  await h.wait(10000)
  expect(h.screen()).toContain("Try again in 20 s")
})

test("the shared lock engaging covers the terminal and drops what it read", async () => {
  const { h, backend } = await locked()
  await h.type(PIN)
  await h.press("enter")
  await h.press("alt+1")
  expect(h.client.state.messages.length).toBeGreaterThan(0)
  const open = h.client.state.selected!.jid
  backend.locked = true
  await h.wait(5000)
  h.client.lockPoll()
  await h.flush()
  expect(h.client.state.locked).toBe(true)
  expect(h.client.state.chats).toEqual([])
  expect(h.client.state.messages).toEqual([])
  expect(h.client.state.selected).toBe(undefined)
  expect(h.client.cache.size).toBe(0)
  const reads = backend.reads().length
  await expect(h.client.call("messages", { account: "work", jid: "studio@g.us" })).rejects.toThrow("locked")
  await h.client.refresh()
  expect(backend.reads().length).toBe(reads)
  // Unlocked again, the chat that was open opens again.
  await h.type(PIN)
  await h.press("enter")
  expect(h.client.state.selected?.jid).toBe(open)
  // The desktop is still locked (check never unlocks it): that alone never covers the terminal again.
  await h.wait(5000)
  h.client.lockPoll()
  await h.flush()
  expect(h.client.state.locked).toBe(false)
  // The desktop unlocked, then locked again: that does.
  backend.locked = false
  await h.wait(5000)
  h.client.lockPoll()
  await h.flush()
  backend.locked = true
  await h.wait(5000)
  h.client.lockPoll()
  await h.flush()
  expect(h.client.state.locked).toBe(true)
})

test("idle for the shared timeout, the terminal locks itself and leaves the desktop alone", async () => {
  const { h, backend } = await locked(100, 30, (b) => (b.timeout = 1))
  await h.type(PIN)
  await h.press("enter")
  await h.press("alt+1")
  expect(h.client.lockTimeout).toBe(1)
  h.client.touch()
  await h.wait(59000)
  h.client.lockPoll()
  expect(h.client.state.locked).toBe(false)
  await h.wait(1000)
  h.client.lockPoll()
  expect(h.client.state.locked).toBe(true)
  expect(backend.calls.some((call) => call.payload.action === "lock")).toBe(false)
})

test("Lock now in the palette covers the terminal and locks the desktop too", async () => {
  const { h, backend } = await locked()
  await h.type(PIN)
  await h.press("enter")
  await h.press("ctrl+p")
  await h.type("lock now")
  expect(h.screen()).toContain("Lock now")
  await h.press("enter")
  await h.flush()
  expect(h.client.state.locked).toBe(true)
  expect(backend.calls.some((call) => call.payload.action === "lock")).toBe(true)
  expect(backend.locked).toBe(true)
})

test("the lock sheet is tappable: the keypad types, Unlock checks, Quit quits", async () => {
  const { h, backend } = await locked(100, 30)
  for (const digit of PIN) {
    const at = h.app.find(` ${digit} `)!
    h.app.click(at.x + 1, at.y)
    await h.flush()
  }
  expect(h.ui.lockPin).toBe(PIN)
  const unlock = h.app.find("Unlock")!
  h.app.click(unlock.x, unlock.y)
  await h.flush()
  expect(h.client.state.locked).toBe(false)
  expect(backend.calls.some((call) => call.payload.action === "check" && call.payload.pin === PIN)).toBe(true)
  h.client.lock("")
  await h.flush()
  const quit = h.app.find("Quit")!
  h.app.click(quit.x, quit.y)
  await h.flush()
  expect(h.quits.length).toBe(1)
})

test("locking deletes every picture a kitty terminal holds", async () => {
  const backend = new LockBackend()
  const h = await harness({ columns: 120, rows: 36, backend, demo: false, graphics: true, env: { OMAWHATSAPP_IMAGES: "kitty" } })
  await h.type(PIN)
  await h.press("enter")
  await h.press("alt+3")
  for (let round = 0; round < 4; round++) await h.wait(200)
  const sent = h.app.graphics()
  const ids = new Set(Array.from(sent.matchAll(/a=t,[^;]*\bi=(\d+)/g), (match) => match[1]!))
  expect(ids.size).toBeGreaterThan(0)
  h.client.lock("")
  await h.flush()
  h.app.frame.redraw()
  await h.flush()
  const deleted = h.app.graphics()
  for (const id of ids) expect(deleted).toContain(`a=d,d=I,i=${id},`)
  expect(h.screen()).toContain("OmaWhatsApp is locked")
})

test("the lock sheet opens to its full height, keypad above its buttons, with nothing to close it", async () => {
  const { h } = await locked(80, 24)
  await h.wait(1000)
  const unlock = h.app.find("Unlock")!
  for (const digit of "1234567890") expect(h.app.find(` ${digit} `)!.y).toBeLessThan(unlock.y)
  const title = h.app.find("OmaWhatsApp is locked")!
  const header = h.screen().split("\n")[title.y]!
  expect(header).not.toContain("×")
})

for (const route of ["poll", "check"]) {
  test(`a shared lock engages again after disable via ${route}`, async () => {
    const { h, backend } = await locked(100, 30, (b) => (b.locked = true))
    backend.enabled = false
    if (route === "check") await h.client.unlock(PIN)
    else await h.client.lockStatus()
    await h.flush()
    expect(h.client.state.locked).toBe(false)
    await h.press("alt+1")
    expect(h.client.state.messages.length).toBeGreaterThan(0)

    backend.enabled = true
    await h.wait(5000)
    h.client.lockPoll()
    await h.flush()
    expect(h.client.state.locked).toBe(true)
    expect(h.client.state.chats).toEqual([])
    expect(h.client.state.messages).toEqual([])
  })
}
