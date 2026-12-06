// Every string from outside the process is terminal data: control characters
// (C0, C1, DEL) and bidi overrides are removed before it is stored or drawn,
// so OSC 52, BEL, CSI and RLO sequences can never reach the screen.
const UNSAFE = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g
// Whole escape sequences go, not just their introducer: CSI (ESC [ or 0x9b) up to its final byte,
// OSC, DCS, SOS, PM and APC up to BEL or ST, and two-byte escapes.
const SEQUENCES = /(?:\x1b\[|\x9b)[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]?|(?:\x1b[\]PX^_]|[\x90\x98\x9d\x9e\x9f])[^\x07\x1b\x9c]*(?:\x07|\x1b\\|\x9c)?|\x1b[\x20-\x7e]?/g

export function safe(value: unknown, limit = 4096) {
  return String(value ?? "").slice(0, limit).replace(SEQUENCES, "").replace(UNSAFE, "")
}

/** Like `safe`, but keeps nothing that could break a single row: newlines and tabs become spaces. */
export function safeLine(value: unknown, limit = 4096) {
  return safe(String(value ?? "").replace(/[\n\t\r]+/g, " "), limit)
}

export interface Partial {
  remaining_paths: string[]
  sent_count: number
}

export class BackendError extends Error {
  uncertain: boolean
  partial: Partial | undefined
  /** The helper never answered and was stopped: nothing it was given can be called unsent. */
  abandoned: boolean
  /** The helper does not know the command at all: one older than this client. */
  unsupported = false
  constructor(message: string, uncertain = false, partial?: Partial, abandoned = false) {
    super(message)
    this.uncertain = uncertain
    this.partial = partial
    this.abandoned = abandoned
  }
}
