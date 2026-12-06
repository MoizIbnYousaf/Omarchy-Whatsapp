// Strict facade for plugins/omawhatsapp/VoiceRecorderModel.js.
export declare function normalizeState(value: string): string
export declare function hasDraft(value: string): boolean
export declare function isCapturing(value: string): boolean
export declare function canReview(value: string): boolean
export declare function stateLabel(value: string, offline: boolean): string
export declare function elapsedLabel(milliseconds: number): string
export declare function progress(position: number, duration: number): number
