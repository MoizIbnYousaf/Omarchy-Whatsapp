// Whole screens with pictures, drawn in half blocks from synthetic pixels at a fixed clock: the
// Design team's moodboard album and a picture still to download, and the media viewer. A picture
// shows as ▀ cells here; the layout around it is what these keep. UPDATE_GOLDEN=1 rewrites them.
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { openMedia } from "../../src/ui/commands.ts"
import { expect, test } from "../expect.ts"
import { harness } from "../harness.ts"

const cases: { name: string; columns: number; rows: number; open?: string }[] = [
  { name: "images-design-120x36", columns: 120, rows: 36 },
  { name: "images-design-50x30", columns: 50, rows: 30 },
  { name: "images-viewer-80x24", columns: 80, rows: 24, open: "design-a6" },
  { name: "images-viewer-45x30", columns: 45, rows: 30, open: "design-a6" },
]

for (const item of cases) {
  test(`golden screen: ${item.name}`, async () => {
    const h = await harness({ columns: item.columns, rows: item.rows, env: { OMAWHATSAPP_IMAGES: "blocks" } })
    await h.press("alt+3")
    if (item.open) openMedia(h.ctx()!, h.client.state.messages.findIndex((message) => message.id === item.open))
    for (let round = 0; round < 4; round++) {
      h.timers.advance(200)
      await h.flush()
    }
    const screen = h.screen() + "\n"
    expect(screen).toContain("▀")
    const file = join(import.meta.dirname, `${item.name}.txt`)
    if (process.env.UPDATE_GOLDEN === "1" || !existsSync(file)) writeFileSync(file, screen)
    expect(screen).toBe(readFileSync(file, "utf8"))
  })
}
