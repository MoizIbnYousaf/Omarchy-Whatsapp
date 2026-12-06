import { randomBytes } from "node:crypto"
import { closeSync, constants, fchmodSync, fstatSync, fsyncSync, mkdirSync, openSync, readSync, renameSync, unlinkSync, writeSync } from "node:fs"
import { basename, dirname } from "node:path"

// The terminal's one file of its own (terminal-uncertain.json), kept the way the helper keeps
// its state: in a folder the user owns at 0700, never through a symbolic link, written to a
// fresh temporary file that is flushed and renamed into place, and read with a size cap.

// Node opens every descriptor close-on-exec already.
const DIRECTORY = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW

function uid() {
  return typeof process.getuid === "function" ? process.getuid() : -1
}

/** Opens the folder without following a link; refuses one that is not the user's own. */
function openFolder(folder: string, create: boolean) {
  if (create) mkdirSync(folder, { recursive: true, mode: 0o700 })
  const descriptor = openSync(folder, DIRECTORY)
  try {
    const metadata = fstatSync(descriptor)
    if (!metadata.isDirectory() || metadata.uid !== uid()) throw new Error("The terminal's state folder is not privately owned.")
    if (create) fchmodSync(descriptor, 0o700)
    else if ((metadata.mode & 0o077) !== 0) throw new Error("The terminal's state folder is not private.")
    return descriptor
  } catch (error) {
    closeSync(descriptor)
    throw error
  }
}

/** The file's text, or undefined when it is missing, a link, not the user's, or over `limit` bytes. */
export function readPrivate(path: string, limit: number): string | undefined {
  let folder: number | undefined
  let descriptor: number | undefined
  try {
    folder = openFolder(dirname(path), false)
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const metadata = fstatSync(descriptor)
    if (!metadata.isFile() || metadata.uid !== uid() || metadata.size > limit) return undefined
    const buffer = Buffer.alloc(limit + 1)
    let length = 0
    while (length <= limit) {
      const read = readSync(descriptor, buffer, length, limit + 1 - length, null)
      if (!read) break
      length += read
    }
    return length > limit ? undefined : buffer.subarray(0, length).toString("utf8")
  } catch {
    return undefined
  } finally {
    if (descriptor !== undefined) closeSync(descriptor)
    if (folder !== undefined) closeSync(folder)
  }
}

/** Replaces the file whole, or throws and leaves what was there. */
export function writePrivate(path: string, text: string) {
  const folder = openFolder(dirname(path), true)
  const temporary = `${dirname(path)}/.${basename(path)}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`
  let descriptor: number | undefined
  try {
    descriptor = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
    const bytes = Buffer.from(text, "utf8")
    let written = 0
    while (written < bytes.length) written += writeSync(descriptor, bytes, written)
    fsyncSync(descriptor)
    closeSync(descriptor)
    descriptor = undefined
    renameSync(temporary, path)
    fsyncSync(folder)
  } catch (error) {
    if (descriptor !== undefined) closeSync(descriptor)
    try {
      unlinkSync(temporary)
    } catch {
      // Already renamed, or never made.
    }
    throw error
  } finally {
    closeSync(folder)
  }
}
