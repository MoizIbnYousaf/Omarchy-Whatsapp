// Strict facade for plugins/omawhatsapp/FormatModel.js.
export interface WrapResult { text: string; start: number; end: number }
export declare const INLINE: Record<string, string>
export declare function escapeHtml(value: string): string
export declare function isWordChar(ch: string | undefined): boolean
export declare function isSpace(ch: string | undefined): boolean
export declare function inline(line: string): string
export declare function codeSpan(content: string, colors: { code: string }): string
export declare function toHtml(text: string, colors?: { dim?: string; code?: string }): string
export declare function hasFormatting(text: string): boolean
export declare function plain(text: string): string
export declare const WRAPS: Record<string, string>
export declare const PREFIXES: Record<string, string>
export declare function wrap(text: string, start: number, end: number, kind: string): WrapResult
export declare function prefixLines(text: string, start: number, end: number, kind: string): WrapResult
export declare function apply(text: string, start: number, end: number, kind: string): { head: number; end: number; insert: string; start: number; selectEnd: number; text: string } | null
