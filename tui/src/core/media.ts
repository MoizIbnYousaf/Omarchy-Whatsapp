import { spawn, type ChildProcess } from "node:child_process"
import { lstatSync } from "node:fs"

// Pictures as pixels, from the hardened image worker the desktop app builds
// (native/media_worker.cpp): one short-lived process per picture, a request on
// stdin, one JSON header line and raw RGBA bytes back. Nothing here parses an
// image format; the worker runs under its own resource limits and every byte
// it sends is checked before it is trusted. Failures are silent: a picture
// that can't be read is a tile that says so, never a log line with a path.

/** What to read: a picture's file, decoded to fit within `edge` pixels on its longest side. */
interface PixelRequest {
  /** What the result is cached under: also what identifies the job. */
  key: string
  /** The file, already accepted by `acceptMediaPath`; "" for pixels made in code. */
  path: string
  kind: "image" | "poster"
  edge: number
  /** The box in pixels the picture will fill, when known: a source may decode just enough for it. */
  box?: { w: number; h: number }
  /** What synthetic pixels draw; real files ignore it. */
  seed?: string
  /** The chat it belongs to: `focus` on another chat drops its jobs. "" for pictures every chat shares. */
  group?: string
  /** A contact picture: its path must be one of the helper's avatar cache files. */
  avatar?: boolean
}

/** Decoded pixels: `width` by `height`, 4 bytes each, red, green, blue and alpha, from the top left. */
interface Pixels {
  width: number
  height: number
  rgba: Uint8Array
  /** The picture's own size, before it was scaled to the edge asked for. */
  sourceWidth: number
  sourceHeight: number
}

/** Where pixels come from: the worker for real files, or code for the demo. */
interface PixelSource {
  request(request: PixelRequest, signal: AbortSignal): Promise<Pixels | null>
  /** Drops every waiting or running job of a chat other than `group`. */
  focus?(group: string): void
}

const MAX_PATH = 4096
const MAX_EDGE = 1024
const HEADER_LIMIT = 512
const OUTPUT_LIMIT = 4 * 1024 * 1024 + 512
const DEADLINE = 7000
const QUEUE_EXPIRY = 10000
const QUEUE_LIMIT = 128
const CONCURRENCY = 2
const AVATAR_FILE = /^[0-9a-f]{64}\.(jpg|png|webp)$/
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/

/** Whether a path has a `.` or `..` segment, or an empty one. */
function dotted(path: string) {
  return /(^|\/)\.\.?(\/|$)/.test(path) || path.includes("//")
}

/**
 * The helper's avatar cache, as bin/omawhatsapp_assets.py keeps it:
 * `$XDG_STATE_HOME/omawhatsapp/avatars`, or `$HOME/.local/state/omawhatsapp/avatars` when
 * XDG_STATE_HOME is unset or not absolute. "" when neither is known.
 */
function avatarsRoot(env: Record<string, string | undefined>) {
  const xdg = (env.XDG_STATE_HOME ?? "").trim()
  const home = env.HOME ?? ""
  const base = xdg.startsWith("/") ? xdg : home.startsWith("/") ? `${home.replace(/\/+$/, "")}/.local/state` : ""
  return base && !CONTROL.test(base) && !dotted(base) ? `${base.replace(/\/+$/, "")}/omawhatsapp/avatars` : ""
}

const AVATARS = avatarsRoot(process.env)

/**
 * A path a picture may be read from, or "": absolute, at most 4096 characters, no control
 * characters and no `..`. An avatar must be a file directly in the helper's own avatar cache
 * (`avatars`, by default the one this user's environment names), named as the helper names them.
 */
function acceptMediaPath(path: unknown, kind: "media" | "avatar" = "media", avatars: string = AVATARS) {
  if (typeof path !== "string" || !path.startsWith("/") || path.length > MAX_PATH || CONTROL.test(path) || dotted(path)) {
    return ""
  }
  if (kind === "avatar" && (!avatars || !path.startsWith(avatars + "/") || !AVATAR_FILE.test(path.slice(avatars.length + 1)))) {
    return ""
  }
  return path
}

/** The private build cache the worker must live in: `$XDG_CACHE_HOME/omawhatsapp-inputs`. */
function inputsRoot(env: Record<string, string | undefined>) {
  const xdg = env.XDG_CACHE_HOME ?? ""
  const home = env.HOME ?? ""
  const base = xdg.startsWith("/") ? xdg : home.startsWith("/") ? `${home.replace(/\/+$/, "")}/.cache` : ""
  return base ? `${base.replace(/\/+$/, "")}/omawhatsapp-inputs` : ""
}

