// A real chat's video or GIF never reaches the image worker: not in the timeline, not in the
// viewer, not as a neighbour the viewer prefetches. The backend here is not the demo's, so the
// pictures go to a real MediaDecoder, whose worker is a stand-in that records each request.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { EventEmitter } from "node:events"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PassThrough } from "node:stream"
import { DemoBackend } from "../../src/core/demo.ts"
import { MediaDecoder, type Spawner } from "../../src/core/media.ts"
import type { Backend, Reply } from "../../src/core/model.ts"
import { openMedia } from "../../src/ui/commands.ts"
import { setImageSource } from "../../src/ui/images.ts"
import { expect, test } from "../expect.ts"
import { harness, NOW } from "../harness.ts"

/** The demo's chats as a real helper would send them: every attachment with a local file. */
class RealLike implements Backend {
  demo = new DemoBackend({ rich: true, large: false, now: () => NOW })
  async call(command: string, payload: Record<string, unknown> = {}): Promise<Reply> {
    if (command === "prepare-inputs") return { ok: false } as Reply
    const reply = (await this.demo.call(command, payload)) as Reply & { messages?: Record<string, unknown>[] }
    for (const message of reply.messages ?? []) {
      if (message.media_type) message.local_path = `/synthetic/media/${String(message.id)}.${message.media_type === "video" ? "mp4" : "jpg"}`
    }
    return reply
  }
}

function recordingWorker() {
  const root = mkdtempSync(join(tmpdir(), "omawa-film-"))
  const folder = join(root, "k", "OmaWhatsApp", "Inputs")
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  for (const at of [root, join(root, "k"), join(root, "k", "OmaWhatsApp"), folder]) chmodSync(at, 0o700)
  const worker = join(folder, "omawa-media-worker")
  writeFileSync(worker, "#!/bin/sh\nexit 1\n", { mode: 0o700 })
  const sent: string[] = []
  const spawn = (() => {
    const child = new EventEmitter() as EventEmitter & { stdout: PassThrough; stdin: PassThrough; kill: () => boolean }
    child.stdout = new PassThrough()
    child.stdin = new PassThrough()
    let body = ""
    child.stdin.on("data", (chunk: Buffer) => (body += chunk))
    child.stdin.on("finish", () => {
      sent.push(body)
      setImmediate(() => child.emit("close", 1))
    })
    child.kill = () => true
    return child
  }) as unknown as Spawner
  const decoder = new MediaDecoder({ root, spawn })
  expect(decoder.use(worker)).toBe(true)
  return { decoder, sent, done: () => rmSync(root, { recursive: true, force: true }) }
}

test("MediaDecoder refuses anything but a picture, whatever asks", async () => {
  const w = recordingWorker()
  try {
    const signal = new AbortController().signal
    expect(await w.decoder.request({ key: "v", path: "/synthetic/media/v.mp4", kind: "poster", edge: 256 }, signal)).toBe(null)
    expect(w.sent).toEqual([])
    await w.decoder.request({ key: "p", path: "/synthetic/media/p.jpg", kind: "image", edge: 256 }, signal)
    expect(w.sent.length).toBe(1)
  } finally {
    w.done()
  }
})

test("a real chat's video opens in the viewer as its ▶ tile and is never decoded or prefetched", async () => {
  const w = recordingWorker()
  try {
    const h = await harness({ columns: 100, rows: 30, backend: new RealLike(), env: { OMAWHATSAPP_IMAGES: "blocks" } })
    setImageSource(h.ui, w.decoder)
    await h.press("alt+1")
    for (let round = 0; round < 4; round++) await h.wait(200)
    const films = () => w.sent.filter((body) => body.includes(".mp4"))
    expect(films()).toEqual([])
    // The video itself, in the viewer.
    const video = h.client.state.messages.findIndex((message) => message.id === "lab-p4")
    expect(video >= 0).toBe(true)
    openMedia(h.ctx()!, video)
    for (let round = 0; round < 4; round++) await h.wait(200)
    expect(h.screen()).toContain("Video · 0:42 · plays in OmaWhatsApp")
    expect(films()).toEqual([])
    // A picture beside it: the picture decodes, its film neighbour is not prefetched.
    await h.press("escape")
    const before = h.client.state.messages.findIndex((message) => message.id === "lab-p3")
    openMedia(h.ctx()!, before)
    for (let round = 0; round < 4; round++) await h.wait(200)
    expect(w.sent.some((body) => body.includes("lab-p3.jpg"))).toBe(true)
    expect(films()).toEqual([])
  } finally {
    w.done()
  }
})
