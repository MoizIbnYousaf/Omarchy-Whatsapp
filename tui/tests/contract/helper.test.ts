// The terminal against the real helper: a synthetic wacli store (made-up chats only), the helper
// in source run as a process over the real bridge, and the Client and screen fed what it answers.
// The demo backend is the terminal's own stand-in; this is what keeps the stand-in honest.
//
// The contract under test is the one the desktop reads too: the rail's newest message is the one
// the open chat shows last (at the bottom), pages go back in time, and a write to the store shows
// in both the rail and the open chat.
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { HelperBackend } from "../../src/core/bridge.ts"
import { Client, type Chat } from "../../src/core/model.ts"
import { createPresenceLook, createStoreLook } from "../../src/core/storewatch.ts"
import { expect, test } from "../expect.ts"
import { harness } from "../harness.ts"

const HELPER = process.env.OMAW_TUI_HELPER ?? ""
const BUILDER = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/synthetic_store.py")

interface Newest { newest_id: string; newest_ts: number; newest_text: string; oldest_id: string; count: number }
interface Store { root: string; store: string; chats: Record<string, Newest> }

function python(args: string[]) {
  const result = spawnSync("python3", ["-I", BUILDER, ...args], { encoding: "utf8", timeout: 30000 })
  if (result.status !== 0) throw new Error(`synthetic store: ${result.stderr}`)
  return JSON.parse(result.stdout) as { store: string; wacli: string; chats: Record<string, Newest> }
}

/** A fresh synthetic store, and the helper pointed at it (and only at it) through its environment. */
function synthetic(): Store {
  const root = mkdtempSync(join(tmpdir(), "omaw-contract-"))
  const built = python(["build", root])
  const run = join(root, "run")
  mkdirSync(run, { mode: 0o700 })
  Object.assign(process.env, {
    WACLI_STORE_DIR: built.store, WACLI_BIN: built.wacli, XDG_STATE_HOME: join(root, "state"),
    XDG_CONFIG_HOME: join(root, "config"), XDG_CACHE_HOME: join(root, "cache"), XDG_RUNTIME_DIR: run,
  })
  return { root, store: built.store, chats: built.chats }
}

async function until(done: () => boolean, ms = 8000) {
  const start = Date.now()
  while (!done()) {
    if (Date.now() - start > ms) throw new Error("timed out waiting for the helper")
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
}

const skip = HELPER ? false : "needs the helper in source (OMAW_TUI_HELPER)"

test("every chat opens on the message the rail shows, at the bottom, with the page in time order", { skip }, async () => {
  const store = synthetic()
  try {
    const client = new Client(new HelperBackend(HELPER))
    await client.refresh()
    const chats = client.state.chats
    expect(chats.map((chat) => chat.jid).sort()).toEqual(Object.keys(store.chats).sort())
    for (const chat of chats) {
      const truth = store.chats[chat.jid]!
      // The rail agrees with the store...
      expect(chat.last_message_id).toBe(truth.newest_id)
      expect(chat.timestamp).toBe(truth.newest_ts)
      await client.choose(chat)
      await until(() => client.state.messages.length > 0)
      const messages = client.state.messages
      // ...and the open chat agrees with the rail: newest last, selected, in time order.
      expect(messages.at(-1)!.id).toBe(truth.newest_id)
      expect(messages.at(-1)!.id).toBe(chat.last_message_id)
      expect(client.state.selectedMessage).toBe(messages.length - 1)
      for (let at = 1; at < messages.length; at++) expect(messages[at]!.timestamp >= messages[at - 1]!.timestamp).toBe(true)
    }
    // Two messages in one second keep the store's order: the later row is the newer.
    const alex = chats.find((chat) => chat.jid === "alex@s.whatsapp.net")!
    await client.choose(alex)
    await until(() => client.state.messages.at(-1)?.id === "a0003")
    expect(client.state.messages.map((message) => message.id)).toEqual(["a0001", "a0002", "a0003"])
  } finally {
    rmSync(store.root, { recursive: true, force: true })
  }
})

test("paging back loads the older days in order, joined without a gap or a repeat", { skip }, async () => {
  const store = synthetic()
  try {
    const client = new Client(new HelperBackend(HELPER))
    await client.refresh()
    const studio = client.state.chats.find((chat) => chat.jid === "studio@g.us")!
    await client.choose(studio)
    await until(() => client.state.messages.length > 0)
    expect(client.state.hasMore).toBe(true)
    const first = client.state.messages.length
    expect(first < store.chats["studio@g.us"]!.count).toBe(true)
    while (client.state.hasMore) await client.loadMessages(true)
    const ids = client.state.messages.map((message) => message.id)
    expect(ids.length).toBe(store.chats["studio@g.us"]!.count)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids[0]).toBe(store.chats["studio@g.us"]!.oldest_id)
    expect(ids.at(-1)).toBe(store.chats["studio@g.us"]!.newest_id)
    // s0000 … s0259: ids count up with time, so time order is id order.
    expect(ids).toEqual([...ids].sort())
  } finally {
    rmSync(store.root, { recursive: true, force: true })
  }
})

