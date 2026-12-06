// Whole screens at several sizes, from the synthetic demo at a fixed clock.
// UPDATE_GOLDEN=1 rewrites them; a diff is a visible change to review.
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { expect, test } from "../expect.ts"
import { harness } from "../harness.ts"

const cases: { name: string; columns: number; rows: number; keys: string[]; typed?: string; env?: Record<string, string> }[] = [
  { name: "home-80x24", columns: 80, rows: 24, keys: [] },
  { name: "home-120x36", columns: 120, rows: 36, keys: [] },
  { name: "oldest-200x60-drawer", columns: 200, rows: 60, keys: ["escape", "home"] },
  { name: "rail-60x20-narrow", columns: 60, rows: 20, keys: ["escape", "escape"] },
  { name: "review-100x30", columns: 100, rows: 30, keys: ["enter"], typed: "Synthetic *bold* reply 🚀" },
  { name: "keys-120x40", columns: 120, rows: 40, keys: ["f1"] },
  { name: "palette-80x24", columns: 80, rows: 24, keys: ["ctrl+p"] },
  { name: "actions-120x36", columns: 120, rows: 36, keys: ["f6"] },
  // ASCII mode: every cell printable ASCII, in a chat with ticks, a voice note and a reply.
  { name: "ascii-sam-100x30", columns: 100, rows: 30, keys: ["alt+2"], env: { OMAWHATSAPP_ASCII: "1" } },
  // Alacritty draws ZWJ sequences as their parts: split mode keeps the columns right there.
  { name: "emoji-split-120x36", columns: 120, rows: 36, keys: ["escape"], env: { OMAWHATSAPP_EMOJI: "split" } },
]

for (const item of cases) {
  test(`golden screen: ${item.name}`, async () => {
    const h = await harness({ columns: item.columns, rows: item.rows, ...(item.env ? { env: item.env } : {}) })
    if (item.typed) await h.type(item.typed)
    for (const key of item.keys) await h.press(key)
    const screen = h.screen() + "\n"
    if (item.env?.OMAWHATSAPP_ASCII) expect(screen).toMatch(/^[\x20-\x7e\n]*$/)
    if (item.env?.OMAWHATSAPP_EMOJI === "split") expect(screen).not.toContain("\u200d")
    const file = join(import.meta.dirname, `${item.name}.txt`)
    if (process.env.UPDATE_GOLDEN === "1" || !existsSync(file)) writeFileSync(file, screen)
    expect(screen).toBe(readFileSync(file, "utf8"))
  })
}
