# Architecture

[← Documentation](README.md)

How the resident service, the window, the bar dropdown, the helper and
wacli fit together, and where each one's responsibility ends.

## Lifetimes

- `Service.qml` is resident. It owns authentication/sync state, the chat rail,
  selected conversation, unread total, drafts-in-flight, one native voice
  recorder, and refresh cadence.
- `App.qml` is owned once by the resident service. Its window remains hidden
  until summoned and owns composition, focus, filtering, and visible drafts.
- `BarWidget.qml` hosts `Dropdown.qml`, a bar-anchored recent-chat view over
  the existing service. It never creates another backend or poller.
- `bin/omawhatsapp` is a bounded local bridge; it is not a daemon. Its focused
  commands serve the graphical client, while its classified `wacli` gateway
  accounts for every command leaf in the supported transport version.
- `skills/omawhatsapp` teaches compatible local agents to use that same bridge
  without bypassing its exact-chat and authorization boundaries.

The window can disappear without making the data path cold.

The bar click and global shortcut intentionally lead to different surfaces.
The click opens a compact interactive conversation client; `Super+Shift+W`
summons the full app. Both share the same selected exact JID, messages, write
serialization, offline state, voice draft, and resident refresh path.

The resident voice recorder opens the system microphone only after a click or
`Ctrl+Shift+V`. A second toggle, Escape, surface close, or chat switch stops
capture into review and releases the microphone. It does not send. The review
draft remains tied to the exact chat and optional reply ID captured at start;
only its explicit send action crosses the helper boundary.

Desktop popups are a third, opt-in surface with their own watermark. They
read the same chat rail but never the badge's acknowledged delta, so the badge
preference, a dismissal, and a closed window cannot silence them, and a chat
read on another device still notifies once when its timestamp advances. Only
the chat currently on screen is skipped, a burst is capped, and muted and
archived chats stay silent.

Unread state has two independent layers. wacli's `unread_count` remains the
authoritative WhatsApp value. OmaWhatsApp stores a mode-`0600` local
acknowledgement snapshot and derives only the bar's new-message delta from it.
The conversation on screen is read: selecting a chat, and every refresh that
finds new messages in it while a window is open, marks that exact chat read,
throttled so a failing write cannot loop. Replying marks it read too. A chat
the user marks unread stays unread until it is chosen again. wacli's
`chats mark-read` sends only a WhatsApp app-state patch that syncs the read
state to the user's own devices by default. The separate per-account
`sender_read_receipts` preference defaults to false and adds `--receipts` to
every read action on that account, including manual reads and reads after replies.
The helper checks for wacli 0.19.0+ before requesting receipts and rejects
unsupported or unknown versions without writing. Receipt mode dispatches stored
unread incoming messages through wacli; WhatsApp privacy settings determine
sender visibility. Settings can turn automatic reading off per account. Dismissing a badge stays
local.

## Accounts

wacli owns the account list. The helper reads it from `accounts list`, which
already resolves each account's absolute store, and keys its own private state
by that store rather than by account name, so renaming an account keeps its
history. A machine with no account config stays single account and keeps the
original sync unit. When named accounts are added, an existing root session is
exposed as `primary` through wacli's `--store` selector without rewriting its
config or moving data; configured accounts each get a
`wacli-sync@<name>.service` instance.

The chat rail merges every account and tags each row with the account it came
from. An account that has never synced is reported as unready beside the rail
instead of emptying it. Everything downstream of a row stays inside that row's
account: its mirror resolves the exact chat, its store scopes the badge
acknowledgement and the popup watermark, its unit is the one paused when the
store lock is contended, and its offline choice governs only its own writes.
Rail account filters are a pure view over those already-scoped rows; selecting
a filter never rewrites or infers a chat target. The explicit `+` flow delegates
linking to a terminal and keeps an existing root session addressable as
`primary` without moving its store or authoring wacli configuration.

## Data boundary

Read paths open wacli's SQLite mirror in URI read-only/query-only mode. Chat
targets are accepted only if their exact JID already exists in the local
`chats` table, preventing arbitrary destinations from crossing the UI/helper
boundary. All writes use wacli's public CLI.

The graphical chat boundary is intentionally narrower than the mirror: only `dm` rows
and `group` rows, groups inside a Community included, are discoverable.
Newsletter/channel rows, Community parents, broadcasts, and call-event data
stay out of this release's UI. Explicit agent requests can reach those
capabilities through the versioned parity registry without widening the chat
rail or its default write paths.