test("on screen: the open chat ends with the rail's newest message, not the oldest page", { skip }, async () => {
  const store = synthetic()
  try {
    const h = await harness({ backend: new HelperBackend(HELPER), demo: false, columns: 120, rows: 36 })
    await until(() => h.client.state.chats.length === 3)
    const studio = h.client.state.chats.find((chat) => chat.jid === "studio@g.us")!
    await h.client.choose(studio)
    await until(() => h.client.state.messages.length > 0)
    await h.flush()
    const screen = h.screen()
    // The rail's preview and the conversation's last line say the same newest text.
    expect(screen).toContain("newest in studio")
    expect(screen).not.toContain("oldest in studio")
    const lines = screen.split("\n")
    const newestLine = lines.findLastIndex((line) => line.includes("newest in studio"))
    const someOlder = lines.findIndex((line) => /studio note 2[0-5]\d/.test(line))
    expect(someOlder >= 0 && someOlder < newestLine).toBe(true)
  } finally {
    rmSync(store.root, { recursive: true, force: true })
  }
})

test("a message written to the store shows in the rail and the open chat within the quick look", { skip }, async () => {
  const store = synthetic()
  try {
    const client = new Client(new HelperBackend(HELPER))
    await client.refresh()
    const studio = client.state.chats.find((chat) => chat.jid === "studio@g.us")!
    await client.choose(studio)
    await until(() => client.state.messages.at(-1)?.id === "s0259")
    const look = createStoreLook(() => [store.store], () => client.storeChanged())
    look()
    const timer = setInterval(look, 250)
    try {
      const wrote = Date.now()
      python(["add", store.root, "studio@g.us", "s9999", String(Math.max(...Object.values(store.chats).map((chat) => chat.newest_ts)) + 600), "just landed"])
      await until(() => client.state.messages.at(-1)?.id === "s9999", 4000)
      const rail = client.state.chats.find((chat: Chat) => chat.jid === "studio@g.us")!
      expect(rail.last_message_id).toBe("s9999")
      expect(rail.preview).toContain("just landed")
      expect(client.state.chats[0]!.jid).toBe("studio@g.us")
      expect(Date.now() - wrote < 3000).toBe(true)
    } finally {
      clearInterval(timer)
    }
  } finally {
    rmSync(store.root, { recursive: true, force: true })
  }
})

test("search everything lists a chat's newest matches first", { skip }, async () => {
  const store = synthetic()
  try {
    const client = new Client(new HelperBackend(HELPER))
    await client.refresh()
    const studio = client.state.chats.find((chat) => chat.jid === "studio@g.us")!
    const hits = await client.searchChat(studio, "studio note", new AbortController().signal)
    // Oldest first like every page the Client keeps; the dialog shows the last 20, newest first.
    expect(hits.at(-1)!.id).toBe("s0258")
    expect(hits.slice(-20).reverse()[0]!.id).toBe("s0258")
  } finally {
    rmSync(store.root, { recursive: true, force: true })
  }
})

test("who is typing comes from the store's presence.json, as the desktop reads it, and ends on time", { skip }, async () => {
  const store = synthetic()
  try {
    const h = await harness({ backend: new HelperBackend(HELPER), demo: false, columns: 120, rows: 36 })
    await until(() => h.client.state.chats.length === 3)
    h.client.setAccountStores([{ account: "primary", store: store.store }])
    const now = 1_900_000_000
    h.client.wallSeconds = () => now
    const studio = h.client.state.chats.find((chat) => chat.jid === "studio@g.us")!
    await h.client.choose(studio)
    await until(() => h.client.state.messages.length > 0)
    writeFileSync(join(store.store, "presence.json"), JSON.stringify({
      version: 1, available: true, updated_at: now, contacts: {},
      typing: { "studio@g.us": { "riya@s.whatsapp.net": { at: now - 2, media: "" } }, "alex@s.whatsapp.net": { "alex@s.whatsapp.net": { at: now - 1, media: "" } } },
    }))
    createPresenceLook(() => [store.store], (dir, text) => h.client.applyPresence(dir, text))()
    const chat = (jid: string) => h.client.state.chats.find((item) => item.jid === jid)!
    // A group names the typer (from the open chat's own messages); a direct chat just types.
    expect(chat("studio@g.us").typing).toBe("Riya")
    expect(chat("alex@s.whatsapp.net").typing).toBe("typing")
    expect(chat("quiet@s.whatsapp.net").typing).toBeUndefined()
    await h.flush()
    expect(h.screen()).toContain("Riya is typing")
    // A helper refresh does not drop it: the rail is decorated again.
    await h.client.refresh()
    expect(chat("studio@g.us").typing).toBe("Riya")
    // Never followed by "paused", it stops after the shared 25 s, as on the phone and the desktop.
    h.client.wallSeconds = () => now + 30
    h.client.presenceTick()
    expect(chat("studio@g.us").typing).toBeUndefined()
    expect(chat("alex@s.whatsapp.net").typing).toBeUndefined()
    await h.flush()
    expect(h.screen()).not.toContain("is typing")
  } finally {
    rmSync(store.root, { recursive: true, force: true })
  }
})
