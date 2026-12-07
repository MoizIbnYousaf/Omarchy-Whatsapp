// The quick store look: what marks a change, which directories, and what the Client does with it.
import { mkdtempSync, rmSync, writeFileSync, utimesSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DemoBackend } from "../../src/core/demo.ts"
import { Client, type Reply } from "../../src/core/model.ts"
import { createStoreLook, storeDirectoriesFrom, storeMark } from "../../src/core/storewatch.ts"
import { expect, test } from "../expect.ts"

test("the marker changes with a write to the database or its WAL, and only then", () => {
  const dir = mkdtempSync(join(tmpdir(), "omaw-store-"))
  try {
    const empty = storeMark([dir])
    expect(empty).toBe("-;-;")
    writeFileSync(join(dir, "wacli.db"), "x")
    const db = storeMark([dir])
    expect(db).not.toBe(empty)
    expect(storeMark([dir])).toBe(db)
    writeFileSync(join(dir, "wacli.db-wal"), "y")
    const wal = storeMark([dir])
    expect(wal).not.toBe(db)
    // Other files (presence, media, the lock file) never count.
    writeFileSync(join(dir, "presence.json"), "{}")
    writeFileSync(join(dir, "wacli.db-shm"), "z")
    expect(storeMark([dir])).toBe(wal)
    // Same size, later time: still a change.
    utimesSync(join(dir, "wacli.db-wal"), new Date(), new Date(Date.now() + 5000))
    expect(storeMark([dir])).not.toBe(wal)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the look stays quiet on its first pass and calls once per change", () => {
  let size = 1
  let changes = 0
  const look = createStoreLook(() => ["/synthetic/store"], () => changes++, () => ({ size, mtimeMs: 1 }))
  look()
  look()
  expect(changes).toBe(0)
  size = 2
  look()
  look()
  expect(changes).toBe(1)
})

test("store directories come from the status accounts, else the default, and only as plain absolute paths", () => {
  const env = { HOME: "/home/synthetic" }
  expect(storeDirectoriesFrom([], env)).toEqual(["/home/synthetic/.local/state/wacli"])
  expect(storeDirectoriesFrom([], { ...env, XDG_STATE_HOME: "/state" })).toEqual(["/state/wacli"])
  expect(storeDirectoriesFrom([], { ...env, WACLI_STORE_DIR: "/custom" })).toEqual(["/custom"])
  expect(storeDirectoriesFrom([{ store: "/a" }, { store: "/b" }, { store: "/a" }, { store: "relative" }], env)).toEqual(["/a", "/b"])
  expect(storeDirectoriesFrom([{ store: "/a/../etc" }, { store: "/b\u001b]52" }], env)).toEqual([])
  expect(storeDirectoriesFrom("not a list", {})).toEqual([])
})

/** The demo's chats behind a helper that counts chat reads and can hold one open. */
function counting() {
  const demo = new DemoBackend()
  let chats = 0
  let hold: Promise<void> | undefined
  const backend = {
    async call(command: string, payload: Record<string, unknown> = {}): Promise<Reply> {
      if (command === "chats") {
        chats++
        if (hold) await hold
      }
      return demo.call(command, payload)
    },
  }
  return { backend, reads: () => chats, holdNext: () => { let release!: () => void; hold = new Promise((r) => (release = r)); return () => { hold = undefined; release() } } }
}

test("a store change refreshes at once, runs one more after a refresh in flight, and waits under a dialog or the lock", async () => {
  const { backend, reads, holdNext } = counting()
  const c = new Client(backend)
  await c.refresh()
  const start = reads()
  c.storeChanged()
  await new Promise((r) => setTimeout(r, 0))
  expect(reads()).toBe(start + 1)
  // Changes during a refresh fold into one more refresh after it.
  const release = holdNext()
  const inFlight = c.refresh()
  c.storeChanged()
  c.storeChanged()
  release()
  await inFlight
  await new Promise((r) => setTimeout(r, 0))
  expect(reads()).toBe(start + 3)
  // A dialog open: the change waits for the poll, as before.
  c.set({ modal: "commands" })
  c.storeChanged()
  await new Promise((r) => setTimeout(r, 0))
  expect(reads()).toBe(start + 3)
  c.set({ modal: null })
  c.set({ locked: true })
  c.storeChanged()
  await new Promise((r) => setTimeout(r, 0))
  expect(reads()).toBe(start + 3)
})

test("the demo never looks at stores", async () => {
  const { backend, reads } = counting()
  const c = new Client(backend, true)
  c.storeChanged()
  await new Promise((r) => setTimeout(r, 0))
  expect(reads()).toBe(0)
})

test("end to end: a write to a store shows within half a second", async () => {
  const dir = mkdtempSync(join(tmpdir(), "omaw-store-"))
  const { backend, reads } = counting()
  const c = new Client(backend)
  await c.refresh()
  const before = reads()
  const look = createStoreLook(() => [dir], () => c.storeChanged())
  const timer = setInterval(look, 250)
  try {
    look()
    const wrote = Date.now()
    writeFileSync(join(dir, "wacli.db-wal"), "a message landed")
    while (reads() === before && Date.now() - wrote < 2000) await new Promise((r) => setTimeout(r, 10))
    expect(reads()).toBe(before + 1)
    expect(Date.now() - wrote).toBeLessThan(500)
  } finally {
    clearInterval(timer)
    rmSync(dir, { recursive: true, force: true })
  }
})
