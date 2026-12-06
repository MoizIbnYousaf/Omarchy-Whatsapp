// The size matrix: home, two conversations and the details at every size the
// design names, and settings and a message's menu at three of them, from the
// synthetic demo at a fixed clock. UPDATE_GOLDEN=1 rewrites them after review.
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { widthOf } from "tui"
import { openSettings } from "../../src/ui/settings.ts"
import { expect, test } from "../expect.ts"
import { harness, type Harness } from "../harness.ts"

const SIZES: [number, number][] = [[40, 12], [45, 30], [50, 30], [80, 24], [120, 40], [200, 60], [240, 70]]

/** One pane starts on the list: Enter opens the chat under its cursor there. */
async function open(h: Harness, columns: number) {
  if (columns < 80) await h.press("enter")
}

const STATES: Record<string, (h: Harness, columns: number) => Promise<void>> = {
  home: async (h) => {
    h.client.set({ selected: undefined, messages: [] })
    await h.flush()
  },
  lab: open,
  sam: async (h) => {
    await h.press("alt+2")
  },
  details: async (h, columns) => {
    await open(h, columns)
    // Wide screens open the details by themselves.
    if (columns < 160) await h.press("f4")
  },
  settings: async (h, columns) => {
    await open(h, columns)
    openSettings(h.ctx()!)
    await h.flush()
  },
  context: async (h, columns) => {
    await open(h, columns)
    await h.press("escape", "f6")
  },
}

const cases: [string, number, number][] = []
for (const [columns, rows] of SIZES) for (const state of ["home", "lab", "sam", "details"]) cases.push([state, columns, rows])
for (const [columns, rows] of [[45, 30], [80, 24], [200, 60]] as const) for (const state of ["settings", "context"]) cases.push([state, columns, rows])

for (const [state, columns, rows] of cases) {
  const name = `matrix-${state}-${columns}x${rows}`
  test(`golden matrix: ${name}`, async () => {
    const h = await harness({ columns, rows })
    await STATES[state]!(h, columns)
    // Blank rows at the foot are dropped: a golden file ends on its last drawn row.
    const screen = h.screen().replace(/\n+$/, "") + "\n"
    for (const line of screen.split("\n")) expect(widthOf(line)).toBeLessThanOrEqual(columns)
    const file = join(import.meta.dirname, `${name}.txt`)
    if (process.env.UPDATE_GOLDEN === "1" || !existsSync(file)) writeFileSync(file, screen)
    expect(screen).toBe(readFileSync(file, "utf8"))
  })
}
