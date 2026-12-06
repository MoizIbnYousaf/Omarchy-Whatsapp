// Strict facade for plugins/omawhatsapp/ComposerModel.js.
export declare function ownsOperation(owner: unknown, expected: unknown): boolean
export declare function demoMessage(text: string, hasAttachment: boolean, reply: unknown, nowMilliseconds: number): unknown
export declare function attachmentKey(value: unknown): string
export declare function remainingAttachments(current: unknown, partial: unknown): unknown
export declare function copyState(current: unknown): unknown
export declare function copyRequest(current: unknown): unknown
export declare function writeIntent(chatRef: unknown, kind: string, request: unknown, submitted: unknown): unknown
export declare function validWriteIntent(intent: unknown): boolean
export declare function writeIntentMatches(intent: unknown, chatRef: unknown, kind: string): boolean
export declare function startedIntentState(intent: unknown): unknown
export declare function completedIntentState(current: unknown, intent: unknown): unknown
export declare function failedIntentState(current: unknown, intent: unknown, details: unknown): unknown
export declare function pickedState(current: unknown, incoming: unknown, kind: string, limit: number): unknown
export declare function sameList(left: unknown, right: unknown): boolean
export declare function sameContext(left: unknown, right: unknown): boolean
export declare function startedState(current: unknown, kind: string, request: unknown): unknown
export declare function completedState(current: unknown, kind: string, request: unknown): unknown
export declare function failedState(current: unknown, kind: string, request: unknown, submitted: unknown, details: unknown): unknown
export declare function signatureOf(accounts: readonly unknown[], account: string): unknown
export declare function signedText(text: string, signature: { enabled: boolean; name: string; position: string } | null | undefined): string
