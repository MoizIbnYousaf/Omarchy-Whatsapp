import type { PixelRequest, Pixels, PixelSource } from "./media.ts"

// Pictures made in code for the synthetic demo: a night landscape and a
// mock screenshot (the desktop demo's two cards), a Mandelbrot, a sticker with
// transparency, a portrait, a video poster and contact pictures. Each comes
// from its seed alone; nothing is read from disk, and the same seed always
// draws the same pixels.

type Paint = (u: number, v: number, out: Float64Array) => void

interface Kind {
  /** The picture's own size, in pixels: what the viewer fits by. */
  width: number
  height: number
  paint: (variant: number) => Paint
}

const clamp01 = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value)
const smooth = (edge0: number, edge1: number, value: number) => {
  const t = clamp01((value - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

/** `0xrrggbb` as three channels from 0 to 1, written into `out` at `at`. */
function channels(hex: number, out: Float64Array, at = 0) {
  out[at] = ((hex >> 16) & 255) / 255
  out[at + 1] = ((hex >> 8) & 255) / 255
  out[at + 2] = (hex & 255) / 255
}

/** Blends `out` toward `hex` by `amount`. */
function over(out: Float64Array, hex: number, amount: number) {
  if (amount <= 0) {
    return
  }
  const a = clamp01(amount)
  out[0] = out[0]! + ((((hex >> 16) & 255) / 255) - out[0]!) * a
  out[1] = out[1]! + ((((hex >> 8) & 255) / 255) - out[1]!) * a
  out[2] = out[2]! + (((hex & 255) / 255) - out[2]!) * a
}

function lerpHex(a: number, b: number, t: number, out: Float64Array) {
  channels(a, out)
  over(out, b, t)
}

/** Rotates a colour's hue by `turn` of a circle, keeping its brightness: the album's variety. */
function rotateHue(out: Float64Array, turn: number) {
  if (!turn) {
    return
  }
  const r = out[0]!
  const g = out[1]!
  const b = out[2]!
  const y = 0.299 * r + 0.587 * g + 0.114 * b
  const i = 0.596 * r - 0.274 * g - 0.322 * b
  const q = 0.211 * r - 0.523 * g + 0.312 * b
  const cos = Math.cos(turn * Math.PI * 2)
  const sin = Math.sin(turn * Math.PI * 2)
  const i2 = i * cos - q * sin
  const q2 = i * sin + q * cos
  out[0] = clamp01(y + 0.956 * i2 + 0.621 * q2)
  out[1] = clamp01(y - 0.272 * i2 - 0.647 * q2)
  out[2] = clamp01(y - 1.106 * i2 + 1.703 * q2)
}

/** The desktop demo's night landscape: a moon over two ridges, a soft hill in front. */
function landscape(variant: number): Paint {
  const turn = variant * 0.13
  const moonX = 0.76 - (variant % 3) * 0.18
  return (u, v, out) => {
    lerpHex(0x0d1a24, 0x1a3240, v * 0.9, out)
    // The moon, with a faint halo.
    const dx = (u - moonX) * 1.333
    const dy = v - 0.22
    const d = Math.sqrt(dx * dx + dy * dy)
    over(out, 0x2a4150, (1 - smooth(0.1, 0.32, d)) * 0.5)
    over(out, 0xe3c27d, 1 - smooth(0.105, 0.115, d))
    // The far ridge: two peaks.
    const far = 0.4 + Math.min(Math.abs(u - 0.24) * 0.95, Math.abs(u - 0.53) * 0.95 + 0.03)
    if (v > far) {
      over(out, 0x34566d, smooth(far, far + 0.006, v))
    }
    // The near ridge, lit from above.
    const near = 0.5 + Math.min(Math.abs(u - 0.28) * 0.9, Math.abs(u - 0.56) * 0.9 + 0.01)
    if (v > near) {
      const light = 0.85 - (v - near) * 1.4
      lerpHex(0x3f8f7d, 0x7fd0b2, clamp01(light), scratch)
      over(out, rgbOf(scratch), smooth(near, near + 0.006, v))
    }
    // The hill in front, a long wave.
    const hill = 0.82 + Math.sin(u * 4.2 + 0.6) * 0.045
    if (v > hill) {
      over(out, 0x1f3c41, smooth(hill, hill + 0.008, v) * 0.96)
    }
    rotateHue(out, turn)
  }
}

const scratch = new Float64Array(3)

function rgbOf(value: Float64Array) {
  return (Math.round(clamp01(value[0]!) * 255) << 16) | (Math.round(clamp01(value[1]!) * 255) << 8) | Math.round(clamp01(value[2]!) * 255)
}

/** A rounded rectangle's coverage at (u, v), with the radius in the same units. */
function roundRect(u: number, v: number, x0: number, y0: number, x1: number, y1: number, radius: number, aspect: number) {
  const cx = Math.max(x0 + radius / aspect, Math.min(x1 - radius / aspect, u))
  const cy = Math.max(y0 + radius, Math.min(y1 - radius, v))
  const dx = (u - cx) * aspect
  const dy = v - cy
  return 1 - smooth(radius - 0.004, radius + 0.004, Math.sqrt(dx * dx + dy * dy))
}

/** The desktop demo's mock screenshot: a card with an avatar, lines of text, a chosen row and a button. */
function screenshot(variant: number): Paint {
  const aspect = 1.6
  const turn = variant * 0.21
  return (u, v, out) => {
    lerpHex(0x161b27, 0x1e2433, v, out)
    over(out, 0x2a3248, (1 - smooth(0.0, 0.55, Math.hypot((u - 0.82) * aspect, v - 0.12))) * 0.35)
    const card = roundRect(u, v, 0.16, 0.14, 0.84, 0.86, 0.06, aspect)
    over(out, 0x242b3b, card)
    if (card > 0.5) {
      const avatar = 1 - smooth(0.055, 0.062, Math.hypot((u - 0.25) * aspect, v - 0.27))
      channels(0x6fd6c8, scratch)
      rotateHue(scratch, turn)
      over(out, rgbOf(scratch), avatar)
      over(out, 0xd5dbe8, roundRect(u, v, 0.32, 0.225, 0.62, 0.255, 0.015, aspect))
      over(out, 0x6b7588, roundRect(u, v, 0.32, 0.29, 0.52, 0.31, 0.01, aspect))
      const row = roundRect(u, v, 0.22, 0.42, 0.62, 0.58, 0.03, aspect)
      over(out, 0x334061, row)
      over(out, 0xc5cddd, roundRect(u, v, 0.26, 0.475, 0.56, 0.495, 0.01, aspect))
      over(out, 0x7d889c, roundRect(u, v, 0.26, 0.515, 0.48, 0.53, 0.008, aspect))
      over(out, 0x3a4560, roundRect(u, v, 0.5, 0.68, 0.78, 0.78, 0.03, aspect))
      over(out, 0xd5dbe8, roundRect(u, v, 0.56, 0.72, 0.72, 0.74, 0.01, aspect))
    }
  }
}

/** The Mandelbrot set, as tui's image example draws it, in a cosine palette. */
function mandelbrot(variant: number): Paint {
  const limit = 64
  const shift = variant * 0.17
  return (u, v, out) => {
    const cx = -2.1 + u * 2.8
    const cy = -1.25 + v * 2.5
    let x = 0
    let y = 0
    let n = 0
    while (n < limit && x * x + y * y <= 16) {
      const next = x * x - y * y + cx
      y = 2 * x * y + cy
      x = next
      n++
    }
    if (n >= limit) {
      channels(0x0b0e16, out)
      return
    }
    const t = (n + 1 - Math.log2(Math.max(1, Math.log2(x * x + y * y)))) / limit
    out[0] = 0.5 + 0.5 * Math.cos(6.2832 * (t * 1.4 + 0.55 + shift))
    out[1] = 0.5 + 0.5 * Math.cos(6.2832 * (t * 1.4 + 0.65 + shift))
    out[2] = 0.5 + 0.5 * Math.cos(6.2832 * (t * 1.4 + 0.75 + shift))
    const fade = smooth(0, 0.08, t)
    out[0] = out[0]! * fade
    out[1] = out[1]! * fade
    out[2] = out[2]! * fade
  }
}

/** A sticker: a checkered badge with a white die-cut edge, transparent around it (alpha 0). */
function sticker(): Paint {
  return (u, v, out) => {
    const d = Math.hypot(u - 0.5, v - 0.5)
    const wobble = 0.36 + Math.sin(Math.atan2(v - 0.5, u - 0.5) * 6) * 0.025
    const edge = 1 - smooth(wobble + 0.055, wobble + 0.065, d)
    const inside = 1 - smooth(wobble - 0.005, wobble + 0.005, d)
    const checker = (Math.floor(u * 8) + Math.floor(v * 8)) % 2 === 0
    channels(0xffffff, out)
    over(out, checker ? 0xff8a65 : 0xffd166, inside)
    // Two eyes and a smile, so it reads as a sticker.
    const eye = Math.min(Math.hypot(u - 0.41, v - 0.43), Math.hypot(u - 0.59, v - 0.43))
    over(out, 0x2b2d42, (1 - smooth(0.035, 0.045, eye)) * inside)
    const smile = Math.abs(Math.hypot(u - 0.5, v - 0.5) - 0.13)
    over(out, 0x2b2d42, (1 - smooth(0.012, 0.02, smile)) * (v > 0.55 ? 1 : 0) * inside)
    out[3] = edge
  }
}

const SKIN = [0xe0a98a, 0xc68863, 0x8d5b3f, 0xf1c6a8]
const HAIR = [0x2b1d16, 0x5a3a24, 0x15110f, 0xa8763e]
const BACKDROP = [0x3e5a7a, 0x6a4c6e, 0x3f6b5c, 0x7a5a3e]

/** A portrait: a soft studio backdrop, shoulders, a face and hair. Variants change all three. */
function portrait(variant: number): Paint {
  const skin = SKIN[variant % 4]!
  const hair = HAIR[(variant + 1) % 4]!
  const backdrop = BACKDROP[variant % 4]!
  const shirt = [0x2d3e57, 0x4b3a5e, 0x2f4d45, 0x5b4632][variant % 4]!
  return (u, v, out) => {
    channels(backdrop, out)
    over(out, 0x0e1118, smooth(0.3, 1.1, Math.hypot(u - 0.5, (v - 0.4) * 0.9)))
    over(out, 0xffffff, (1 - smooth(0, 0.6, Math.hypot(u - 0.35, v - 0.2))) * 0.12)
    const shoulders = Math.hypot((u - 0.5) / 0.42, (v - 1.02) / 0.3)
    const backHair = Math.hypot((u - 0.5) / 0.19, (v - 0.43) / 0.235)
    over(out, hair, 1 - smooth(0.97, 1.0, backHair))
    over(out, shirt, 1 - smooth(0.98, 1.0, shoulders))
    const neck = Math.abs(u - 0.5) < 0.072 && v > 0.55 && v < 0.78 ? 1 : 0
    over(out, skin, neck)
    over(out, 0x000000, neck * (1 - smooth(0.58, 0.66, v)) * 0.25)
    const face = Math.hypot((u - 0.5) / 0.15, (v - 0.44) / 0.19)
    const faceIn = 1 - smooth(0.97, 1.0, face)
    over(out, skin, faceIn)
    // Light from the upper left, shade on the right cheek.
    over(out, 0x000000, faceIn * smooth(0.45, 0.66, u) * 0.16)
    const fringe = 0.31 + 0.08 * ((u - 0.5) / 0.15) * ((u - 0.5) / 0.15)
    over(out, hair, faceIn * (1 - smooth(fringe - 0.006, fringe + 0.006, v)))
  }
}

/** A video's poster: a sunset over water, wide. */
function poster(): Paint {
  return (u, v, out) => {
    lerpHex(0x2b1b4a, 0xf08a5d, smooth(0.0, 0.58, v), out)
    over(out, 0xf9c46b, (1 - smooth(0.0, 0.28, Math.hypot((u - 0.62) * 1.78, v - 0.5))) * 0.6)
    over(out, 0xffe3a3, 1 - smooth(0.085, 0.095, Math.hypot((u - 0.62) * 1.78, v - 0.5)))
    if (v > 0.58) {
      lerpHex(0x3b2a4f, 0x141026, smooth(0.58, 1, v), scratch)
      over(out, rgbOf(scratch), 1)
      const glint = (1 - smooth(0.0, 0.12, Math.abs(u - 0.62))) * (Math.sin(v * 180) > 0.4 ? 1 : 0) * (1 - smooth(0.58, 0.9, v))
      over(out, 0xffc982, glint * 0.7)
    }
  }
}

const KINDS: Record<string, Kind> = {
  landscape: { width: 1600, height: 1200, paint: landscape },
  screenshot: { width: 1440, height: 900, paint: screenshot },
  mandelbrot: { width: 1200, height: 1200, paint: mandelbrot },
  sticker: { width: 512, height: 512, paint: sticker },
  portrait: { width: 900, height: 1200, paint: portrait },
  poster: { width: 1920, height: 1080, paint: poster },
  avatar: { width: 640, height: 640, paint: portrait },
}

/** The album's six pictures, by position: each a different kind or variant. */
const ALBUM: [string, number][] = [["landscape", 1], ["screenshot", 1], ["mandelbrot", 0], ["portrait", 2], ["landscape", 3], ["mandelbrot", 2]]

/** What a seed draws: `kind` or `kind:variant`, or `album:n`; anything else, a landscape. */
function kindOf(seed: string): [Kind, number] {
  const [name = "", number = "0"] = seed.split(":")
  if (name === "album") {
    const [kind, variant] = ALBUM[Math.abs(Number(number) || 0) % ALBUM.length]!
    return [KINDS[kind]!, variant]
  }
  return [KINDS[name] ?? KINDS.landscape!, Math.abs(Math.floor(Number(number) || 0))]
}

/**
 * A seed's pixels, fitted within `edge` on the longest side: 2 by 2 supersampled up to 512, and
 * once a pixel past it, where a pixel is already smaller than a cell's half.
 */
function render(seed: string, edge: number): Pixels {
  const [kind, variant] = kindOf(seed)
  const scale = Math.min(1, Math.max(16, Math.min(1024, edge)) / Math.max(kind.width, kind.height))
  const width = Math.max(1, Math.round(kind.width * scale))
  const height = Math.max(1, Math.round(kind.height * scale))
  const rgba = new Uint8Array(width * height * 4)
  const paint = kind.paint(variant)
  const out = new Float64Array(4)
  const grid = Math.max(width, height) > 512 ? 1 : 2
  const step = 1 / grid
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let sy = 0; sy < grid; sy++) {
        for (let sx = 0; sx < grid; sx++) {
          out[3] = 1
          paint((x + step / 2 + sx * step) / width, (y + step / 2 + sy * step) / height, out)
          const alpha = clamp01(out[3]!)
          r += clamp01(out[0]!) * alpha
          g += clamp01(out[1]!) * alpha
          b += clamp01(out[2]!) * alpha
          a += alpha
        }
      }
      const at = (y * width + x) * 4
      // Colour un-premultiplied by its coverage, so a soft edge keeps its colour.
      rgba[at] = a > 0 ? Math.round((r / a) * 255) : 0
      rgba[at + 1] = a > 0 ? Math.round((g / a) * 255) : 0
      rgba[at + 2] = a > 0 ? Math.round((b / a) * 255) : 0
      rgba[at + 3] = Math.round((a / (grid * grid)) * 255)
    }
  }
  return { width, height, rgba, sourceWidth: kind.width, sourceHeight: kind.height }
}

/** The demo's pictures: from `request.seed`, never from a file. */
class SyntheticPixels implements PixelSource {
  /** Pictures made so far: what tests count. */
  made = 0

  request(request: PixelRequest, signal: AbortSignal): Promise<Pixels | null> {
    return Promise.resolve().then(() => {
      if (signal.aborted || !request.seed) {
        return null
      }
      this.made++
      return render(request.seed, request.edge)
    })
  }
}

export { render, SyntheticPixels }
