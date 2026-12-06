// However the run ends (a quit, a signal, the process exiting or crashing), the client closes
// (a write in flight is remembered as uncertain, a recording is discarded, helpers are stopped)
// and every picture sent to a kitty terminal is deleted. Each step runs once.

/** What a process offers: its events and its exit. */
export interface ProcessLike {
  on(event: string, listener: () => void): unknown
  exit(code?: number): void
}

export interface Endings {
  /** The orderly end: closes, gives the screen back, says farewell, then lets the run finish. */
  quit: (code: number) => void
  /** The same, synchronously, for when nothing else will run: the exit event and a crash. */
  cleanup: () => void
}

/** Signals that end the run, and their exit codes: a hang-up and a terminate end it as a quit does. */
const SIGNALS: [string, number][] = [["SIGTERM", 0], ["SIGHUP", 0], ["SIGINT", 130], ["SIGQUIT", 131]]

export function installEndings(proc: ProcessLike, endings: Endings) {
  for (const [signal, code] of SIGNALS) proc.on(signal, () => endings.quit(code))
  proc.on("exit", () => endings.cleanup())
  proc.on("uncaughtException", () => {
    try {
      endings.cleanup()
    } finally {
      proc.exit(1)
    }
  })
}