/** The worker inside a `prepare-inputs` build directory. */
function workerIn(imports: unknown) {
  return typeof imports === "string" && imports.startsWith("/") ? `${imports.replace(/\/+$/, "")}/OmaWhatsApp/Inputs/omawa-media-worker` : ""
}

/** Owned by this user, and nobody else may write to it. */
function private_(mode: number, uid: number, owner: number) {
  return owner === uid && (mode & 0o022) === 0
}

/**
 * Whether `worker` may be run: an absolute path inside `root`, every directory on the way a real
 * directory this user owns that no one else can write, and the worker itself a regular,
 * executable file of this user's that no one else can write. Symbolic links are refused.
 */
function acceptWorker(worker: string, root: string, uid: number = process.getuid?.() ?? -1) {
  if (!root || !worker.startsWith(root + "/") || worker.length > MAX_PATH || CONTROL.test(worker) || dotted(worker) || uid < 0) {
    return false
  }
  try {
    const top = lstatSync(root)
    if (!top.isDirectory() || !private_(top.mode, uid, top.uid)) {
      return false
    }
    const parts = worker.slice(root.length + 1).split("/")
    let at = root
    for (let index = 0; index < parts.length - 1; index++) {
      at += "/" + parts[index]
      const info = lstatSync(at)
      if (!info.isDirectory() || !private_(info.mode, uid, info.uid)) {
        return false
      }
    }
    const file = lstatSync(worker)
    return file.isFile() && private_(file.mode, uid, file.uid) && (file.mode & 0o100) !== 0
  } catch {
    return false
  }
}

/** The header the worker writes before its pixels, checked: null when it isn't exactly right. */
function readHeader(line: string, edge: number) {
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null
  }
  const header = parsed as Record<string, unknown>
  const w = header.w
  const h = header.h
  if (!Number.isInteger(w) || !Number.isInteger(h)) {
    return null
  }
  const width = w as number
  const height = h as number
  if (width < 1 || height < 1 || width > edge || height > edge || width * height * 4 > OUTPUT_LIMIT - HEADER_LIMIT) {
    return null
  }
  const sw = Number.isInteger(header.sw) && (header.sw as number) > 0 ? (header.sw as number) : width
  const sh = Number.isInteger(header.sh) && (header.sh as number) > 0 ? (header.sh as number) : height
  return { width, height, sourceWidth: sw, sourceHeight: sh }
}

interface Job {
  request: PixelRequest
  path: string
  edge: number
  signal: AbortSignal
  queuedAt: number
  done: (pixels: Pixels | null) => void
  child: ChildProcess | null
  timer: ReturnType<typeof setTimeout> | null
  settled: boolean
  onAbort: () => void
}

type Spawner = (command: string, args: string[], options: { stdio: ["pipe", "pipe", "ignore"]; env: Record<string, string> }) => ChildProcess

interface DecoderOptions {
  /** The worker, already discovered; it is still checked with `acceptWorker`. */
  worker?: string
  root?: string
  spawn?: Spawner
  now?: () => number
  uid?: number
  /** Milliseconds a decode may run, and a job may wait. */
  deadline?: number
  expiry?: number
}

/**
 * Reads pictures with the image worker: at most two at a time, newest first, at most 128
 * waiting, none waiting longer than 10 s or running longer than 7 s. The worker gets a scrubbed
 * environment and the request on stdin, so no path is ever on a command line.
 */
class MediaDecoder implements PixelSource {
  private worker = ""
  private root: string
  private spawner: Spawner
  private now: () => number
  private uid: number
  private deadline: number
  private expiry: number
  private queue: Job[] = []
  private running = new Set<Job>()
  /** The most jobs that ran at once: what tests check the limit with. */
  peak = 0

  constructor(options: DecoderOptions = {}) {
    this.root = options.root ?? inputsRoot(process.env)
    this.spawner = options.spawn ?? ((command, args, opts) => spawn(command, args, opts))
    this.now = options.now ?? (() => Date.now())
    this.uid = options.uid ?? process.getuid?.() ?? -1
    this.deadline = options.deadline ?? DEADLINE
    this.expiry = options.expiry ?? QUEUE_EXPIRY
    if (options.worker) {
      this.use(options.worker)
    }
  }

  /** Takes the worker `prepare-inputs` built, if it is safe to run; true when it is. */
  use(worker: string) {
    this.worker = acceptWorker(worker, this.root, this.uid) ? worker : ""
    return this.worker !== ""
  }

  ready() {
    return this.worker !== ""
  }

  /** Jobs waiting for a slot. */
  waiting() {
    return this.queue.length
  }

