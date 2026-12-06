// The hardened media decoder: which paths and workers it accepts, the header and byte checks on
// what a worker writes, and its deadline, concurrency, queue and chat switching. Every worker is
// a fake from tests/fixtures/workers that never reads a file; no real media is touched.
import { spawn } from "node:child_process"
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after } from "node:test"
import { acceptMediaPath, acceptWorker, avatarsRoot, inputsRoot, MediaDecoder, readHeader, workerIn, type PixelRequest } from "../../src/core/media.ts"
import { describe, expect, test } from "../expect.ts"

const base = mkdtempSync(join(tmpdir(), "omaw-media-test-"))
const root = join(base, "omawhatsapp-inputs")
mkdirSync(root, { mode: 0o700 })
after(() => rmSync(base, { recursive: true, force: true }))

const fixture = readFileSync(join(import.meta.dirname, "../fixtures/workers/fake-worker.mjs"), "utf8")

/** Installs a fake worker the way prepare-inputs lays one out; its name says how it behaves. */
function install(mode: string, dir = "build-1") {
  const imports = join(root, dir)
  const inputs = join(imports, "OmaWhatsApp", "Inputs")
  mkdirSync(inputs, { recursive: true, mode: 0o700 })
  const worker = join(inputs, mode === "good" ? "omawa-media-worker" : `omawa-media-worker-${mode}`)
  // An absolute interpreter: the decoder's PATH is only /usr/bin:/bin.
  writeFileSync(worker, `#!${process.execPath}\n${fixture}`, { mode: 0o700 })
  return worker
}

const request = (key: string, extra: Partial<PixelRequest> = {}): PixelRequest => ({ key, path: "/synthetic/media/picture.jpg", kind: "image", edge: 256, ...extra })
const live = () => new AbortController().signal

describe("acceptMediaPath", () => {
  test("takes absolute, plain paths only", () => {
    expect(acceptMediaPath("/home/me/media/a.jpg")).toBe("/home/me/media/a.jpg")
    for (const bad of ["media/a.jpg", "", "/a/../b.jpg", "/a/./b.jpg", "/a//b.jpg", "/a/b\u0000.jpg", "/a/b\n.jpg", "/a/\u009bb.jpg", "/" + "a".repeat(4096), 42, null]) {
      expect(acceptMediaPath(bad)).toBe("")
    }
  })

  test("an avatar must be one of the helper's own cache files", () => {
    const hash = "0123456789abcdef".repeat(4)
    expect(acceptMediaPath(`/c/avatars/${hash}.jpg`, "avatar", "/c/avatars")).toBe(`/c/avatars/${hash}.jpg`)
    expect(acceptMediaPath(`/c/avatars/${hash}.webp`, "avatar", "/c/avatars")).toBeTruthy()
    expect(acceptMediaPath(`/c/avatars/${hash}.gif`, "avatar", "/c/avatars")).toBe("")
    expect(acceptMediaPath(`/c/avatars/${hash.toUpperCase()}.jpg`, "avatar", "/c/avatars")).toBe("")
    expect(acceptMediaPath(`/c/pictures/${hash}.jpg`, "avatar", "/c/avatars")).toBe("")
    expect(acceptMediaPath(`/c/avatars/${hash.slice(1)}.jpg`, "avatar", "/c/avatars")).toBe("")
  })

  test("an avatar lives in the helper's own avatar cache, not any folder named avatars", () => {
    const hash = "0123456789abcdef".repeat(4)
    // Anywhere else named avatars, even under the right name, is not the helper's cache.
    const root = avatarsRoot({ XDG_STATE_HOME: "/state", HOME: "/home/x" })
    expect(root).toBe("/state/omawhatsapp/avatars")
    expect(acceptMediaPath(`/state/omawhatsapp/avatars/${hash}.jpg`, "avatar", root)).toBe(`/state/omawhatsapp/avatars/${hash}.jpg`)
    for (const elsewhere of [`/home/x/Downloads/avatars/${hash}.jpg`, `/tmp/avatars/${hash}.png`, `/state/omawhatsapp/avatars/sub/${hash}.jpg`, `/state/omawhatsapp/avatars-old/${hash}.jpg`]) {
      expect(acceptMediaPath(elsewhere, "avatar", root)).toBe("")
    }
    // As the helper reads the environment: a relative XDG_STATE_HOME is ignored for HOME's default.
    expect(avatarsRoot({ XDG_STATE_HOME: "state", HOME: "/home/x" })).toBe("/home/x/.local/state/omawhatsapp/avatars")
    expect(avatarsRoot({ HOME: "/home/x/" })).toBe("/home/x/.local/state/omawhatsapp/avatars")
    expect(avatarsRoot({})).toBe("")
    // The default is this process's own environment.
    const own = avatarsRoot(process.env)
    expect(acceptMediaPath(`/tmp/avatars/${hash}.jpg`, "avatar")).toBe("")
    if (own) expect(acceptMediaPath(`${own}/${hash}.jpg`, "avatar")).toBe(`${own}/${hash}.jpg`)
  })
})

