import { type ChildProcess, spawn } from "node:child_process"
import { allowed, isWrite, readTimeout, writeTimeout } from "./classify.ts"
import type { Backend, Reply } from "./model.ts"
import { BackendError, safe } from "./safe.ts"
import { isBag, readPartial, shapeError } from "./validate.ts"

const REQUEST_LIMIT = 65536
const OUTPUT_LIMIT = 8 * 1024 * 1024
const ERROR_LIMIT = 16384
/** After SIGTERM, how long a timed-out write may still answer (a late partial counts) before SIGKILL. */
const GRACE = 10000
const INCOMPLETE = "Backend returned an incomplete response. Check the conversation before retrying."
const UNCERTAIN = "Outcome uncertain: check the conversation before retrying. Nothing was retried."
/** A helper that never answered: anything it was given may have gone out. */
export function abandonedMessage(command: string) {
  return command === "files" || command === "voice" || command === "sticker"
    ? "The helper did not finish and was stopped. Every staged item may already have been delivered: check the conversation before sending any of them again. Nothing was retried or re-staged."
    : UNCERTAIN
}

export interface HelperTimes {
  /** Milliseconds a call may take: by default `readTimeout` or `writeTimeout`. */
  timeout?: (command: string, write: boolean) => number
  /** Milliseconds a timed-out write has after SIGTERM. */
  grace?: number
}

/**
 * The installed helper, one short-lived process per call. Chat identity, private text, filenames
 * and search terms never go in argv or the environment: the JSON payload goes on stdin only.
 */
export class HelperBackend implements Backend {
  helper: string
  children = new Set<ChildProcess>()
  private times: Required<HelperTimes>
  constructor(helper: string, times: HelperTimes = {}) {
    this.helper = helper
    this.times = { timeout: times.timeout ?? ((command, write) => (write ? writeTimeout(command) : readTimeout(command))), grace: times.grace ?? GRACE }
  }

  close() {
    for (const child of this.children) {
      child.kill("SIGKILL")
    }
    this.children.clear()
  }

  call(command: string, payload: Record<string, unknown> = {}, signal?: AbortSignal): Promise<Reply> {
    if (!allowed(command)) {
      return Promise.reject(new BackendError("Unsupported terminal action."))
    }
    const input = JSON.stringify(payload)
    if (Buffer.byteLength(input) > REQUEST_LIMIT) {
      return Promise.reject(new BackendError("Request is too large."))
    }
    const write = isWrite(command, payload)
    return new Promise<Reply>((resolve, reject) => {
      const args = command === "status" ? [command, "--request-stdin"] : [command]
      const child = spawn(this.helper, args, { stdio: ["pipe", "pipe", "pipe"] })
      this.children.add(child)
      let output: Buffer[] = []
      let length = 0
      let errors = 0
      let settled = false
      // A write that ran out of time: SIGTERM has gone, and a reply may still come.
      let late = false
      let killer: ReturnType<typeof setTimeout> | undefined
      const finish = (error: Error | null, value?: Reply) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        clearTimeout(killer)
        signal?.removeEventListener("abort", abort)
        if (error) {
          child.kill("SIGKILL")
          reject(error)
        } else if (value) {
          resolve(value)
        }
      }
      const abort = () => finish(new BackendError("Read cancelled."))
      const timer = setTimeout(() => {
        if (!write) {
          finish(new BackendError("Local history took too long to load."))
          return
        }
        // A write is asked to stop, not killed: a helper part-way through an album can still say
        // which items went. Only after the grace period is it killed and its outcome unknown.
        late = true
        child.kill("SIGTERM")
        killer = setTimeout(() => finish(new BackendError(abandonedMessage(command), true, undefined, true)), this.times.grace)
      }, this.times.timeout(command, write))
      signal?.addEventListener("abort", abort, { once: true })
      if (signal?.aborted) abort()
      child.on("error", () => finish(new BackendError("OmaWhatsApp helper could not start.")))
      child.stdin?.on("error", () => {})
      child.stdout?.on("data", (chunk: Buffer) => {
        length += chunk.length
        if (length > OUTPUT_LIMIT) finish(new BackendError("Backend response exceeded the limit.", write))
        else output.push(chunk)
      })
      child.stderr?.on("data", (chunk: Buffer) => {
        errors += chunk.length
        if (errors > ERROR_LIMIT) finish(new BackendError("Backend error output exceeded the limit.", write))
      })
      child.on("close", (code: number | null) => {
        this.children.delete(child)
        if (settled) return
        let parsed: unknown
        try {
          parsed = JSON.parse(Buffer.concat(output).toString("utf8"))
        } catch {
          if (!write && !late && code === 2 && !length) {
            // Its argument parser refused the command and printed nothing: a helper older than this client.
            const error = new BackendError("The installed helper does not support this.")
            error.unsupported = true
            finish(error)
            return
          }
          finish(late ? new BackendError(abandonedMessage(command), true, undefined, true) : new BackendError(INCOMPLETE, write))
          return
        }
        output = []
        const [error, reply] = settle(command, write, parsed, code)
        // A write asked to stop that still answers is believed: a confirmed success (exit 0) as
        // one, a partial as what went. Any other failure after the signal leaves it all unknown.
        if (late && error && !error.partial) finish(new BackendError(abandonedMessage(command), true, undefined, true))
        else if (late && error) finish(new BackendError(error.message, true, error.partial))
        else finish(error, reply)
      })
      child.stdin?.end(input)
    })
  }
}

/** What a parsed reply means: an error to reject with, or the reply. */
export function settle(command: string, write: boolean, parsed: unknown, code: number | null): [BackendError | null, Reply?] {
  if (!isBag(parsed)) {
    return [new BackendError(INCOMPLETE, write)]
  }
  if (parsed.ok !== true) {
    const partial = readPartial(parsed.partial)
    const outcome = parsed.outcome === "uncertain" || (isBag(parsed.partial) && parsed.partial.outcome === "uncertain")
    const message = typeof parsed.error === "string" && parsed.error ? safe(parsed.error, 512) : "The request failed."
    return [new BackendError(message, outcome && write, partial)]
  }
  if (code !== 0) {
    return [new BackendError("The helper exited before success could be confirmed.", write)]
  }
  const problem = shapeError(command, parsed)
  if (problem) {
    return [write ? new BackendError(INCOMPLETE, true) : new BackendError("The helper's reply could not be read: " + problem + ".")]
  }
  return [null, parsed as Reply]
}