The advanced gateway is an argument-array adapter, not an arbitrary executable
passthrough. Every wacli 0.19.0 leaf has a fixed policy (0.17.1 is the
minimum accepted release). Local reads receive
`--read-only`; network work respects offline mode; local writes, sync,
WhatsApp writes, destructive operations, and interactive linking require
distinct current-request authorization tokens. Global options are structured
JSON fields, child output remains bounded, and unknown future leaves fail
closed until reviewed.

Media metadata is read with the message, but bytes stay in wacli's private
store. Existing files render locally. Missing files are fetched only after an
explicit click, and the helper verifies both chat JID and message ID against
the mirror before asking wacli to download anything.

Profile photos have a separate explicit remote-read boundary. One click asks
for metadata for a bounded recent-chat batch, downloads supported small HTTPS
images behind the helper, and stores them in an owner-private account-and-chat
keyed cache. CDN URLs and tokens never enter QML or persistent index data;
normal rail refreshes consult only the local cache.

wacli intentionally does not persist the original local path on outgoing
media rows. After a successful upload, OmaWhatsApp keeps a private, bounded,
mode-`0600` message-ID-to-path handoff under its own state directory. This
lets the just-sent image render immediately without touching wacli's database.
For a visual batch, that index also records a random local album ID and bounded
position/count metadata. The UI groups only those exact IDs; wacli still sends
and syncs each standards-compliant WhatsApp media message independently.

Group mention choices come only from participants and senders already indexed
inside that exact group. The helper rejects arbitrary mention JIDs before
passing the verified set to wacli.

Voice recordings live only in OmaWhatsApp's owner-private `voice-drafts`
directory. The helper accepts its own random filenames, rejects links and
paths outside that directory, requires a regular single-link file under 100
MiB, and verifies the final OGG/Opus header. A failed send retains the draft;
a confirmed send removes it without turning cleanup trouble into a duplicate
send opportunity.

`wacli sync --follow` normally owns the store. Supported sends delegate through
its companion socket. If that path is unavailable, the helper serializes a
bounded fallback, briefly yields the user service, sends, and restarts sync in
a `finally` block.

A yield has a cost that the helper cannot avoid. The short command connects
with the same WhatsApp session, and whatsmeow acknowledges to the server every
message and receipt that reaches that connection, while the command registers
no handler that stores them. Whatever arrives during the pause, including the
read receipts from reading a chat on another device, never reaches the mirror.
For that reason nothing yields by itself any more: automatic chat-photo refresh
is off by default (preferences version 4 turns it off), and the remaining
yields are user actions that official wacli cannot delegate: deletes, forwards,
pin, mute and archive, photo refresh and number checks. A wacli with the
additions listed in the README delegates deletes, forwards and number checks
too. Text, files, voice
notes, stickers, polls, reactions, edits and read state go through the sync
process's socket and never pause it.

A delegated file send can land under a contact's `@lid`: wacli's recipient
warmup swaps the phone JID for the JID WhatsApp answers with, and only its next
sync start migrates the row back. The helper folds such rows into the phone
chat at read time, resolving each `@lid` once with `wacli --read-only contacts
show` and caching the answer; it never reads `session.db` itself.

The offline choice (Settings → Background sync) is persisted privately and maps to
`systemctl --user disable --now wacli-sync.service`. Read paths remain usable;
all WhatsApp mutations fail closed until the user explicitly returns online.
Installer upgrades preserve that choice.

## Performance

- Chat and conversation reads are bounded and use wacli's chat/timestamp index.
- The resident service watches only `wacli.db` and its SQLite WAL sibling,
  then debounces change bursts before refreshing the chat rail and the visible
  conversation. A 12-second timer remains only as a recovery fallback.
- `ListView` virtualizes both rails; images decode asynchronously.
- Static images use bounded aspect-fit decoding, image GIFs and WebP stickers
  use `AnimatedImage`, and WhatsApp's MP4/F4V GIF messages use a muted looping
  `MediaPlayer`. A resident exact-message lease allows motion/audio on only one
  app, dropdown, or gallery surface; ordinary video and audio remain paused
  until requested.
- A native full-window gallery keeps image/GIF/video viewing inside the panel;
  its navigation and zoom boundaries are covered by offscreen QML tests.
