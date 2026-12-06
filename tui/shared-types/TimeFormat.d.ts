// Strict facade for plugins/omawhatsapp/TimeFormat.js.
export declare function clockPattern(preference: string, systemPattern: string): string
export declare function dayKey(timestamp: number): string
export declare function dayLabel(timestamp: number, now?: Date): string
export declare function startsDay(messages: readonly { timestamp: number }[], index: number): boolean
export declare function listStamp(timestamp: number, now: Date | undefined, clock: string, localeDatePattern: string): string
