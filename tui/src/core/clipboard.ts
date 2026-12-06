import { spawn } from "node:child_process"
import { PROGRAMS, programEnv } from "./programs.ts"

/**
 * Copies text with wl-copy, the text on its stdin. `fallback` (OSC 52, through the terminal) is
 * used only when wl-copy is missing. The caller never calls this in demo mode.
 */
/** Copies text; resolves with how: wl-copy, or OSC 52 through the terminal. */
export function copyText(text: string, fallback?: (text: string) => void, program: string = PROGRAMS.wlCopy): Promise<"wl-copy" | "osc52"> {
  if (Buffer.byteLength(text) > 65536) {
    return Promise.reject(new Error("Select fewer messages to copy (64 KiB limit)."))
  }
  return new Promise<"wl-copy" | "osc52">((resolve, reject) => {
    let how: "wl-copy" | "osc52" = "wl-copy"
    const child = spawn(program, ["--type", "text/plain;charset=utf-8"], { stdio: ["pipe", "ignore", "ignore"], env: programEnv() })
    let settled = false
    const timer = setTimeout(() => {
      child.kill("SIGKILL")
      finish(new Error("Clipboard copy timed out."))
    }, 5000)
    function finish(error?: Error) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve(how)
    }
    child.on("error", () => {
      if (fallback) {
        how = "osc52"
        fallback(text)
        finish()
      } else {
        finish(new Error("Clipboard copy needs wl-copy on Wayland."))
      }
    })
    child.stdin?.on("error", () => {})
    child.on("close", (code: number | null) => finish(code === 0 ? undefined : new Error("Clipboard copy failed.")))
    child.stdin?.end(text)
  })
}
