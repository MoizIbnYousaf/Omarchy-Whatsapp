# Privacy and local data

[← Documentation](README.md)

OmaWhatsApp handles end-to-end encrypted data after it reaches your linked
device. Treat wacli's database and media directory as private.

Never commit WhatsApp session keys, `wacli.db`, `session.db`, WAL/SHM files,
media downloads, chat/message identifiers, phone numbers, exports, or real
conversation screenshots. Repository ignore rules help, but every staged diff
must still be reviewed before push.

Runtime data remains under `~/.local/state/`. Clipboard images use a private
runtime file, pass through wacli, and are removed in a `finally` path.
OmaWhatsApp's mode-`0600` preferences contain the bar badge visibility, the
dropdown density, and the desktop-notification choice, plus one private section
per account store holding that account's offline choice,
automatic-reading choice, the name it signs messages with (when the signature
is on), local notification acknowledgements, and the
per-chat watermark that decides which popups are still owed. Accounts never
read each other's section, so the same contact reachable from two linked
phones keeps two independent local badges. State reads and locks are descriptor-bound,
owner-checked, and no-follow; atomic replacement never follows a predictable
state-file symlink. They never leave the machine and are never written into
wacli's database.

The first-run setup writes only in your home folder and only after you agree:
the sync units in `~/.config/systemd/user`, links in `~/.local/bin` and, only
when you turn agent access on (it is off until you do), `~/.agents/skills`. It replaces only what is provably
this app's, moving copies an earlier install left unchanged to
`~/.local/state/omawhatsapp/setup-backup` instead of deleting them, and never touches a path that belongs to anything
else. Checking for updates
asks the repository's git remote for its latest commit; no chat data is sent.

Marking a chat read, automatically or from the chat list, sends WhatsApp an
app-state change that syncs the read state to the user's own devices by default.
Settings → Reading → Send read receipts to contacts is a separate per-account
opt-in, off by default even for users who enabled automatic reading. When on,
all mark-read paths request `wacli chats mark-read --receipts` (wacli 0.19.0+),
which dispatches receipts for stored unread incoming messages instead of an
app-state patch. WhatsApp privacy settings still apply: receipts may be
self-only, and a successful command does not guarantee sender-visible blue ticks.
Mark-unread and local badge acknowledgement never send sender receipts.

With a wacli build that keeps receipts, the mirror also records when each
recipient received, read, or played the messages you sent, as WhatsApp
reports it to your linked devices. The app shows that as ticks and never sends
anything for it. The rows are removed with their chat.

Such a build also keeps `presence.json` (mode `0600`) in the store while its
sync runs: which followed contacts are online, their last seen when they share
it, and who is typing. The app reads it directly and shows it for the open
chat; the terminal client reads the same file for who is typing (in its chat
list and header) and never writes or sends presence. To receive it, the account shows itself online to WhatsApp while the
window, or the dropdown on a conversation, has focus. That is off by default
and can be enabled in Settings → Reading. The same setting tells a chat that you
are typing (as keys are pressed in its message box, stopped after a few
seconds or when the box empties) or recording a voice note, through the
running sync only. The sync ends that online state by
itself about 90 seconds after the app stops renewing it, and removes the file
when it stops.

Desktop popups use a generic OmaWhatsApp title and new-message notice by
default, after every upgrade too. Settings → Notifications → What popups show
can raise that, after an explicit confirmation, to the sender (the chat name,
the account label when several are linked, and a group's author, with a count)
or to the sender and a preview of the message. Lowering it applies at once,
including to popups already queued. Chat names, senders, message previews and
avatar paths never enter process arguments or the environment: opt-in content
travels to the detached helper through its stdin pipe and from there straight
to the notification service over the session bus's local socket (a small
standard-library D-Bus client, never `notify-send`, `gdbus` or `busctl`). Those
popups are marked transient, which Omarchy's notification service honors by
keeping them out of its history file; another notification daemon may still
keep them. Omarchy also drops a transient popup it holds back over a fullscreen
window, leaving no trace; under do not disturb the helper sends the generic
notice instead, which the history keeps. If the bus cannot be reached the popup
falls back to the generic notice. No popup carries a chat photo. Notifications can be muted from the bar
icon. The legacy `notifications.preview` setting from older versions is kept for
compatibility and is never read as consent to show content.

