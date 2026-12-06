import { describe, expect, test } from "../expect.ts";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HelperBackend } from "../../src/core/bridge.ts";
test("real helper process receives private payload only on stdin", async () => {
  const dir = mkdtempSync(join(tmpdir(), "omawa-tui-"));
  try {
    const helper = join(dir, "helper");
    writeFileSync(helper, '#!/usr/bin/python3\nimport json,sys\np=json.load(sys.stdin)\nprint(json.dumps({"ok":True,"argv":sys.argv[1:],"payload":p}))\n', { mode: 0o700 });
    const backend = new HelperBackend(helper); const payload = { account: "synthetic-account", jid: "fake@example.invalid", text: "synthetic private message" };
    const r = await backend.call("send", payload); expect(r.argv).toEqual(["send"]); expect(r.payload).toEqual(payload);
    expect((await backend.call("status", {})).argv).toEqual(["status", "--request-stdin"]);
    await expect(backend.call("raw-shell", {})).rejects.toThrow("Unsupported");
    await expect(backend.call("send", { text: "x".repeat(65537) })).rejects.toThrow("too large");
  } finally { rmSync(dir, { recursive: true }); }
});
test("an incomplete mutation response is uncertain and is not retried", async () => {
  const dir = mkdtempSync(join(tmpdir(), "omawa-tui-"));
  try {
    const helper = join(dir, "helper"); writeFileSync(helper, '#!/usr/bin/python3\nprint("broken JSON")\n', { mode: 0o700 });
    try { await new HelperBackend(helper).call("send", { text: "synthetic" }); throw new Error("expected failure"); }
    catch (e) { expect((e as { uncertain: boolean }).uncertain).toBe(true); }
  } finally { rmSync(dir, { recursive: true }); }
});

// Timed-out writes: long enough for the helper's own limits, asked to stop before they are
// killed, and never left looking unsent.
import { writeTimeout } from "../../src/core/classify.ts";
import { BackendError } from "../../src/core/safe.ts";
import { Client } from "../../src/core/model.ts";
import { DemoBackend, demoChats } from "../../src/core/demo.ts";

/** Fails instead of hanging when a backend ignores the test's short limits. */
function within<T>(promise: Promise<T>, ms = 8000) {
  return Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("the backend ignored its time limit")), ms))]);
}

async function failure(promise: Promise<unknown>) {
  try { await within(promise); } catch (error) { return error as BackendError; }
  throw new Error("expected failure");
}

test("write limits cover the helper's own: ten 120 s uploads, and one for a voice note or sticker", () => {
  expect(writeTimeout("files")).toBeGreaterThan(10 * 120000);
  expect(writeTimeout("voice")).toBeGreaterThan(130000 - 1);
  expect(writeTimeout("sticker")).toBeGreaterThan(130000 - 1);
  expect(writeTimeout("send")).toBeGreaterThan(120000);
});

test("a timed-out write gets SIGTERM and a grace period, and its late partial is kept", async () => {
  const dir = mkdtempSync(join(tmpdir(), "omawa-tui-"));
  try {
    const helper = join(dir, "helper");
    writeFileSync(helper, `#!/usr/bin/python3 -I
import json, signal, sys, time
json.load(sys.stdin)
def stop(*_):
    print(json.dumps({"ok": False, "error": "Sent 1 of 2 attachments.", "partial": {"kind": "files", "sent_count": 1, "remaining_paths": ["/synthetic/two.jpg"], "outcome": "uncertain"}}))
    sys.exit(1)
signal.signal(signal.SIGTERM, stop)
print("", end="", flush=True)
time.sleep(30)
`, { mode: 0o700 });
    const backend = new HelperBackend(helper, { timeout: () => 300, grace: 4000 });
    const error = await failure(backend.call("files", { account: "w", jid: "a@x", paths: ["/synthetic/one.jpg", "/synthetic/two.jpg"] }));
    expect(error.uncertain).toBe(true);
    expect(error.partial?.remaining_paths).toEqual(["/synthetic/two.jpg"]);
    expect(error.partial?.sent_count).toBe(1);
  } finally { rmSync(dir, { recursive: true }); }
});

test("a helper that ignores SIGTERM is killed after the grace period and its outcome is abandoned", async () => {
  const dir = mkdtempSync(join(tmpdir(), "omawa-tui-"));
  try {
    const helper = join(dir, "helper");
    writeFileSync(helper, '#!/usr/bin/python3 -I\nimport json, signal, sys, time\njson.load(sys.stdin)\nsignal.signal(signal.SIGTERM, signal.SIG_IGN)\ntime.sleep(30)\n', { mode: 0o700 });
    const backend = new HelperBackend(helper, { timeout: () => 300, grace: 300 });
    const error = await failure(backend.call("files", { account: "w", jid: "a@x", paths: ["/synthetic/one.jpg"] }));
    expect(error.uncertain).toBe(true);
    expect(error.abandoned).toBe(true);
    expect(error.message).toContain("Every staged item may already have been delivered");
    // Killed, not left running: the process is gone within moments.
    for (let wait = 0; wait < 50 && backend.children.size; wait++) await new Promise((r) => setTimeout(r, 20));
    expect(backend.children.size).toBe(0);
  } finally { rmSync(dir, { recursive: true }); }
});

test("an abandoned attachment send re-stages nothing and locks the chat", async () => {
  const demo = new DemoBackend();
  const c = new Client({ call: async (cmd, p) => {
    if (cmd === "files") throw new BackendError("The helper did not finish and was stopped. Every staged item may already have been delivered: check the conversation before sending any of them again. Nothing was retried or re-staged.", true, undefined, true);
    return demo.call(cmd, p);
  } });
  await c.choose(demoChats[0]!);
  c.set({ draft: { text: "caption", paths: ["/synthetic/one.jpg", "/synthetic/two.jpg"], rev: 7 }, modal: "confirm" });
  await c.send();
  expect(c.state.draft.paths).toEqual([]);
  expect(c.state.draft.text).toBe("caption");
  expect(c.state.notice).toContain("Every staged item may already have been delivered");
  expect(c.state.uncertain).toBe(true);
  c.close();
});

test("a helper that predates a command is told apart from a broken one", async () => {
  const dir = mkdtempSync(join(tmpdir(), "omawa-tui-"));
  try {
    const helper = join(dir, "helper");
    // As argparse refuses an unknown command: usage on stderr, nothing on stdout, exit 2.
    writeFileSync(helper, '#!/bin/sh\necho "usage: omawhatsapp: error: invalid choice: app-lock" >&2\nexit 2\n', { mode: 0o700 });
    const old = await failure(new HelperBackend(helper).call("app-lock", { action: "status" }));
    expect(old.unsupported).toBe(true);
    writeFileSync(helper, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
    const broken = await failure(new HelperBackend(helper).call("app-lock", { action: "status" }));
    expect(broken.unsupported).toBe(false);
  } finally { rmSync(dir, { recursive: true }); }
});
