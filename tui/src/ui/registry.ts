import type { Ctx } from "./ctx.ts"
import type { Dialog } from "./dialogs.ts"
import type { Hit } from "./touch.ts"

// The tables modules add to as they load: tap handlers by action prefix, and
// dialogs by kind. They live here, in a module that imports nothing at run
// time, so a module can register at its top level whatever order the imports
// run in; `onAct` in pointer.ts and `registerDialog` in dialogs.ts fill them.

/** What a registered region does: a tap or a long press, at a cell. */
type ActHandler = (ctx: Ctx, hit: Hit, gesture: "tap" | "long", x: number, y: number) => void

const actHandlers: { prefix: string; handler: ActHandler }[] = []

const dialogTable: Record<string, Dialog> = {}

export { actHandlers, dialogTable }
export type { ActHandler }
