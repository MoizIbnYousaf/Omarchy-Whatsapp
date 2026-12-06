import { definePrimitive, type Key, type PrimitiveContext, type Rect, type RootProps } from "tui"

/** What a component tells an agent: its state, items and actions. */
export interface AgentDescription {
  state: Record<string, string | number | boolean | readonly string[]>
  items: readonly { value: string; label: string }[]
  actions: Record<string, (args: readonly string[]) => string>
}

// Three primitives carry the whole app: a Surface (a pane that takes the focus
// and keys), a Modal (a box over everything that traps keys) and a Pointer (one
// layer over the screen that takes every mouse and touch event, routed by the
// frame's hit regions in touch.ts). Surface and Modal tell agents what they
// show; none of them has styles of its own.

const NOTHING: AgentDescription = { state: {}, items: [], actions: {} }

export interface SurfaceProps extends RootProps {
  keys: (key: Key) => boolean
  describe?: () => AgentDescription
}

export const Surface = definePrimitive({
  name: "surface",
  state: (_context: PrimitiveContext<SurfaceProps>) => ({}),
  api: () => ({}),
  agent: (root) => root.props.describe?.() ?? NOTHING,
  slots: (slot, Root) => {
    const Area = slot("area", {
      focusable: true,
      keys: (key, part) => part.props.keys(key),
    })
    return { Root, Area }
  },
})

export interface ModalProps extends RootProps {
  title: string
  keys: (key: Key) => boolean
  describe?: () => AgentDescription
}

export const Modal = definePrimitive({
  name: "dialog",
  state: (_context: PrimitiveContext<ModalProps>) => ({}),
  api: () => ({}),
  agent: (root) => {
    const own = root.props.describe?.() ?? NOTHING
    return { ...own, state: { open: true, title: root.props.title, ...own.state } }
  },
  slots: (slot, Root) => {
    const Content = slot("content", {
      trap: true,
      keys: (key, part) => part.props.keys(key),
    })
    return { Root, Content }
  },
})

export interface PointerProps extends RootProps {
  /** A mouse key anywhere on the screen; true draws a frame now, false leaves it to the gesture's own pace. */
  mouse: (key: Key) => boolean
}

/**
 * The one region the mouse reaches: drawn last, over the whole screen (inside an open dialog, so
 * the dialog's trap lets it through). Drawn while the panes register no regions of their own, so
 * nothing under it turns the wheel into arrow keys or a click into a focus change.
 */
export const Pointer = definePrimitive({
  name: "pointer",
  state: (_context: PrimitiveContext<PointerProps>) => ({}),
  api: () => ({}),
  slots: (slot, Root) => {
    const Layer = slot("layer", {
      mouse: (key, part) => part.props.mouse(key),
    })
    return { Root, Layer }
  },
})

export const surfaceId = (id: string) => `${id}/area`

export type { Rect }
