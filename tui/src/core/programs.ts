// The desktop programs the terminal starts, by absolute path, with an environment cut down to
// what they need: a PATH entry, LD_PRELOAD or a library path the shell carries never reaches
// them, and a `wl-copy` or `ffmpeg` earlier on PATH is never the one that runs.

export const PROGRAMS = {
  wlCopy: "/usr/bin/wl-copy",
  ffmpeg: "/usr/bin/ffmpeg",
  ffplay: "/usr/bin/ffplay",
} as const

/** What Wayland, PipeWire and PulseAudio clients need to find the session, and the locale. */
const PASSED = ["HOME", "XDG_RUNTIME_DIR", "WAYLAND_DISPLAY", "PULSE_SERVER", "PULSE_COOKIE", "PIPEWIRE_RUNTIME_DIR", "PIPEWIRE_REMOTE", "LANG", "LC_ALL"]

/** The environment for a desktop program: a fixed PATH and only the session variables above. */
export function programEnv(env: Record<string, string | undefined> = process.env): Record<string, string> {
  const out: Record<string, string> = { PATH: "/usr/bin:/bin" }
  for (const key of PASSED) {
    const value = env[key]
    if (value && !/[\0\n]/.test(value)) out[key] = value
  }
  return out
}