An agent connected through `omawhatsapp-mcp` reads what its tools return:
chat names, message text, contacts, and attachment paths. That content goes
wherever the agent sends its prompts, which for a hosted model means the
model provider. Nothing is read until the agent calls a tool for a request,
the server keeps no copy, and every tool that changes WhatsApp is marked as a
write in its MCP annotations. The server asks nothing itself: confirmation is
the agent host's permission prompt, so a host configured to allow writes
without asking can change WhatsApp without one. An export writes one private
file where the user asked,
refused inside a repository unless separately authorized. A file sent from
`/tmp` is copied to the mode-`0700` `~/.local/state/omawhatsapp/outgoing`
folder, because the sandboxed sync service cannot see `/tmp`, and the copy is
removed as soon as the send returns.

Voice drafts are created under the mode-`0700`
`~/.local/state/omawhatsapp/voice-drafts` directory and finalized to mode
`0600`. They never leave the device during recording or preview. Capture opens
only after an explicit UI action, stops before review, and crosses WhatsApp
only after the user explicitly submits the reviewed draft. Failed sends remain
local for retry or discard; confirmed sends remove their draft.

The terminal client writes one file of its own:
`$XDG_STATE_HOME/omawhatsapp/terminal-uncertain.json` (normally
`~/.local/state/omawhatsapp/`). It lists the account and chat of each write
whose outcome was unknown, so that chat stays locked against further writes
until you check it and use `/reviewed`, even after a restart. It holds no
message text, attachment path or contact name. The folder is made mode `0700`;
the file is written mode `0600` through a new private temporary file and an
atomic rename, never through a symbolic link, and is read only if it is a
regular file you own in a folder no one else can use. Delete it to forget
every unreviewed chat.

Profile-photo refresh is an explicit remote read, never part of ordinary chat
browsing. The helper accepts only public, hostname-verified HTTPS targets,
pins each connection to the address it validated, and repeats that boundary at
every redirect. It keeps at most 2048 one-megabyte JPEG, PNG, or WebP files in
an owner-private cache with opaque names. CDN URLs, query tokens, account store
paths, and chat identifiers are not stored in that index or exposed to QML;
the UI receives only a validated absolute local path.

Group settings are read from WhatsApp only when "Load group settings" is
pressed (`wacli groups info`, an explicit remote read that pauses sync for a
moment); the invite link and pending join requests are likewise fetched only
on request. Group changes go through `wacli groups`, and a participant action
must name someone the mirror lists in that exact group.

Checking a typed number for a new chat is also an explicit remote read: the
helper runs `wacli contacts check`, which asks WhatsApp whether the number is
registered and stores nothing in the mirror. Pressing Message on a shared
contact nobody here has a chat with opens a draft chat for that person and
asks the same question once, as it opens; nothing is sent until Enter. With a
wacli build that delegates the check, it goes through the running sync, which
keeps running. The confirmed JID is kept for 15
minutes in the owner-private `new-chat-checks.json` (mode `0600`, at most 32
entries), so the first message can go to exactly that recipient; expired
entries are ignored and dropped the next time a number is checked.
Unregistered numbers are not kept. WhatsApp answers with the person's `@lid`;
wacli sends to it and files the chat under the phone JID when it knows the
mapping.

Desktop notifications are on by default and carry only a generic new-message
notice and the app icon unless you choose, and confirm, to show the sender or
a preview. The helper reads only the `dnd` flag of
`~/.local/state/omarchy/notifications.json` to keep the notification sound
quiet under do not disturb; the sound is the freedesktop theme's
`message-new-instant`, played with `pw-play`.

The sticker picker fetches the recent stickers that are not on this computer
yet into the same private media folder as other downloads, and remembers in
`stickers-gone.json` the ones WhatsApp answered 403/404/410 for, so they are
not requested again.

`lid-aliases.json` (mode `0600`) maps each `@lid` chat found in the mirror to
the contact's phone chat, as answered by `wacli --read-only contacts show`, so
a file wacli filed under the `@lid` still shows in that contact's chat.

So that the next message in a chat updates its popup instead of stacking a
new one, the helper keeps each chat's last popup id for an hour in the
owner-private `notify-ids.json` (mode `0600`, at most 64 entries, keyed by
account and chat JID).

If a foreground wacli operation briefly yields background sync, the helper
stores a crash-recovery intent containing only the public systemd unit name and
an opaque lock filename. It contains no account store path, chat identifier,
message, media, URL, or credential and is removed after sync is restored.

Child-process and clipboard pipes are drained incrementally under hard byte
caps. Chat names, senders, message bodies, filenames, button labels, and error
strings are always rendered as plain text in QML.

The shipped agent skill contains instructions only—no account, chat, message,
or media data. Its advanced gateway does not echo command arguments, because
they may contain phone numbers, JIDs, message text, filenames, invite codes,
locations, webhook destinations, or profile values. Agents must keep local
results, exports, event streams, downloaded media, and webhook secrets out of
repositories, issues, screenshots, and durable logs, and must use the helper
rather than touching a WhatsApp database directly.

