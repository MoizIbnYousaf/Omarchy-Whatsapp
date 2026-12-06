import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "../expect.ts"
import { Client } from "../../src/core/model.ts"

// terminal-uncertain.json, through the Client the way the app keeps it: a planted link, a folder
// someone else could write, or an oversized file is never followed, trusted or read.

const chat = { jid: "123@s.whatsapp.net", account: "work", name: "x", preview: "", unread: 0 }

function scratch() {
  const root = mkdtempSync(join(tmpdir(), "omaw-uncertain-"))
  return { root, folder: join(root, "omawhatsapp"), file: join(root, "omawhatsapp", "terminal-uncertain.json"), done: () => rmSync(root, { recursive: true, force: true }) }
}

async function save(file: string, keys: string[]) {
  const client = new Client({ call: async () => ({ ok: true }) }, false)
  client.uncertainFile = file
  for (const key of keys) (client as unknown as { uncertainTargets: Set<string> }).uncertainTargets.add(key)
  client.set({ selected: chat })
  // /reviewed clears the open chat and saves the rest.
  await client.command("/reviewed")
  client.close()
}

function load(file: string) {
  const client = new Client({ call: async () => ({ ok: true }) }, false)
  client.uncertainFile = file
  client.loadUncertain()
  return client
}

test("the uncertain file is private, replaced whole and leaves no temporary file", async () => {
  const s = scratch()
  try {
    await save(s.file, ["work\na@x", "work\nb@x"])
    expect(statSync(s.folder).mode & 0o777).toBe(0o700)
    expect(statSync(s.file).mode & 0o777).toBe(0o600)
    expect(readdirSync(s.folder)).toEqual(["terminal-uncertain.json"])
    expect(load(s.file).isUncertain({ ...chat, jid: "b@x" })).toBe(true)
    // A folder that drifted open is made private again by the next write.
    chmodSync(s.folder, 0o755)
    await save(s.file, ["work\na@x"])
    expect(statSync(s.folder).mode & 0o777).toBe(0o700)
  } finally {
    s.done()
  }
})

test("a planted link at the file, its old temporary name or the folder is never written through", async () => {
  const s = scratch()
  try {
    mkdirSync(s.folder, { mode: 0o700 })
    const victim = join(s.root, "victim")
    writeFileSync(victim, "keep")
    // The old writer used a fixed `.tmp` name and followed it.
    symlinkSync(victim, s.file + ".tmp")
    symlinkSync(victim, s.file)
    await save(s.file, ["work\na@x"])
    expect(readFileSync(victim, "utf8")).toBe("keep")
    expect(lstatSync(s.file).isSymbolicLink()).toBe(false)
    // A folder that is a link to somewhere else is refused whole.
    const elsewhere = join(s.root, "elsewhere")
    mkdirSync(elsewhere, { mode: 0o700 })
    const linked = join(s.root, "linked")
    symlinkSync(elsewhere, linked)
    await save(join(linked, "terminal-uncertain.json"), ["work\na@x"])
    expect(readdirSync(elsewhere)).toEqual([])
  } finally {
    s.done()
  }
})

test("reading refuses a linked, oversized or shared uncertain file", async () => {
  const s = scratch()
  try {
    mkdirSync(s.folder, { mode: 0o700 })
    const outside = join(s.root, "outside.json")
    writeFileSync(outside, JSON.stringify(["work\na@x"]))
    symlinkSync(outside, s.file)
    expect(load(s.file).isUncertain({ ...chat, jid: "a@x" })).toBe(false)
    rmSync(s.file)
    writeFileSync(s.file, JSON.stringify(["work\na@x", "x".repeat(200_000)]), { mode: 0o600 })
    expect(load(s.file).isUncertain({ ...chat, jid: "a@x" })).toBe(false)
    writeFileSync(s.file, JSON.stringify(["work\na@x"]), { mode: 0o600 })
    expect(load(s.file).isUncertain({ ...chat, jid: "a@x" })).toBe(true)
    chmodSync(s.folder, 0o777)
    expect(load(s.file).isUncertain({ ...chat, jid: "a@x" })).toBe(false)
    expect(existsSync(s.file)).toBe(true)
  } finally {
    chmodSync(s.folder, 0o700)
    s.done()
  }
})
