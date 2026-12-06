// Opt-in: hostile files through the real image worker (native/media_worker.cpp), by way of the
// terminal's MediaDecoder, exactly as the app runs it. Set OMAWHATSAPP_MEDIA_WORKER_IMPORTS to the
// folder scripts/build-inputs prints (scripts/test does); without it this file skips. Every file
// is made here, in a private temporary folder: nothing private is read.
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { crc32, deflateSync } from "node:zlib"
import { test } from "node:test"
import { expect } from "../expect.ts"
import { inputsRoot, MediaDecoder, workerIn } from "../../src/core/media.ts"

const imports = process.env.OMAWHATSAPP_MEDIA_WORKER_IMPORTS ?? ""
const skip = imports ? false : "set OMAWHATSAPP_MEDIA_WORKER_IMPORTS to the folder scripts/build-inputs prints"

function chunk(type: string, data: Buffer) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, "latin1"), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body) >>> 0)
  return Buffer.concat([length, body, crc])
}

/** A PNG declaring `width` by `height` (8-bit, `colour` type), with `raw` as its filtered rows. */
function png(width: number, height: number, colour: number, raw: Buffer) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = colour
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))])
}

/** A 1x1 GIF frame: graphic control, descriptor and its LZW data. */
const FRAME = [0x21, 0xf9, 0x04, 0x00, 0x0a, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00]

function gif(width: number, height: number, frames: number) {
  const screen = [width & 255, width >> 8, height & 255, height >> 8, 0x80, 0x00, 0x00, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00]
  return Buffer.from([...Buffer.from("GIF89a", "latin1"), ...screen, ...Array.from({ length: frames }, () => FRAME).flat(), 0x3b])
}

test("hostile files through the real worker are refused or bounded, never slow or unbounded", { skip }, async () => {
  const root = inputsRoot(process.env)
  const decoder = new MediaDecoder({ root })
  expect(decoder.use(workerIn(imports))).toBe(true)
  const dir = mkdtempSync(join(tmpdir(), "omawa-hostile-"))
  try {
    const rgba = Buffer.alloc(4 * (4 * 4 + 1))
    for (let row = 0; row < 4; row++) rgba[row * 17] = 0
    writeFileSync(join(dir, "ok.png"), png(4, 4, 6, rgba))
    symlinkSync(join(dir, "ok.png"), join(dir, "link.png"))
    // 1x1 declared, 16 MiB of rows behind it: a decompression bomb.
    writeFileSync(join(dir, "bomb.png"), png(1, 1, 0, Buffer.alloc(16 * 1024 * 1024)))
    writeFileSync(join(dir, "huge.png"), png(100000, 100000, 0, Buffer.alloc(2)))
    writeFileSync(join(dir, "svg.png"), '<svg xmlns="http://www.w3.org/2000/svg"/>')
    writeFileSync(join(dir, "lying.jpg"), "not a jpeg")
    writeFileSync(join(dir, "multi.gif"), gif(1, 1, 2))
    writeFileSync(join(dir, "broken.gif"), "GIF89a\0")
    writeFileSync(join(dir, "bigdim.gif"), gif(65535, 65535, 1))
    execFileSync("/usr/bin/mkfifo", [join(dir, "fifo")])
    const expected: Record<string, "pixels" | "null" | "either"> = {
      "ok.png": "pixels", "link.png": "either", "bomb.png": "either", "huge.png": "null", "svg.png": "null", "lying.jpg": "null",
      "multi.gif": "pixels", "broken.gif": "null", "bigdim.gif": "null", "fifo": "null",
      "/dev/zero": "null", "/dev/urandom": "null", "/proc/self/environ": "null", "/etc/passwd": "null",
    }
    for (const [name, want] of Object.entries(expected)) {
      const path = name.startsWith("/") ? name : join(dir, name)
      const started = Date.now()
      const pixels = await decoder.request({ key: name, path, kind: "image", edge: 256 }, new AbortController().signal)
      const took = Date.now() - started
      expect(took).toBeLessThan(7500)
      if (want === "null") expect([name, pixels]).toEqual([name, null])
      if (want === "pixels") expect([name, pixels !== null]).toEqual([name, true])
      if (pixels) {
        expect(pixels.width <= 256 && pixels.height <= 256).toBe(true)
        expect(pixels.rgba.length).toBe(pixels.width * pixels.height * 4)
      }
    }
    // A film never reaches the worker at all.
    expect(await decoder.request({ key: "film", path: join(dir, "ok.png"), kind: "poster", edge: 256 }, new AbortController().signal)).toBe(null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
