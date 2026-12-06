// Strict facade for plugins/omawhatsapp/AccountModel.js (generated into shared/ by gen-shared.mjs).
export interface SharedChat { jid: string; account?: string; name?: string; preview?: string; kind?: string; unread?: number; archived?: boolean; last_from_me?: boolean; last_sender?: string; last_media_type?: string; timestamp?: number }
export interface SharedMessage { id?: string; from_me?: boolean; sender?: string; sender_jid?: string; timestamp?: number; pending?: boolean; album_items?: { id?: string }[] }
export declare function accountOf(chat: { account?: string } | null | undefined): string
export declare function chatKey(account: string, jid: string): string
export declare function chatRef(account: string, jid: string): { account: string; jid: string }
export declare function refOf(chat: { account?: string; jid?: string } | null | undefined): { account: string; jid: string }
export declare function sameRef(left: unknown, right: unknown): boolean
export declare function sameChat(chat: unknown, account: string, jid: string): boolean
export declare function findChat<T>(chats: readonly T[], ref: unknown): T | null
export declare function responseMatches(responseChat: unknown, requestedRef: unknown, selectedRef: unknown): boolean
export declare function labelOf(chat: unknown): string
export declare function isMultiAccount(accounts: readonly unknown[]): boolean
export declare function accountIndex(accounts: readonly unknown[], name: string): number
export declare function accountOptions(accounts: readonly unknown[]): { scope: string; label: string }[]
export declare function normalizeScope(scope: string, accounts: readonly unknown[]): string
export declare const CHAT_VIEWS: string[]
export declare function matchesView(chat: SharedChat, view: string, searching: boolean): boolean
export declare function viewCount(chats: readonly SharedChat[], scope: string, view: string): number
export declare function filterChats<T extends SharedChat>(chats: readonly T[], scope: string, query: string, limit: number, view?: string): T[]
export declare function accountNameError(value: string, legacyAccount: string): string
export declare function statusReadiness(payload: unknown): unknown
export declare function unreadyAccountLabels(accounts: readonly unknown[]): string[]
export declare function unreadyAccountSummary(accounts: readonly unknown[]): string
export declare function previewPrefix(chat: unknown, multiAccount: boolean): string
export declare function storeDirectories(accounts: readonly unknown[], fallback: string): string[]
export declare function defaultStoreDirectory(configured: string, stateHome: string, home: string): string
export declare function forwardTargets<T>(chats: readonly T[], chat: unknown): T[]
export declare function forwardTargetsForRef<T>(chats: readonly T[], ref: unknown): T[]
export declare function unreadAnchorId(messages: readonly SharedMessage[], count: number): string
export declare function messageIndexOf(items: readonly SharedMessage[], id: string): number
export declare function hasStoredMessages(messages: readonly SharedMessage[]): boolean
export declare function sameRun(older: SharedMessage | null | undefined, newer: SharedMessage | null | undefined): boolean
export declare const PREVIEW_KINDS: Record<string, { kind: string; label: string }>
export declare function previewParts(chat: SharedChat): { kind: string; text: string }
export declare function previewSender(chat: SharedChat): string
export declare function deliveryGlyph(status: string | undefined): string
export declare function previewKindGlyph(kind: string): string
export declare const MEDIA_EXTENSIONS: Record<string, string>
export declare function lastPathSegment(value: string): string
export declare function safeMediaName(value: string): string
export declare function mediaExtension(item: unknown): string
export declare function boundedMediaName(name: string): string
export declare function saveNameFor(item: unknown): string
