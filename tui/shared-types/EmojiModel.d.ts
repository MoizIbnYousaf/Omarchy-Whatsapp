// Strict facade for plugins/omawhatsapp/EmojiModel.js.
export interface Emoji { e: string; k: string }
export declare const FALLBACK: Emoji[]
export declare function parse(raw: string): Emoji[]
export declare function filter(emojis: readonly Emoji[], query: string, limit?: number): Emoji[]
export declare function remember(recent: readonly string[], emoji: string, limit?: number): string[]
export declare const GROUPS: { id: string; label: string; icon: string; first: string }[]
export declare function groups(emojis: readonly Emoji[]): { id: string; label: string; icon: string; items: Emoji[] }[]
export declare function layout(emojis: readonly Emoji[], recent: readonly string[], columns: number): { items: { kind: string; e?: string; k?: string; label?: string }[]; sections: { id: string; label: string; icon: string; index: number }[] }
export declare function sectionAt(sections: readonly { id: string; index: number }[], index: number): string
