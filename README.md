<h1 align="center">OmaWhatsApp</h1>

<p align="center"><strong>WhatsApp, native to Omarchy: in the shell and in your terminal. Not a browser tab.</strong></p>

<p align="center">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-7aa2f7"></a>
  <img alt="Omarchy 4 Quattro" src="https://img.shields.io/badge/Omarchy-4%20Quattro-7aa2f7">
  <img alt="wacli 0.17.1 or newer" src="https://img.shields.io/badge/wacli-0.17.1%2B-7aa2f7">
  <img alt="Terminal client: Node.js 24 or newer" src="https://img.shields.io/badge/terminal-Node.js%2024%2B-7aa2f7">
</p>

A fast, local-first WhatsApp client for [Omarchy](https://omarchy.org), with
two front ends: a native Quickshell app that lives in your bar, and a terminal
client built on [vercel-labs/tui](https://github.com/vercel-labs/tui) that
draws the same app, screen for screen, in your terminal. Both read one private
local mirror kept by [`wacli`](https://github.com/openclaw/wacli) and follow
your Omarchy theme. No Electron, no browser wrapper and no server of its own:
messages go only to WhatsApp.

![The desktop app and the terminal client side by side, showing the same demo chats](docs/screenshots/tui-side-by-side.png)

## Two ways to use it

| | Desktop app | Terminal client |
|---|---|---|
| Opens with | The bar icon, the Apps menu or your shortcut | `omawhatsapp tui` |
| Runs on | Quickshell, in the Omarchy shell | Node.js 24, in any true-colour terminal, from 40×12 to ultrawide |
| Pictures | Native image views and a media viewer | Kitty graphics on kitty, Ghostty and Rex, half blocks elsewhere, a full-screen viewer |
| At its best | Quick replies from the bar, notifications, video | Keyboard-first work in any terminal window, at any size |
| Notifications, read receipts, typing | Yes, as the phone does | Left to the desktop app: the terminal marks nothing read and sends no typing or presence |

Everything else is shared. There is one install and one helper, so both use
the same linked accounts, local history, shortcuts, signatures and app lock,
and every message goes through the same guarded transport: private values on
a bounded stdin pipe, never on a command line, and no write retried by itself.
Use either, or both at once.

## The desktop app

![OmaWhatsApp: the full app and the bar dropdown](preview.png)

**Opens instantly, works offline.** Chats and messages come from a local
SQLite mirror, so the window never waits for the network. New messages appear
the moment sync writes them, without polling. Pause sync and the whole archive
stays readable and searchable.

**Reply from the bar.** Click the bar icon for a compact client: recent chats,
the conversation, and a real composer with files, emoji and voice notes. Most
replies never need the full window.

**Everything a chat needs.** Replies, edits, reactions, polls, stickers,
albums, up to 10 files with a caption, real `@` mentions, voice notes you
review before sending, forwarding to several chats at once with a note, and
deleting many messages together.

**Feels like the phone.** The chat on screen is read, replying marks it read,
and the contact sees you typing. Desktop notifications hide private content
unless you choose to show the sender or a preview, open the chat on click and
can be answered from the bar. Muted and archived chats stay quiet.

**Several accounts, one list.** Link more than one number: the chat list
merges them, each account has its own color, and each can pause its sync or
silence its notifications on its own.

**Native to Omarchy.** Theme colors and fonts, keyboard-first everywhere, and
real layouts from a wide window down to 360 px. Quit with `Ctrl+Q`, and choose
whether it starts with the system.

**Your keyboard, your way.** Settings → Shortcuts lets you click a key to
change it, add alternatives, resolve conflicts, or restore defaults across 50
actions; the terminal client uses the same bindings.
[Shortcut reference](docs/SHORTCUTS.md).

**Private by design.** No account, server or telemetry of its own. Reading a
chat sends no sender receipt by default. A separate per-account opt-in
requests receipts with wacli 0.19.0+; WhatsApp privacy settings still apply.
Screenshots and tests use synthetic demo data only. See
[privacy](docs/PRIVACY.md).

**App lock.** Settings → Reading → App lock asks for a PIN or passcode before
the full app, the bar dropdown or the terminal client shows a chat, and keeps
popups to "New message" while locked. It is off until you turn it on. It
locks when the shell starts, after the idle time you choose or as soon as you
close it, and from **Lock now**. It is a privacy screen against someone at
your unlocked computer, not encryption: the helper command, the MCP server,
the agent skill and the local message mirror stay readable to anyone using
your session. [What it covers](docs/PRIVACY.md#app-lock).

**Ready for your agent.** An agent skill and an MCP server with 46 tools let
Claude Code and other agents read and act on WhatsApp for you. Tools that
change WhatsApp are marked so your agent host can ask you before they run.

### A closer look

| The full app | From the bar |
|---|---|
| ![Chat list and conversation](docs/screenshots/app.png) | ![Bar dropdown conversation](docs/screenshots/dropdown-chat.png) |

| Real group mentions | Native media viewer |
|---|---|
| ![Mention picker in a group](docs/screenshots/mentions-800x600.png) | ![Photo viewer](docs/screenshots/media-viewer-800x600.png) |

| One card per account | Down to 360 px |
|---|---|
| ![Settings, accounts](docs/screenshots/settings-accounts.png) | ![Single-pane mobile layout](docs/screenshots/mobile-360x640.png) |

Every screenshot is rendered from the repository's demo data. No real
conversation is included in this repository.

## Install

One install gives you both front ends.

```bash
omarchy pkg add gcc pkgconf ffmpeg
omarchy pkg aur add wacli-bin
omarchy plugin add https://github.com/MoizIbnYousaf/Omarchy-Whatsapp --enable
```

The native clipboard-safe editors and isolated media worker build locally against your installed Qt on first launch (and rebuild after a Qt update). No code is downloaded during that build. Media previews use bounded child processes; FFmpeg regenerates audio/video previews without original metadata. Oversized or unsupported previews show an error, and original attachments remain available to save. See [media limits](docs/MEDIA-SECURITY.md). If the compiler or matching Qt headers are unavailable, the app keeps its editors unloaded and reports the problem.

To link your phone, and for sending and other mutations, also install the
privacy-enabled wacli using the pinned-source build under
[Private command transport](#private-command-transport). `wacli-bin` alone can
read an existing store but cannot show the QR code.
The first time the app opens it walks you through the rest:

1. **Set it up on this computer.** One click adds, in your home folder only,
   the background sync (a sandboxed user service), the `omawhatsapp` command,
   an entry in Omarchy's Apps menu, and, only if you turn it on, the agent
   skill and the MCP server. No sudo or pkexec is required.
2. **Link your phone.** Show QR code opens the code in a terminal; scan it
   from WhatsApp → Linked devices on the phone.

**Requirements.** Omarchy 4 (Quattro) and
[wacli](https://github.com/openclaw/wacli) 0.17.1 or newer (tested with
0.17.1, 0.18.3 and 0.19.0). The AUR `wacli-bin` package installs the official
release used by the read-compatibility tests. Linking your phone, sending and
other mutations require the accompanying privacy-enabled 0.19.0 build; onboarding
says so before opening the QR code terminal. A wacli of your own at
`~/.local/bin/wacli` is used first. Choosing files to attach needs `zenity`,
which the app offers to install the first time it is missing. Everything else
comes with Omarchy.

**Open from the Apps menu.** Press `Super+Space` and search for **OmaWhatsApp**.
If you already set up the app, the entry is added automatically after updating
the plugin and restarting the shell. A launcher of the same name that you made
yourself is left as it is, and an Apps folder that cannot be written is skipped;
Settings → Sync says so, and nothing else is held up. Installs managed by an outside plugin manager do not get the entry.

**Add the shortcut.** Copy the `Super+Shift+W` line from
[`omarchy/bindings.lua.example`](omarchy/bindings.lua.example) into
`~/.config/hypr/bindings.lua`.

**Add the terminal client.** It needs Node.js 24 or newer
(`omarchy pkg add nodejs npm`). Once the app's setup has linked the
`omawhatsapp` command, prepare its locked dependencies once per update:
`omawhatsapp tui --setup`. See [Terminal client](#terminal-client).

**Coming from WhatsApp for Omarchy?** Add this app; its setup offers to turn
[WhatsApp for Omarchy](https://github.com/atoslins/Omarchy-WhatsApp-v2) off (it
is not deleted, and only one of the two can run) and keeps the same linked
device and history, so nothing is linked again.

## Terminal client

The terminal client follows the native app's anatomy and words: the chat list
with its views and account chips, the conversation with rounded bubbles,
reply cards, reaction capsules, polls, documents, voice notes and albums, the
details panel, and settings in the native order. Menus, sheets, toasts and the
find band are frosted Liquid Glass tinted by what lies under them; content
stays solid. It reads your Omarchy theme, or the terminal's own palette where
that differs, and every chat opens at its newest message with the composer
ready.

| Chats, conversation and details | Pictures drawn with Kitty graphics |
|---|---|
| ![Wide terminal layout: chat list, a group conversation with a poll and a voice note, and Group info beside it](docs/screenshots/tui-chats.png) | ![A group conversation opened at its newest message, with a photo album drawn in the terminal](docs/screenshots/tui-conversation.png) |

| Glass action sheet | Full-screen viewer |
|---|---|
| ![The message action sheet floating over a frosted veil](docs/screenshots/tui-glass-menu.png) | ![A photo in the terminal's full-screen viewer](docs/screenshots/tui-viewer.png) |

These screenshots use the built-in demo (`omawhatsapp tui --demo`) in
Ghostty; no real conversation appears in them.

### Install and launch

```bash
omawhatsapp tui --setup     # once per update: the locked npm dependencies
omawhatsapp tui --demo      # synthetic chats only; nothing reaches WhatsApp
omawhatsapp tui             # your chats
```

Setup runs `npm ci --ignore-scripts` against the committed
`tui/package-lock.json`, whose integrity hashes pin every package, into a
private cache (`~/.cache/omawhatsapp-terminal`), never inside the plugin. No
package lifecycle script runs, and an ordinary launch never installs anything.
`omawhatsapp tui --setup --native` optionally compiles a native binary on
your machine with scriptc; it is used only after it passes a synthetic
self-check of the exact messages it would send, and the client keeps running
on Node otherwise. Before the app's setup has linked `omawhatsapp`, run the
plugin's own copy:
`~/.config/omarchy/plugins/io.github.moizibnyousaf.omawhatsapp/bin/omawhatsapp tui --demo`.

### Every size

<table>
  <tr>
    <td width="34%"><img src="docs/screenshots/tui-phone.png" alt="The one-pane phone layout: a group conversation with photos and the composer"></td>
    <td><strong>Fits any size.</strong> From a phone-sized 40×12 to an
    ultrawide 240×70, the layout changes in tiers as the native app's does, and a
    terminal that is too small says how much larger it must be.</td>
  </tr>
</table>

| Columns | Layout |
|---|---|
| 40–79 | One pane: the list, or the chat with `‹` back |
| 80–111 | Chat list and conversation |
| 112–159 | Chat list and conversation; details as a side sheet |
| 160 and wider | Chat list, conversation and details side by side |

Below 40×12 it says how much larger the terminal must be. Menus open beside
the control that opened them on larger screens and as bottom sheets on a
small one. Every control is a finger-sized target for mouse and touch, and a
second tap that lands on a dialog the first one just opened is ignored.


### Keys

The terminal shares the desktop's 50 shortcut actions: F1 lists them and
changes a binding for both. A few to start with:

| Key | Action |
|---|---|
| Ctrl+K, or `/` in the chat list | Find a chat |
| Ctrl+P or `:` | Command palette: every command and feature |
| Enter in the composer, then Enter again | Review, then send |
| `r` `e` `+` `f` on a message | Reply, edit, react, forward |
| Ctrl+F / F3 | Find in this chat / search all chats |
| F6 | Chat and account actions |
| Ctrl+Q | Quit, asking first if drafts would be lost |

[Every key, touch target and slash command](docs/TERMINAL.md#keyboard-and-navigation).

### Pictures

Photos, albums, stickers and contact pictures draw as real pictures: Kitty graphics with Unicode placeholders on kitty, Ghostty and Rex, so
they scroll and clip like text; dithered half blocks on other true-colour
terminals; text cards elsewhere. Videos and GIFs show as a `▶` tile. A tap
on a picture, or `o` on its message, opens a full-screen viewer. Every picture is decoded by the app's isolated, bounded media worker
and kept in memory only, and a real chat's videos and GIFs never reach it.
Kitty pictures are deleted from the terminal when pictures are turned off,
before an account-link handoff, and however the client ends.
`omawhatsapp tui --graphics-check` shows what your terminal gets.

### App lock

With the app lock on, the terminal opens behind a glass lock sheet and reads
nothing (no chats, messages, settings or pictures) until the PIN is entered.
It locks again after the idle time you chose, from **Lock now** and within
five seconds of the shared lock engaging, and locking forgets everything it
had read. The PIN goes only to the helper, over stdin, which checks it with
the same throttle as the desktop and leaves the desktop locked. With the lock
off, nothing changes.

### Safety and privacy

Every write needs a review: a second, lone Enter, which a paste can never
supply. A failed or uncertain write is never retried; an uncertain one locks
that chat against further writes until you have checked it and confirmed
with `/reviewed`, and that lock survives a restart in an owner-only file.
Text from WhatsApp is stripped of control sequences and bidirectional
overrides before it is drawn. Clipboard and media programs run by absolute
path with a minimal environment, and the launcher runs only a `node` that no
other user can change. Drafts stay in memory. [The full model](docs/TERMINAL.md#failure-and-privacy-behaviour).

## Update and remove

**Update.** Settings → Updates checks the repository and runs
`omarchy plugin update` in a terminal, which shows the changes and asks
first; the shell then restarts to load them. From a terminal:

```bash
omarchy plugin update io.github.moizibnyousaf.omawhatsapp && omarchy restart shell
```

**Remove.** Settings → Sync & storage → **Remove from this computer** stops
background sync and removes what the setup added; then **Remove the app too**
runs `omarchy plugin remove io.github.moizibnyousaf.omawhatsapp`. Your linked device
and wacli's message store stay, so adding the app again picks up where you
left off. The app only ever replaces or removes files exactly as it wrote
them: anything you edited stays, and the app tells you which.

## wacli: official and richer builds

Local reading works with the supported official wacli releases. Sending and
other mutations require the privacy input extension described below. A few
optional extras need additional wacli features; the app detects those separately:

| Feature | Official wacli | With the additions |
|---|---|---|
| Local chats, cached media, notifications, several accounts | ✓ | ✓ |
| Sending, edits and other mutations | Privacy extension required | Privacy extension required |
| Showing the contact that you are typing | ✓ | ✓ |
| Ticks for sent, delivered and read | no tick shown | ✓ |
| A contact's online, last seen and typing | not shown | ✓ |
| Starring messages | hidden | ✓ |
| `@` on chats whose unread messages mention you | not shown | ✓ |
| Forwarding and deleting without pausing sync | pauses sync for a few seconds | ✓ |

## Let your agent use WhatsApp

When you allow it during the setup (or later in Settings), the app links an
agent skill at `~/.agents/skills/omawhatsapp`, so compatible agents can use
`$omawhatsapp` to search, summarize and, when you ask, act on your chats. For
Claude Code and other MCP clients, register the server once:

```bash
claude mcp add --scope user whatsapp -- ~/.local/bin/omawhatsapp-mcp
```

Then ask in plain words: "who wrote to me that I have not read yet, and about
what", "what attachments did Bruno send this month", "reply to Carlos that I
am on my way", "tag these five as suppliers and tell each of them we are
closed tomorrow".

Both are fail-closed. Each of wacli's 104 operations is classified as a local
read, remote read, local write, sync, WhatsApp write, destructive or
interactive action; local reads run read-only, and everything else needs your
request. Tools that change WhatsApp are marked as writes in their MCP
annotations, and a host that honors them asks you first and shows the
recipient and the text. OmaWhatsApp adds no prompt of its own: whether you are
asked is the host's permission setting, so a host set to allow writes without
asking can change WhatsApp without asking. Neither ever writes to WhatsApp's
database directly, invents a recipient or retries a send that may have gone
through. Details in the
[agent gateway reference](skills/omawhatsapp/references/wacli-parity.md).

## Documentation

| Page | For |
|---|---|
| [Using the app](docs/USAGE.md) | Every feature, the settings and all keyboard shortcuts |
| [Terminal client](docs/TERMINAL.md) | The terminal client: install, layout, pictures, keys and its security |
| [Privacy](docs/PRIVACY.md) | What is stored, where, and what never leaves your machine |
| [Architecture](docs/ARCHITECTURE.md) | How the service, the window, the helper and wacli fit together |
| [Technical notes](docs/TECHNICAL.md) | Performance budgets, refresh and sync details |
| [WhatsApp parity](docs/PARITY.md) | Which WhatsApp features exist and how each one was verified |
| [Agent gateway](skills/omawhatsapp/references/wacli-parity.md) | How each of wacli's operations is classified and guarded |
| [Testing](docs/TESTING.md) | The release gate and the screenshot rules |
| [Changelog](CHANGELOG.md) | What changed in each release |

## Quality

```bash
./scripts/test
```

The release gate runs helper, setup, agent and offscreen QML tests, a simulated `omarchy plugin add` into an empty home,
manifest validation, QML lint and shell checks, and the terminal client's
suite wherever Node.js 24 is installed. CI runs it against wacli 0.17.1,
0.18.3 and 0.19.0, and runs the terminal client's type checks and synthetic
tests, with hostile files through the real media worker, on Node.js 24.

OmaWhatsApp is independent and not affiliated with WhatsApp or Meta.

## Credits

OmaWhatsApp shares its history with
[WhatsApp for Omarchy](https://github.com/atoslins/Omarchy-WhatsApp-v2) by Atos
Lins; both are credited in the [license](LICENSE). The app lock began as #35 by
[@sohumvenkatadri7](https://github.com/sohumvenkatadri7).
The terminal client is built on [vercel-labs/tui](https://github.com/vercel-labs/tui)
(Apache-2.0); see [third-party notices](THIRD_PARTY_NOTICES.md). Chats come
from [wacli](https://github.com/openclaw/wacli).

## License

[MIT](LICENSE).

### Private command transport

From 0.18.1, sending, editing, captions and other mutation commands require the
OmaWhatsApp privacy-enabled **wacli 0.19.0** build. It keeps private command
arguments in a bounded stdin pipe instead of the Unix process command line.
This includes sensitive read-only searches, profile/media lookups,
presence and terminal authentication, not only writes.
This is a small maintained extension of upstream wacli, not an upstream release.
An ordinary older binary still supports direct local SQLite reads; the app refuses affected
operations with an upgrade message and never falls back to exposed arguments.

Build and install from the [pinned source and bundled patches](dependencies/README.md#build-and-install):
the private input patch, an exact backport of upstream wacli's send-queue
deadline fix, and a small OmaWhatsApp outcomes patch (extension `omawhatsapp.3`).
Prebuilt downloads from earlier releases are not offered for installation: their
published hashes establish byte integrity but do not independently establish
that those bytes were built from the reviewed source. The source builder and CI
record input and output digests for audit; the supported installation route
builds the executable locally.

Restart the app after upgrading. When you rebuild wacli for OmaWhatsApp 0.19.0,
also restart background sync, because a running sync keeps the old binary's send
queue: `systemctl --user restart wacli-sync.service`, plus each running
`wacli-sync@<account>.service` for named accounts. Settings → About then shows
`omawhatsapp.3` next to the wacli version. A send that WhatsApp did not confirm
in time is marked as possibly sent, never retried automatically. No relinking,
account migration or chat-store change is required. Package-manager upgrades replacing wacli with an ordinary
upstream build will safely disable these operations until the private build is
restored. No binary is downloaded or installed automatically by the app.

Animated GIF/WebP surfaces now use a frame reader instead of Qt's recursive
movie restart path. Frames are limited to 2048 pixels on their longest edge;
source files over 64 MiB or images over 64 megapixels fail safely. The original
file is not modified. Malformed images display the existing unavailable state.

### Local output and process boundaries

Attachment saves and chat exports create private (0600) files. Without explicit
replacement permission, a concurrently created destination is preserved. Save
pickers use generic suggestions; choose the filename you want in the dialog.
Notification-click and GUI account-link targets cross process boundaries as
short-lived one-use random handles, not chat IDs or account labels.

This protects the app's automatic child-command payloads; it does not hide
existing filesystem paths, systemd unit identities, or commands explicitly
entered into a user's shell. The selected external file viewer necessarily
receives the path of the file the user asked it to open. Avoid placing private
values in manually entered process arguments or exported environment variables.

Attachment **Save as…** works in the full app and bar dropdown. Its native GTK 4
picker (the runtime installed with zenity) receives the suggested filename via
stdin. A separate confirmation names the exact destination before replacement;
canceling never exports a file. Long Unicode filenames retain their extension.
