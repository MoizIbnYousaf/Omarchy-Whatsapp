// Every module that adds dialogs or tap actions of its own, imported once for
// what it registers: app.ts imports this file, so loading the app loads them.
// A module registers at its top level with registerDialog (dialogs.ts) and
// onAct (pointer.ts); their tables live in registry.ts, so import order never
// matters.

import "./images.ts"
import "./viewer.ts"
import "./menus.ts"
import "./settings.ts"
import "./details.ts"