- Search is debounced and scoped to the selected conversation.
- Window opening performs no network request.
- The terminal client's pictures follow one pipeline. `prepare-inputs` (a
  background read) builds the image worker. `core/media.ts` accepts it only
  from the private build cache, runs at most two at once and checks every
  byte it returns. `ui/images.ts` keeps the pixels in a 32-MiB memory store,
  keyed by account, chat, message, size and surface, and precomputes each
  picture's half-block samples, a blurred proxy for under dialogs, and, in
  Kitty mode, one image sent once. Layout reserves a picture's rows from its
  message alone, so decoding never moves the timeline. Drawing allocates
  nothing once warm, and half blocks add no styles. The demo swaps the worker
  for `core/synthetic.ts`, which draws its pictures in code. In Kitty mode
  `ui/round.ts` draws the interface's round corners as images as well: one for
  each shape and pair of colours, at most 320, made in code and deleted with
  the pictures.

## Terminal client

The terminal client (`tui/`, on vercel-labs/tui 0.5.0) redraws the whole
screen from its state every frame and keeps no retained widget tree; what
follows is how its chrome is layered.

- **Tokens** (`src/core/theme.ts`, `src/ui/tokens.ts`). `deriveTokens` turns a
  palette into the native app's surfaces, tones and sender hues with contrast
  floors; `createStyleSet` interns every style once per theme load, so a view
  asks for a style by surface, tone and flags without allocating. Veil,
  shadow, frost, press and hover are memoised style-to-style maps in eight
  steps, applied over what was drawn with `restyle`, which never touches
  image placeholder cells.
- **Palette source** (`createPaletteSource`). Omarchy's palette first; the
  terminal's OSC 10/11/4 replies, read by `main.ts` straight from stdin (tui
  keeps focus reports to itself, and an open dialog would take a reply as a
  key) and consumed in `app.ts` before any binding, may switch it once within
  half a second of each question. A switch bumps the palette stamp, which
  rebuilds the style set on the next frame.
- **Sheets** (`src/ui/glass.ts`). `drawSheet` places a sheet for its content
  rows (card, bottom sheet, full, side, anchored popover), veils the screen,
  draws the shadow, edges, title and `×`, and registers the scrim, the body
  and the grabber as touch regions above everything behind. The dialog draws
  into its body; `frostSheet` then blends what was under the card into its
  empty cells. Its rects are reused frame to frame. Capsules, buttons,
  segmented controls, toggles, fields and glass bands share one capsule
  drawing and register their own hit regions.
- **Dialogs** (`src/ui/dialogs.ts`). Each `Dialog` gives its content rows
  (fixed or for what it shows now), draws into the sheet's body and traps
  keys. Item lists are memoised on what they depend on, lists move with tui's
  `createListNavigation` past headers, long text scrolls in a tui
  `ScrollArea`, and spinners step with `pace` rather than a frame each. Other
  modules add dialogs with `registerDialog` and tap actions with `onAct`;
  their tables live in `registry.ts`, so import order never matters.
- **Toasts** (`src/ui/status.ts`). There is no status line. The notice and a
  pending key sequence float over the composer band's soft edge (or
  `layout.toast` at the foot of the list), wrapped to two lines and timed by
  the UI's timers, not by frames.
- **Find** (`src/ui/find.ts`). tui's `createFilter` over the loaded messages'
  folded texts newest first, built and matched within 2.5 milliseconds a
  frame from `contextFor`, which asks for another frame only while the scan
  has more to do. Hits are marked with one byte per message; stepping moves
  one hit through the filter's index.
- **Motion** (`src/ui/look.ts`). Springs and transitions are created once in
  the UI state and updated from the frame clock; `durationFor` makes them
  instant under reduced motion and caps them at 120 ms on Rex's one-pane
  tiers. The pressed control's tint fades in `drawMarks`, the last layer.

The bench (`scripts/omawhatsapp-tui --bench`) loads 50,000 synthetic messages
and reports frame-time percentiles for navigation and typing, find over all
of them, and a sheet's veil at 200x60; each must stay under the p99 budget
(`OMAWHATSAPP_BENCH_P99`, 4 ms).

## Message text

Message bodies stay plain text unless they use WhatsApp's formatting. Then
`FormatModel.js` renders them: it escapes the whole message first and emits
only its own fixed tags (bold, italic, strikethrough, spans for code and
monospace, list bullets and quotes), so a message can never produce a link,
an image, a style, or any other markup. Every other `Text` surface is plain
text, which a test enforces. Links open from chips under the body, never from
the body itself.