describe("acceptWorker", () => {
  test("the build cache's own worker, private all the way down", () => {
    const worker = install("good", "accept")
    expect(acceptWorker(worker, root)).toBe(true)
    expect(workerIn(join(root, "accept"))).toBe(worker)
    expect(inputsRoot({ XDG_CACHE_HOME: "/x/cache", HOME: "/h" })).toBe("/x/cache/omawhatsapp-inputs")
    expect(inputsRoot({ XDG_CACHE_HOME: "relative", HOME: "/h" })).toBe("/h/.cache/omawhatsapp-inputs")
    expect(inputsRoot({})).toBe("")
  })

  test("refuses anything outside the cache, writable by others, not executable or a link", () => {
    const worker = install("good", "refuse")
    expect(acceptWorker(worker, join(base, "elsewhere"))).toBe(false)
    expect(acceptWorker(`${root}/refuse/OmaWhatsApp/Inputs/../Inputs/omawa-media-worker`, root)).toBe(false)
    expect(acceptWorker(worker, root, 12345)).toBe(false)
    chmodSync(worker, 0o720)
    expect(acceptWorker(worker, root)).toBe(false)
    chmodSync(worker, 0o600)
    expect(acceptWorker(worker, root)).toBe(false)
    chmodSync(worker, 0o700)
    chmodSync(join(root, "refuse/OmaWhatsApp"), 0o777)
    expect(acceptWorker(worker, root)).toBe(false)
    chmodSync(join(root, "refuse/OmaWhatsApp"), 0o700)
    expect(acceptWorker(worker, root)).toBe(true)
    const link = join(root, "refuse/OmaWhatsApp/Inputs/linked")
    symlinkSync(worker, link)
    expect(acceptWorker(link, root)).toBe(false)
    copyFileSync(worker, join(base, "outside-worker"))
    expect(acceptWorker(join(base, "outside-worker"), root)).toBe(false)
    expect(new MediaDecoder({ root, worker: link }).ready()).toBe(false)
  })
})

describe("readHeader", () => {
  test("integers within the edge, and nothing else", () => {
    expect(readHeader('{"w":4,"h":3,"sw":400,"sh":300}', 256)).toEqual({ width: 4, height: 3, sourceWidth: 400, sourceHeight: 300 })
    expect(readHeader('{"w":4,"h":3}', 256)).toEqual({ width: 4, height: 3, sourceWidth: 4, sourceHeight: 3 })
    for (const bad of ["", "[]", "null", "{w:4}", '{"w":0,"h":3}', '{"w":4.5,"h":3}', '{"w":"4","h":3}', '{"w":300,"h":3}', '{"w":-1,"h":3}']) {
      expect(readHeader(bad, 256)).toBeNull()
    }
  })
})

