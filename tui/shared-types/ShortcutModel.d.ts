// Strict facade for plugins/omawhatsapp/ShortcutModel.js.
import type { CatalogAction } from "./ShortcutCatalog.js"
export declare const actions: CatalogAction[]
export declare function action(id: string): CatalogAction | null
export declare function bindings(id: string, overrides: Record<string, string[]>, enterSends?: boolean): string[]
export declare function label(sequence: string): string
/** Qt key events only; the terminal normalizes its own keys. */
export declare function eventSequence(event: never): string
export declare function matches(id: string, event: never, overrides: Record<string, string[]>, enterSends: boolean): boolean
export declare function overlap(a: CatalogAction, b: CatalogAction): boolean
export declare function conflict(id: string, sequences: readonly string[], overrides: Record<string, string[]>, enterSends: boolean): string
export declare function captureError(id: string, sequence: string): string
export declare function configurationError(overrides: Record<string, string[]>, enterSends: boolean): string
/** Qt key events only. */
export declare function safeWhileTyping(event: never): boolean
