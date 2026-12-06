import { type ChildProcess, spawn } from "node:child_process"
import { closeSync, constants, fstatSync, ftruncateSync, openSync, readSync } from "node:fs"
import type { Backend } from "./model.ts"
import { PROGRAMS, programEnv } from "./programs.ts"
import { readVoiceDraft } from "./validate.ts"

/** Opens a helper-owned draft and checks it is a regular file of ours, private to us. */
function privateDescriptor(path: string, flags: number, message: string) {
  const descriptor = openSync(path, flags | constants.O_NOFOLLOW)
  const info = fstatSync(descriptor)
  if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) {
    closeSync(descriptor)
    throw new Error(message)
  }
  return descriptor
}

/**
 * The microphone, through ffmpeg and PulseAudio, into a private draft the helper created. The
 * path never appears in argv: ffmpeg writes Ogg to its stdout, which is the draft's descriptor.
 * Playback streams the draft's bytes into ffplay's stdin.
 */
export class Recorder {
  backend: Backend
  program: string
  player: ChildProcess | undefined
  child: ChildProcess | undefined
  done: Promise<number | null> | undefined
  path = ""
  playerProgram: string
  constructor(backend: Backend, program: string = PROGRAMS.ffmpeg, playerProgram: string = PROGRAMS.ffplay) {
    this.backend = backend
    this.program = program
    this.playerProgram = playerProgram
  }

  get active() {
    return !!this.child
  }

  async start(account: string) {
    if (this.child) throw new Error("A recording is already running.")
    const reply = await this.backend.call("voice-draft", { account, action: "create" })
    const path = readVoiceDraft(reply)
    if (!path) throw new Error("A private recording draft could not be created.")
    this.path = path
    const descriptor = privateDescriptor(path, constants.O_WRONLY, "Recording draft is not a private owned file.")
    ftruncateSync(descriptor, 0)
    const args = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-f", "pulse", "-i", "default", "-t", "300", "-ac", "1", "-c:a", "libopus", "-f", "ogg", "pipe:1"]
    const child = spawn(this.program, args, { stdio: ["ignore", descriptor, "pipe"], env: programEnv() })
    this.child = child
    closeSync(descriptor)
    child.stderr?.on("data", () => {})
    this.done = new Promise((resolve) => {
      child.once("error", () => resolve(-1))
      child.once("close", (code: number | null) => resolve(code))
    })
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", () => resolve())
      child.once("error", () => reject(new Error("The terminal recorder needs ffmpeg with PulseAudio support.")))
    })
  }

  async stop(account: string) {
    const child = this.child
    if (!child || !this.done) throw new Error("No recording is active.")
    child.kill("SIGINT")
    const force = setTimeout(() => child.kill("SIGKILL"), 4000)
    try {
      await this.done
      const reply = await this.backend.call("voice-draft", { account, action: "finalize", path: this.path })
      return readVoiceDraft(reply) || this.path
    } finally {
      clearTimeout(force)
      this.child = undefined
    }
  }

  async listen(path: string) {
    this.stopPreview()
    const descriptor = privateDescriptor(path, constants.O_RDONLY, "Voice preview requires an owned private draft.")
    const player = spawn(this.playerProgram, ["-nodisp", "-autoexit", "-loglevel", "quiet", "-i", "pipe:0"], { stdio: ["pipe", "ignore", "ignore"], env: programEnv() })
    this.player = player
    await new Promise<void>((resolve, reject) => {
      player.once("spawn", () => resolve())
      player.once("error", () => {
        closeSync(descriptor)
        reject(new Error("Voice preview needs ffplay."))
      })
    })
    const stdin = player.stdin
    stdin?.on("error", () => {})
    const buffer = Buffer.alloc(65536)
    const pump = () => {
      if (!stdin || this.player !== player) {
        closeSync(descriptor)
        return
      }
      let count = 0
      try {
        count = readSync(descriptor, buffer, 0, buffer.length, null)
      } catch {
        count = 0
      }
      if (count <= 0) {
        closeSync(descriptor)
        stdin.end()
        return
      }
      if (stdin.write(Buffer.from(buffer.subarray(0, count)))) setImmediate(pump)
      else stdin.once("drain", pump)
    }
    pump()
  }

  stopPreview() {
    this.player?.kill("SIGTERM")
    this.player = undefined
  }

  async discard(account: string) {
    this.stopPreview()
    this.child?.kill("SIGKILL")
    if (this.done) await this.done
    this.child = undefined
    if (this.path) {
      const path = this.path
      this.path = ""
      await this.backend.call("voice-draft", { account, action: "discard", path })
    }
  }
}

export type RecorderLike = Pick<Recorder, "start" | "stop" | "discard" | "listen" | "stopPreview">
