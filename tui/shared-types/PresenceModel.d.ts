// Strict facade for plugins/omawhatsapp/PresenceModel.js. The terminal never sends presence.
export interface PresenceSnapshot { available: boolean; updatedAt: number; contacts: Record<string, unknown>; typing: Record<string, unknown> }
export declare const TYPING_TTL: number
export declare function parse(text: string): PresenceSnapshot | null
export declare function typingIn(snapshot: PresenceSnapshot | null, chatJid: string, nowSeconds: number): { jid: string; media: string; at: number }[]
export declare function isTyping(snapshot: PresenceSnapshot | null, chatJid: string, nowSeconds: number): boolean
export declare function lastSeenLabel(timestamp: number, now: Date, clockPattern: string): string
export declare function line(snapshot: PresenceSnapshot | null, chatJid: string, options: Record<string, unknown>): { text: string; live: boolean }