For screenshots, open `omawhatsapp` with `{"demo":true}`. Demo mode contains
repository-owned sample data and performs no WhatsApp writes.

Text editors do not subscribe to automatic clipboard payload reads. Pasting
text is an explicit action: a separate process reads at most 1 MiB within three
seconds, and a result is discarded if its editing target changed. Account IDs
retain their stricter 256-byte/64-character validation. Failed attachment/text
reads are reported rather than retried through Qt. Clipboard contents and built
native modules are never stored in the source repository.

## Touchpad contact

Touchpad momentum (Settings → Chats, off by default) uses only the scroll
events the app's own windows receive. Stopping a coast by resting two fingers
on the touchpad is a separate opt-in: the helper below starts only while
momentum is on, and does nothing until `~/.config/omarchy/touchpad-momentum.json`
contains `{"contact_stop": true}`. When it is on, `bin/omawhatsapp_touchpad_contact.py`
reads the devices udev marks as touchpads and not as keyboards. It opens them read-only,
never grabs or injects input, keeps only whether two or more fingers are down,
and prints one word to the shell when they land. It stores and sends nothing.
When it is off the helper exits at once without opening any device.

Reading `/dev/input` usually needs membership of the `input` group. That
applies to every program you run, not only this one, and covers keyboards too;
the app never changes it.

## App lock

Settings → Reading → App lock is a privacy screen. With it on, the full app
and the bar dropdown cover everything, including open dialogs and the media
viewer, until the PIN or passcode is entered. While it shows, their keyboard
shortcuts are off, nothing behind it is marked read or sends a receipt, you
are not shown online, and every popup is the generic "New message" whatever
the notification content level. A popup clicked while locked opens the lock
first and its chat after unlocking. It locks when the shell starts (so it
survives a restart), after the chosen idle time (1 minute, 15 minutes or an
hour of not using either surface) or as soon as both are closed, and from
**Lock now**.

The terminal client honours the same lock. With it on, `omawhatsapp tui` opens
covered by a lock sheet and reads nothing (no chats, messages, settings or
pictures) until the PIN is entered; only the lock's own status and the
account status reach the helper. It locks again after the same idle time of
no key or tap in the terminal (this covers only the terminal; the desktop
keeps its own timer), from **Lock now** in its command palette (which locks
the desktop too), and within five seconds of the shared lock engaging
(Lock now or the idle timer on the desktop, or the shell starting), including
when the lock was turned on at the desktop after the terminal opened. An open
desktop window or dropdown likewise covers itself within five seconds of the
terminal's **Lock now**. Locking
drops every chat, message and cached page it read, closes open dialogs,
forgets decoded pictures and deletes every picture a Kitty terminal holds;
drafts stay. While locked every key except typing the PIN and quitting is
ignored. The PIN is shown as dots, sent only on the helper's stdin, and
forgotten as soon as it is sent. The terminal checks it with the helper's
`check` action, which uses the same verifier and throttle as the desktop but
leaves the desktop locked. If it cannot read the lock's state it stays
covered. With the lock off, or with a helper too old to know it, the terminal
asks once at start and is otherwise unchanged; `--demo` never locks.

The PIN never enters `preferences.json`, which Settings, the agent skill and
the MCP server read whole. The helper keeps a salted scrypt verifier in
`~/.local/state/omawhatsapp/app-lock.json` (mode `0600`, written like the rest
of its private state), checks every PIN itself with a constant-time compare,
and throttles wrong guesses: after five, each further one waits 30 seconds,
doubling up to an hour, and the wait survives a restart. Changing or removing
the PIN needs the current one. If you forget it, delete that file.

What it does not do: it is not encryption and not a login. It keeps out
someone glancing at or opening OmaWhatsApp at your unlocked computer. Anyone
who can use your session can still read the local mirror and its media, run
the `omawhatsapp` helper command, the MCP server or the agent skill, and
delete `app-lock.json`. Lock your computer when you step
away; use disk encryption for data at rest.

## Media previews

Original image decoders run only in bounded child processes. The shell receives raw pixels. The terminal client uses the same worker and keeps what it decodes in memory only; with Kitty graphics it sends the terminal raw pixels, never the original file or its path, and deletes them from the terminal when pictures are turned off, before an account-link handoff and on quit. Videos are never decoded in the terminal. Its demo draws pictures made by code and reads no media. Audio/video previews are regenerated without original metadata in a bounded worker and retained in anonymous memory, never a permanent decoded cache. Oversized or invalid previews fail closed. Originals remain unchanged. See [media security](MEDIA-SECURITY.md) for limits and scope.
