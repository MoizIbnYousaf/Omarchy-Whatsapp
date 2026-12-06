import { EventEmitter } from "node:events"
import { expect, test } from "../expect.ts"
import { installEndings } from "../../src/endings.ts"

// Every way the run can end closes the client and deletes the kitty pictures: a signal quits,
// and the exit event or a crash cleans up the same way, synchronously.

function fakeProcess() {
  const proc = new EventEmitter() as EventEmitter & { exits: number[]; exit: (code?: number) => void }
  proc.exits = []
  proc.exit = (code = 0) => {
    proc.exits.push(code)
  }
  return proc
}

test("SIGINT, SIGQUIT, SIGTERM and SIGHUP each quit, with the code a shell expects", () => {
  for (const [signal, code] of [["SIGINT", 130], ["SIGQUIT", 131], ["SIGTERM", 0], ["SIGHUP", 0]] as const) {
    const proc = fakeProcess()
    const quits: number[] = []
    installEndings(proc, { quit: (at) => quits.push(at), cleanup: () => {} })
    proc.emit(signal)
    expect(quits).toEqual([code])
  }
})

test("the exit event and an uncaught crash close the client and say farewell", () => {
  const proc = fakeProcess()
  const steps: string[] = []
  installEndings(proc, { quit: () => steps.push("quit"), cleanup: () => steps.push("cleanup") })
  proc.emit("exit", 0)
  expect(steps).toEqual(["cleanup"])
  proc.emit("uncaughtException", new Error("synthetic crash"))
  expect(steps).toEqual(["cleanup", "cleanup"])
  expect(proc.exits).toEqual([1])
})

test("when tui's own signal handler exits at once, the exit event still closes and says farewell", () => {
  // tui puts the terminal back on SIGINT and SIGQUIT and calls process.exit straight away, so the
  // app's own quit never gets a turn: only the exit event is sure to run.
  const proc = fakeProcess()
  const steps: string[] = []
  proc.exit = (code = 0) => {
    proc.exits.push(code)
    proc.emit("exit", code)
  }
  proc.on("SIGINT", () => proc.exit(130))
  installEndings(proc, { quit: () => steps.push("quit"), cleanup: () => steps.push("cleanup") })
  proc.emit("SIGINT")
  expect(steps[0]).toBe("cleanup")
  expect(proc.exits).toEqual([130])
})

test("the demo app ends through its own cleanup on SIGINT and SIGQUIT, not the default kill", async () => {
  const { spawn } = await import("node:child_process")
  const { fileURLToPath } = await import("node:url")
  const main = fileURLToPath(new URL("../../src/main.ts", import.meta.url))
  for (const [signal, code] of [["SIGINT", 130], ["SIGQUIT", 131]] as const) {
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", main, "--demo"], { stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, OMAWHATSAPP_IMAGES: "off" } })
    let drawn = false
    await new Promise<void>((resolve) => {
      child.stdout!.on("data", () => {
        if (!drawn) {
          drawn = true
          setTimeout(resolve, 300)
        }
      })
      setTimeout(resolve, 5000)
    })
    child.kill(signal)
    const ended = await new Promise<[number | null, string | null]>((resolve) => child.on("close", (at, by) => resolve([at, by])))
    expect(ended).toEqual([code, null])
  }
})