describe("MediaDecoder", () => {
  test("decodes through the worker with a scrubbed environment and exact bytes", async () => {
    const decoder = new MediaDecoder({ root, worker: install("good") })
    expect(decoder.ready()).toBe(true)
    const pixels = await decoder.request(request("a"), live())
    expect(pixels).toMatchObject({ width: 4, height: 3, sourceWidth: 400, sourceHeight: 300 })
    expect(pixels!.rgba.length).toBe(48)
  })

  test("asks for an edge between 32 and 1024", async () => {
    const decoder = new MediaDecoder({ root, worker: install("edge") })
    expect((await decoder.request(request("a", { edge: 4 }), live()))!.width).toBe(32)
    expect((await decoder.request(request("b", { edge: 48 }), live()))!.width).toBe(48)
  })

  test("any wrong output is silently nothing", async () => {
    for (const mode of ["short", "long", "bighead", "badjson", "huge", "fraction", "fail"]) {
      const decoder = new MediaDecoder({ root, worker: install(mode) })
      expect(await decoder.request(request(mode), live())).toBeNull()
    }
  })

  test("refuses unsafe paths without starting a worker", async () => {
    let spawned = 0
    const decoder = new MediaDecoder({ root, worker: install("good"), spawn: () => { spawned++; throw new Error("no") } })
    expect(await decoder.request(request("a", { path: "relative.jpg" }), live())).toBeNull()
    expect(await decoder.request(request("b", { path: "/a/../b.jpg" }), live())).toBeNull()
    expect(await decoder.request(request("c", { avatar: true }), live())).toBeNull()
    expect(spawned).toBe(0)
    expect(await new MediaDecoder({ root }).request(request("d"), live())).toBeNull()
  })

  test("a worker past its deadline is killed", async () => {
    const decoder = new MediaDecoder({ root, worker: install("hang"), deadline: 300 })
    const started = Date.now()
    expect(await decoder.request(request("a"), live())).toBeNull()
    expect(Date.now() - started).toBeLessThan(3000)
  })

  test("runs two at once, newest first, and drops what is aborted", async () => {
    // Records the order workers start in, from the request each is given.
    const started: string[] = []
    const spawner = ((command: string, args: string[], options: Parameters<typeof spawn>[2]) => {
      const child = spawn(command, args, options)
      const end = child.stdin!.end.bind(child.stdin!)
      child.stdin!.end = ((data: string) => {
        started.push(JSON.parse(data).path.split("/").pop())
        return end(data)
      }) as never
      return child
    }) as never
    const decoder = new MediaDecoder({ root, worker: install("slow"), spawn: spawner })
    const aborted = new AbortController()
    const results: Record<string, boolean> = {}
    const jobs = ["a", "b", "c", "d", "e"].map((key) => decoder.request(request(key, { path: `/synthetic/${key}` }), key === "c" ? aborted.signal : live()).then((pixels) => {
      results[key] = !!pixels
    }))
    expect(decoder.waiting()).toBe(3)
    aborted.abort()
    expect(decoder.waiting()).toBe(2)
    await Promise.all(jobs)
    expect(decoder.peak).toBe(2)
    expect(results).toEqual({ a: true, b: true, c: false, d: true, e: true })
    // a and b take the slots; of those still waiting, the newest goes first.
    expect(started).toEqual(["a", "b", "e", "d"])
  })

  test("keeps at most 128 waiting: the oldest give way", async () => {
    const decoder = new MediaDecoder({ root, worker: install("hang"), deadline: 60000 })
    const running = [decoder.request(request("h1"), live()), decoder.request(request("h2"), live())]
    const waiting = Array.from({ length: 130 }, (_, index) => decoder.request(request(`q${index}`), live()))
    expect(decoder.waiting()).toBe(128)
    expect(await waiting[0]).toBeNull()
    expect(await waiting[1]).toBeNull()
    decoder.close()
    await Promise.all([...running, ...waiting])
    expect(decoder.waiting()).toBe(0)
  })

  test("waits past their expiry never start", async () => {
    let clock = 0
    const decoder = new MediaDecoder({ root, worker: install("slow"), now: () => clock, expiry: 1000 })
    const first = [decoder.request(request("a"), live()), decoder.request(request("b"), live())]
    const late = decoder.request(request("late"), live())
    clock = 5000
    const results = await Promise.all([...first, late])
    expect(results[0]).toBeTruthy()
    expect(results[2]).toBeNull()
  })

  test("switching chats drops the old chat's jobs", async () => {
    const decoder = new MediaDecoder({ root, worker: install("slow") })
    const old = [decoder.request(request("a", { group: "chat-1" }), live()), decoder.request(request("b", { group: "chat-1" }), live()), decoder.request(request("c", { group: "chat-1" }), live())]
    const kept = decoder.request(request("d", { group: "chat-2" }), live())
    decoder.focus("chat-2")
    expect(await Promise.all(old)).toEqual([null, null, null])
    expect(await kept).toBeTruthy()
  })
})
