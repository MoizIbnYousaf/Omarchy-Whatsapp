import type { Reply } from "./model.ts"
import { BackendError } from "./safe.ts"

/** Reads by urgency: what the person is looking at, then a guess at what's next, then search. */
export type Priority = "foreground" | "prefetch" | "search"

const RANK: Record<Priority, number> = { foreground: 0, prefetch: 1, search: 2 }

interface Task {
  rank: number
  order: number
  start: () => void
}

/**
 * Runs reads at most `limit` at a time, the most urgent first and in order within a priority.
 * Writes never go through it: they are never queued behind a prefetch. A read whose signal aborts
 * gives up its slot at once, even if the process behind it is still finishing.
 */
export function createScheduler(limit = 2) {
  let running = 0
  let order = 0
  let peak = 0
  const queue: Task[] = []

  function pump() {
    while (running < limit && queue.length) {
      let best = 0
      for (let index = 1; index < queue.length; index++) {
        const task = queue[index]!
        const current = queue[best]!
        if (task.rank < current.rank || (task.rank === current.rank && task.order < current.order)) {
          best = index
        }
      }
      const [task] = queue.splice(best, 1)
      running++
      peak = Math.max(peak, running)
      task!.start()
    }
  }

  // Not generic: scriptc compiles only top-level generic functions, and every read is a Reply.
  const run = (priority: Priority, work: () => Promise<Reply>, signal?: AbortSignal): Promise<Reply> => {
    return new Promise<Reply>((resolve, reject) => {
      let settled = false
      let started = false
      const cancel = () => {
        if (settled) {
          return
        }
        settled = true
        if (started) {
          running--
        } else {
          const index = queue.indexOf(task)
          if (index >= 0) queue.splice(index, 1)
        }
        reject(new BackendError("Read cancelled."))
        pump()
      }
      const task: Task = {
        rank: RANK[priority],
        order: order++,
        start: () => {
          started = true
          work().then(
            (value) => {
              if (settled) return
              settled = true
              running--
              signal?.removeEventListener("abort", cancel)
              resolve(value)
              pump()
            },
            (error: unknown) => {
              if (settled) return
              settled = true
              running--
              signal?.removeEventListener("abort", cancel)
              reject(error)
              pump()
            },
          )
        },
      }
      if (signal?.aborted) {
        reject(new BackendError("Read cancelled."))
        return
      }
      signal?.addEventListener("abort", cancel, { once: true })
      queue.push(task)
      pump()
    })
  }

  return {
    run: run,
    /** Reads running now. */
    get running() {
      return running
    },
    /** Reads waiting for a slot. */
    get waiting() {
      return queue.length
    },
    /** The most that ever ran at once. */
    get peak() {
      return peak
    },
  }
}

export type Scheduler = ReturnType<typeof createScheduler>
