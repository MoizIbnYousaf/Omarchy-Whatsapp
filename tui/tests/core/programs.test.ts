import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "../expect.ts"
import { copyText } from "../../src/core/clipboard.ts"
import { PROGRAMS, programEnv } from "../../src/core/programs.ts"
import { Recorder } from "../../src/core/recorder.ts"

// wl-copy, ffmpeg and ffplay: absolute paths, never a PATH lookup, and only the session's
// variables. Nothing here runs the real programs.

test("desktop programs are fixed absolute paths, never looked up on PATH", () => {
  expect(PROGRAMS).toEqual({ wlCopy: "/usr/bin/wl-copy", ffmpeg: "/usr/bin/ffmpeg", ffplay: "/usr/bin/ffplay" })
  const recorder = new Recorder({ call: async () => ({ ok: true }) })
  expect(recorder.program).toBe("/usr/bin/ffmpeg")
  expect(recorder.playerProgram).toBe("/usr/bin/ffplay")
})

test("their environment keeps the session and drops preloads, library paths and the rest", () => {
  const env = programEnv({ PATH: "/home/x/bin:/usr/bin", HOME: "/home/x", XDG_RUNTIME_DIR: "/run/user/1000", WAYLAND_DISPLAY: "wayland-1", LD_PRELOAD: "/tmp/evil.so", LD_LIBRARY_PATH: "/tmp", NODE_OPTIONS: "--require /tmp/x", OMAW_TUI_HELPER: "/x" })
  expect(env).toEqual({ PATH: "/usr/bin:/bin", HOME: "/home/x", XDG_RUNTIME_DIR: "/run/user/1000", WAYLAND_DISPLAY: "wayland-1" })
})

test("copying and recording start their program with that environment", async () => {
  const dir = mkdtempSync(join(tmpdir(), "omawa-programs-"))
  const saved = { ...process.env }
  try {
    const dump = join(dir, "env.json")
    const program = join(dir, "fake")
    writeFileSync(program, `#!/usr/bin/python3 -I\nimport json, os, sys, signal, time\nopen(${JSON.stringify(dump)}, "w").write(json.dumps(dict(os.environ)))\nsys.stdin.read() if sys.argv[1:2] == ["--type"] else None\nsignal.signal(signal.SIGINT, lambda *_: sys.exit(0))\nsys.exit(0) if sys.argv[1:2] == ["--type"] else time.sleep(5)\n`, { mode: 0o700 })
    process.env.LD_PRELOAD = "/nonexistent/evil.so"
    process.env.OMAW_PRIVATE = "secret"
    expect(await copyText("synthetic", undefined, program)).toBe("wl-copy")
    const copied = JSON.parse(readFileSync(dump, "utf8")) as Record<string, string>
    expect(copied.PATH).toBe("/usr/bin:/bin")
    expect(copied.LD_PRELOAD).toBeUndefined()
    expect(copied.OMAW_PRIVATE).toBeUndefined()
    rmSync(dump)
    const path = join(dir, "voice.ogg")
    writeFileSync(path, "", { mode: 0o600 })
    const recorder = new Recorder({ call: async () => ({ ok: true, path }) }, program)
    await recorder.start("synthetic")
    for (let wait = 0; wait < 100; wait++) {
      try {
        readFileSync(dump)
        break
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
    }
    await recorder.stop("synthetic")
    const recorded = JSON.parse(readFileSync(dump, "utf8")) as Record<string, string>
    expect(recorded.PATH).toBe("/usr/bin:/bin")
    expect(recorded.LD_PRELOAD).toBeUndefined()
    expect(recorded.OMAW_PRIVATE).toBeUndefined()
  } finally {
    process.env = saved
    rmSync(dir, { recursive: true, force: true })
  }
})