  request(request: PixelRequest, signal: AbortSignal): Promise<Pixels | null> {
    const path = acceptMediaPath(request.path, request.avatar ? "avatar" : "media")
    // Pictures only: a video or GIF's file never reaches the worker, whatever asks for it.
    if (request.kind !== "image" || !this.worker || !path || signal.aborted) {
      return Promise.resolve(null)
    }
    const edge = Math.max(32, Math.min(MAX_EDGE, Math.floor(request.edge) || MAX_EDGE))
    return new Promise((resolve) => {
      const job: Job = {
        request, path, edge, signal, queuedAt: this.now(), done: resolve, child: null, timer: null, settled: false,
        onAbort: () => this.finish(job, null),
      }
      signal.addEventListener("abort", job.onAbort, { once: true })
      this.queue.push(job)
      // The oldest waiting job gives way to a new one past the limit: newest first.
      while (this.queue.length > QUEUE_LIMIT) {
        const oldest = this.queue.shift()
        if (oldest) {
          this.finish(oldest, null)
        }
      }
      this.pump()
    })
  }

  focus(group: string) {
    for (const job of [...this.queue, ...this.running]) {
      if ((job.request.group ?? "") !== "" && job.request.group !== group) {
        this.finish(job, null)
      }
    }
  }

  /** Stops everything: the app is closing. */
  close() {
    for (const job of [...this.queue, ...this.running]) {
      this.finish(job, null)
    }
  }

  private pump() {
    while (this.running.size < CONCURRENCY && this.queue.length) {
      const job = this.queue.pop()!
      if (this.now() - job.queuedAt > this.expiry) {
        this.finish(job, null)
        continue
      }
      this.start(job)
    }
  }

  private start(job: Job) {
    this.running.add(job)
    this.peak = Math.max(this.peak, this.running.size)
    let child: ChildProcess
    try {
      child = this.spawner(this.worker, [], { stdio: ["pipe", "pipe", "ignore"], env: { PATH: "/usr/bin:/bin", MALLOC_ARENA_MAX: "1" } })
    } catch {
      this.finish(job, null)
      return
    }
    job.child = child
    job.timer = setTimeout(() => this.finish(job, null), this.deadline)
    let head: Buffer | null = Buffer.alloc(0)
    let header: ReturnType<typeof readHeader> = null
    let pixels: Uint8Array | null = null
    let filled = 0
    let total = 0
    const fail = () => this.finish(job, null)
    child.on("error", fail)
    child.stdin?.on("error", () => {})
    child.stdout?.on("data", (chunk: Buffer) => {
      if (job.settled) {
        return
      }
      total += chunk.length
      if (total > OUTPUT_LIMIT) {
        fail()
        return
      }
      let rest = chunk
      if (!header) {
        const joined: Buffer = Buffer.concat([head ?? Buffer.alloc(0), chunk])
        const end = joined.indexOf(10)
        if (end < 0) {
          if (joined.length > HEADER_LIMIT) {
            fail()
          } else {
            head = joined
          }
          return
        }
        if (end > HEADER_LIMIT) {
          fail()
          return
        }
        header = readHeader(joined.subarray(0, end).toString("utf8"), job.edge)
        if (!header) {
          fail()
          return
        }
        head = null
        pixels = new Uint8Array(header.width * header.height * 4)
        rest = joined.subarray(end + 1)
      }
      if (!pixels) {
        return
      }
      if (filled + rest.length > pixels.length) {
        fail()
        return
      }
      pixels.set(rest, filled)
      filled += rest.length
    })
    child.on("close", (code: number | null) => {
      if (job.settled) {
        return
      }
      if (code !== 0 || !header || !pixels || filled !== pixels.length) {
        fail()
        return
      }
      this.finish(job, { width: header.width, height: header.height, rgba: pixels, sourceWidth: header.sourceWidth, sourceHeight: header.sourceHeight })
    })
    child.stdin?.end(JSON.stringify({ path: job.path, edge: job.edge, frame: 0 }))
  }

  private finish(job: Job, result: Pixels | null) {
    if (job.settled) {
      return
    }
    job.settled = true
    job.signal.removeEventListener("abort", job.onAbort)
    if (job.timer) {
      clearTimeout(job.timer)
    }
    const queued = this.queue.indexOf(job)
    if (queued >= 0) {
      this.queue.splice(queued, 1)
    }
    if (this.running.delete(job) && job.child && result === null) {
      try {
        job.child.kill("SIGKILL")
      } catch {
        // Already gone.
      }
    }
    job.done(result)
    this.pump()
  }
}

export { acceptMediaPath, acceptWorker, avatarsRoot, inputsRoot, MediaDecoder, readHeader, workerIn }
export type { DecoderOptions, PixelRequest, Pixels, PixelSource, Spawner }
