// A stand-in for the native media worker, for tests only: it never reads the file it is asked
// for. What it does comes from its own file name, which the test picks when it installs a copy.
import { basename } from "node:path"

const mode = basename(process.argv[1] ?? "").replace(/\.mjs$/, "").replace(/^omawa-media-worker-?/, "") || "good"
const chunks = []
process.stdin.on("data", (chunk) => chunks.push(chunk))
process.stdin.on("end", () => {
  const request = JSON.parse(Buffer.concat(chunks).toString("utf8"))
  // Only the two variables the decoder passes may be set.
  const keys = Object.keys(process.env).sort().join(",")
  if (keys !== "MALLOC_ARENA_MAX,PATH" || process.env.PATH !== "/usr/bin:/bin" || process.env.MALLOC_ARENA_MAX !== "1") {
    process.exit(3)
  }
  if (typeof request.path !== "string" || request.frame !== 0) {
    process.exit(4)
  }
  const width = 4
  const height = 3
  const header = JSON.stringify({ w: width, h: height, sw: 400, sh: 300, count: 1, index: 0, delay: 0 })
  const pixels = Buffer.alloc(width * height * 4, 200)
  const write = (text, body) => {
    process.stdout.write(text + "\n")
    process.stdout.write(body)
  }
  switch (mode) {
    case "good":
      write(header, pixels)
      return
    case "slow":
      setTimeout(() => write(header, pixels), 250)
      return
    case "hang":
      setTimeout(() => {}, 60000)
      return
    case "short":
      write(header, pixels.subarray(1))
      return
    case "long":
      write(header, Buffer.concat([pixels, Buffer.from([1])]))
      return
    case "bighead":
      write(header.slice(0, -1) + `,"pad":"${"x".repeat(600)}"}`, pixels)
      return
    case "badjson":
      write("{w:4,h:3}", pixels)
      return
    case "huge":
      write(JSON.stringify({ w: 5000, h: 3 }), pixels)
      return
    case "fraction":
      write(JSON.stringify({ w: 4.5, h: 3 }), pixels)
      return
    case "fail":
      write(header, pixels)
      process.exitCode = 1
      return
    case "edge":
      // Echoes the edge it was asked for in its width, so a test can see the clamp.
      write(JSON.stringify({ w: Math.min(request.edge, 64), h: 1 }), Buffer.alloc(Math.min(request.edge, 64) * 4, 1))
      return
    default:
      process.exit(5)
  }
})
