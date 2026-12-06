#!/usr/bin/env node
// Stages the desktop's renderer-independent QML JS models as ES modules for
// the terminal client. Function bodies stay byte-for-byte identical; only the
// QML module declarations change. Usage:
//   node scripts/gen-shared.mjs [--plugin DIR] [--catalog FILE] [--out DIR]
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const options = { plugin: resolve(here, "../../plugins/omawhatsapp"), catalog: resolve(here, "../../bin/shortcuts.json"), out: resolve(here, "..") }
const argv = process.argv.slice(2)
for (let index = 0; index < argv.length; index += 2) {
  const name = (argv[index] ?? "").replace(/^--/, "")
  if (!(name in options) || argv[index + 1] === undefined) {
    throw new Error("Unknown option: " + argv[index])
  }
  options[name] = resolve(argv[index + 1])
}

// Models the terminal uses, and the only `.import`s they may make.
const MODELS = ["AccountModel", "ComposerModel", "FormatModel", "ShortcutCatalog", "ShortcutModel",
  "VoiceRecorderModel", "TimeFormat", "LinkModel", "EmojiModel", "MediaModel", "PresenceModel"]
const IMPORTS = { "ShortcutCatalog.js": "Catalog", "TimeFormat.js": "TimeFormat" }

// The three Qt formatting calls the shared models make, for clock and date
// patterns only (HH H hh h mm ss AP ap dd d MM M yyyy yy). No other Qt API is
// provided: any other use fails loudly when it runs.
const QT = `const Qt = (() => {
  const pad = (value) => String(value).padStart(2, "0")
  function format(date, pattern) {
    return String(pattern).replace(/yyyy|yy|MM|M|dd|d|HH|H|hh|h|mm|ss|AP|ap/g, (token) => {
      const hours = date.getHours(), twelve = hours % 12 === 0 ? 12 : hours % 12
      switch (token) {
        case "yyyy": return String(date.getFullYear())
        case "yy": return pad(date.getFullYear() % 100)
        case "MM": return pad(date.getMonth() + 1)
        case "M": return String(date.getMonth() + 1)
        case "dd": return pad(date.getDate())
        case "d": return String(date.getDate())
        case "HH": return pad(hours)
        case "H": return String(hours)
        case "hh": return pad(twelve)
        case "h": return String(twelve)
        case "mm": return pad(date.getMinutes())
        case "ss": return pad(date.getSeconds())
        case "AP": return hours < 12 ? "AM" : "PM"
        default: return hours < 12 ? "am" : "pm"
      }
    })
  }
  return { formatTime: format, formatDate: format, formatDateTime: format }
})();
`

const shared = join(options.out, "shared")
mkdirSync(shared, { recursive: true, mode: 0o700 })
for (const name of MODELS) {
  let text = readFileSync(join(options.plugin, name + ".js"), "utf8").replace(/^\.pragma library\n/, "")
  text = text.replace(/^\.import "([A-Za-z]+\.js)" as (\w+)$/gm, (line, file, alias) => {
    if (IMPORTS[file] !== alias) {
      throw new Error("Unsupported shared model import in " + name + ": " + line)
    }
    return `import * as ${alias} from "./${file}";`
  })
  if (/^\.(?:pragma|import)\b/m.test(text)) {
    throw new Error("Unsupported shared model declaration: " + name)
  }
  const names = [...text.matchAll(/^function (\w+)\(/gm), ...text.matchAll(/^var (\w+)\s*=/gm)].map((match) => match[1])
  const prefix = /\bQt\.format/.test(text) ? QT : ""
  writeFileSync(join(shared, name + ".js"), prefix + text + "\nexport { " + names.join(", ") + " };\n", { mode: 0o600 })
  copyFileSync(join(here, "../shared-types", name + ".d.ts"), join(shared, name + ".d.ts"))
}
writeFileSync(join(options.out, "catalog.json"), readFileSync(options.catalog), { mode: 0o600 })
