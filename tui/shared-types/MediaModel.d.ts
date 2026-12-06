// Strict facade for plugins/omawhatsapp/MediaModel.js.
export interface MediaItem { media_type?: string; mime_type?: string; width?: number; height?: number }
export declare function mediaType(item: MediaItem | null | undefined): string
export declare function mimeType(item: MediaItem | null | undefined): string
export declare function isGifVideo(item: MediaItem | null | undefined): boolean
export declare function isVideo(item: MediaItem | null | undefined): boolean
export declare function isAnimatedImage(item: MediaItem | null | undefined): boolean
export declare function isImage(item: MediaItem | null | undefined): boolean
export declare function isAudio(item: MediaItem | null | undefined): boolean
export declare function isVisual(item: MediaItem | null | undefined): boolean
export declare function kind(item: MediaItem | null | undefined): string
export declare function aspectRatio(item: MediaItem | null | undefined, decodedWidth: number, decodedHeight: number): number
export declare function previewHeight(width: number, item: MediaItem | null | undefined, minimum: number, maximum: number, decodedWidth: number, decodedHeight: number): number
export declare function encodedFileUrl(path: string): string
export declare function formatDuration(milliseconds: number): string