Shared contacts arrive from wacli as "Contact: Name (+number)" text. The helper
turns that exact shape into cards with the number, and with the person's JID
and chat when this account knows them; a lone line without a number stays text.

## Agent server

`bin/omawhatsapp-mcp` is a Model Context Protocol server over stdio, written
against the standard library like the helper. Each tool is one helper command
or one guarded gateway leaf with the authorization class the helper demands
(`remote-read`, `local-write`, `sync`, `whatsapp-write`, `destructive`, or an
exact `private-export:` path). The server resolves names to chats for reads,
requires exact JIDs for writes, turns times into the local zone, and trims
answers; it never opens `wacli.db`. Writes are annotated as not read-only, and
destructive ones as destructive, so hosts can ask before each call. A write is
never retried: a timeout may still have been delivered. The helper's `outcome`
field (`uncertain` or `not-sent`) reaches the agent with the error, so it can
say which happened.

Three helper commands exist for it: `attachments` (attachments across the
rail, folding @lid rows into the phone chat), `contact-tags`, and a `tag`
filter on `contacts-search`. Two helper repairs came out of its live tests:
wacli 0.18.3 files an outgoing poll or vote under the phone chat but takes its
kind and name from the @lid, so a person's chat with messages and kind
`unknown` is read as a DM under the name saved on the phone; and a file under
`/tmp` is sent from a private copy, since the delegated send is opened by
`wacli-sync.service`, whose `PrivateTmp` hides the user's `/tmp`.

## Extension boundary

OmaWhatsApp has no special chat names, task semantics, or personal capture
configuration. Personal workflows belong in separate, user-owned extensions.

## Custom keyboard bindings

`bin/shortcuts.json` is the bounded action catalog. `scripts/generate-shortcuts`
generates the embedded Python and QML catalogs; a regression checks that all
three agree. Only known action IDs and up to three canonical key strings per
action are accepted. There are no command strings or executable passthroughs.
The helper validates the complete map, rejects conflicts in overlapping contexts,
and saves it through the existing locked, atomic private preferences path.
Reading is tolerant per entry: an unknown action ID or an entry this release
would not accept, as left by another release, is dropped on its own, so a
rollback or upgrade keeps every other saved binding.
Absent entries inherit defaults; an empty list disables a binding. A saved
binding wins over a default added after it: when an absent action's default
keys would conflict with a saved binding, the helper publishes that action as
`[]`, so status, settings and every later write see a conflict-free map. This
is recomputed on each read rather than migrated once, needs no version bump for
future defaults, and never changes an entry the map names; the next
preferences write stores it as an ordinary saved choice. Preferences are
device-wide. Status and settings responses publish `shortcuts` to the resident
service so both surfaces use the same acknowledged map; the QML never runs
ahead of its helper, so it uses that map as published.

`ShortcutModel.js` owns event normalization, defaults, context overlap and
conflict messages. In-app QML Shortcuts, navigation handlers, composers, the
media viewer, forwarding dialog and their hints resolve against that model.
Settings suspends full-app actions while keys are recorded. Capturing keys
never invokes an action; the editor waits for helper success before dismissing,
and preserves the proposed change on failure. Demo edits stay in memory.

## Clipboard-safe native editors

`SafeTextField`, `SafeTextArea` and `SafeTextEdit` use the small native module in
`native/inputs.cpp`. Every product editor uses one of these wrappers. The native
constructors remove only that editor's Qt clipboard-change connection, expose
clipboard availability without reading its payload, and change read-only state
without entering Qt's eager clipboard probe. Ordinary input and IME handling
remain in Qt. Explicit paste uses a child `wl-paste` process, a 1 MiB byte limit,
a three-second deadline and an editing-generation check. Native middle-button
paste and native text drops are disabled. Existing attachment drops use the
app's separately validated staging path.

`prepare-inputs` compiles bundled source locally, without downloading code, into
a private source/Qt-keyed cache. The module uses Qt's private input API and must
match the installed Qt; it is rebuilt after Qt changes. The resident service
loads that module before either application or mini-client loader becomes
active. A compiler or module failure leaves those loaders inactive and reports
the error in the bar tooltip. There is no ordinary-editor fallback. The CLI and
background sync do not depend on this native UI module.
