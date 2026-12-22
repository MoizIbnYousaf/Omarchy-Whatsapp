# OmaWhatsApp in the terminal

This optional terminal client is built on [vercel-labs/tui](https://github.com/vercel-labs/tui)
and runs on Node.js 24. It uses the same installed helper, linked accounts,
private local history and guarded transport as the desktop app. It creates no
second WhatsApp session and needs neither Sixel nor a browser. Pictures draw
with Kitty graphics where the terminal has them and in half blocks elsewhere
(see [Images](#images)).

The launcher stages the desktop's AccountModel, ComposerModel, FormatModel,
ShortcutModel, ShortcutCatalog, VoiceRecorderModel, TimeFormat, LinkModel,
EmojiModel, MediaModel and PresenceModel JS modules as ES modules
(`tui/scripts/gen-shared.mjs`). Their function bodies stay byte-for-byte
unchanged, so account views, signatures, formatting rules, timestamps,
shortcut defaults and conflict checks have one shared implementation. Changing
those models invalidates the terminal cache automatically.

Install Node.js 24 or newer, then explicitly prepare the locked dependencies:

```sh
omawhatsapp tui --setup             # npm ci --omit=dev from tui/package-lock.json, once per update
omawhatsapp tui                     # your accounts and local history
omawhatsapp tui --demo              # synthetic chats only; nothing reaches WhatsApp
omawhatsapp tui --setup --dev       # also the type checker and compiler, for --test
omawhatsapp tui --test              # type checks and synthetic terminal tests
omawhatsapp tui --setup --native    # optional: also compile a native binary with scriptc (implies --dev)
```

`omawhatsapp` is the command the app's one-click setup links into
`~/.local/bin`. Before that setup, run the plugin's own copy:
`~/.config/omarchy/plugins/io.github.moizibnyousaf.omawhatsapp/bin/omawhatsapp tui --demo`.
A package installed by an outside plugin manager may also provide the
`whatsapp-tui` alias (`managed/whatsapp-tui`), which runs the same command.
Ordinary launch never installs dependencies or
runs package lifecycle scripts. Setup runs `npm ci --ignore-scripts --omit=dev --omit=optional --omit=peer`
against the committed lockfile: running needs only `tui` 0.5.0. `--dev` adds the
exact development tools (`scriptc`, `@scriptc/types` 0.5.2, TypeScript 5.9.3).
Dependencies stay in a private cache (`$XDG_CACHE_HOME/omawhatsapp-terminal`)
outside the package. A launch with no source change reuses a stamped digest
instead of re-reading every file; cache folders unused for two weeks are removed.

### Native build (optional)

`--setup --native` compiles the same TypeScript to a native executable with
[scriptc](https://scriptc.dev) 0.5.2 (about 8 MB, starts in a few
milliseconds instead of ~100 ms on Node). Before the launcher trusts it, the
binary must pass `--self-check`: it drives the synthetic demo headlessly
through review-and-send, a reply and a reaction, and compares the exact helper
payloads with the expected ones. If scriptc is unavailable, the build fails or
the check differs, setup says so and the client keeps running on Node. Any
source change starts a fresh cache entry, so a stale binary is never used.
`omawhatsapp tui --node` runs on Node even when a native build is ready.

Provenance: the native binary is built on your machine, by the `scriptc` 0.5.2
that `npm ci` installs from the committed `tui/package-lock.json` (its
integrity hashes pin every package), from the source the launcher just
hashed. No prebuilt OmaWhatsApp binary is downloaded or shipped. What scriptc
itself fetches or bundles is scriptc's own; its licence and notices are in
[tui/THIRD-PARTY-NOTICES.txt](../tui/THIRD-PARTY-NOTICES.txt). The binary
lives in the private cache beside its source digest and is run only after the
self-check above.

## Layout

The home screen shows shortcuts beside actions when they fit. In the chat
list, a **+N** opens the accounts menu when N accounts are hidden. The active
account stays visible. Clearing a search keeps the account and chat view.
A poll result is a thin bar, a heavy line over a light one (`#` over `.` in
ASCII), so filled and empty stay apart even in monochrome. Where pictures are
[Kitty graphics](#images) it is a smooth bar with round ends.

- **Chat list (rail)**: `Chats` with the new chat `✎`, settings `⛭` and hide
  `«` buttons, a `DEMO` capsule on synthetic data and a dot for the link
  state; a `Search chats` field; segmented views (All, Unread, To reply,
  Groups, and Archived when it has chats; Pinned and Muted from the palette
  and `{` `}`); account chips when there are several accounts; `PINNED` and
  `RECENT` sections; and two-row entries with an avatar tile, the name (bold
  only when unread), the time, a preview with `work · `, `You · `, `Draft:`
  or `typing…`, and badge capsules. The selection is a capsule that glides
  between entries. The wheel scrolls the list without moving its cursor.
- **Header**: a glass band with `‹` back on one pane, the chat's avatar, its
  name in bold and, under it, who is typing or the account it belongs to;
  then `Search messages`, media `▤` and the chat menu `⋮`. The title opens
  the details.
- **Timeline**: bubbles with rounded corners (smooth curves where pictures
  are [Kitty graphics](#images)), square on the sender's side at the end of a
  run; the sender's name inside group bubbles and their avatar beside them
  from 80 columns; replies as a two-row inset; reactions as capsules under the
  bubble; day capsules, a day that floats over the top
  while scrolled, and the unread divider (`N unread messages`). Cards for
  polls (meters and `Vote`), documents (`Open`), locations, contacts,
  buttons (`Choose`), links, voice notes and albums; a failed send shows
  `Not sent` and `Retry`, which puts the words back in the composer for
  review: nothing is ever retried by itself. Where the history starts it
  says `Local history · nothing here sends a read receipt`.
- **Composer**: a glass band with attach `+`, emoji `☻`, the `Message <chat>`
  field and the microphone, which becomes send `➤` once there is something
  to send. A reply or edit shows a strip above it (`Replying to Sam`,
  `Editing message`) with `×`. On screens 32 rows or taller, while the field
  has focus, a hint follows your shortcuts as you type. By default it says
  `Enter to review · Shift+Enter
  adds a line · Esc goes back`; on shorter screens that row is the
  conversation's, and it appears only to count a long draft (from 3,496
  characters of the 4,096) or to warn about a send whose outcome is unknown.
- **Details**: as the native panel: a title bar (`Group info` or
  `Contact info`, with `×`, and `‹` on one pane); the avatar large on a tall
  screen (12×5, a picture where kitty draws or the tile is at least 8×4,
  else the initials); the name, what the chat is and its account; action
  tiles `Mute`, `Pin`, `Unread`, `Search` and `Export` (each names what it
  will do: `Unmute`, `Unpin`, `Read`); a hairline; `Media, links and docs`
  as three count tiles over the loaded history (Media opens the newest
  picture, Links searches for `http`, Docs opens the newest document);
  starred messages, members and `Show identity`. The chat actions open the
  same confirming dialog as the palette: nothing runs from a single tap. The
  content scrolls with the arrows, page keys, Home and End; over the chat on
  one pane or as a side sheet it takes every key but Tab and the app's
  chords, so typing never reaches the hidden composer, and Esc or `g i`
  closes it.
- **Toasts**: what just happened floats as a glass capsule over the
  composer band's soft edge (or at the foot of the list), its tone's glyph
  first (`●` news, `▲` caution, `✕` error), in at most two lines. It rises on
  a spring and goes after four seconds; an error, or a write whose outcome is
  uncertain, stays until it is read. A tap opens the whole notice in a sheet
  and its `×` dismisses it. A key sequence waiting for its next key (`g…`,
  `]…`) shows the same way. There is no status line.
- **Commands**: `≡` in the list's title row (and `All commands…` in the chat
  menu `⋮`) opens the command palette; holding it opens the keys.

Opening a chat, by any key, tap or agent action, lands on its newest message
with the cursor on it, even when its history arrives later. Older history
loads above a followed view without moving it. While scrolled away,
`Jump to latest` (with `· N new` when messages arrived) waits over the
composer's edge, and `↑ N unread` under the header while the unread divider
is above the view; `u` jumps there.

### Sizes, layouts and touch

| Columns | Tier | Layout |
|---|---|---|
| 40–49 | tiny | One pane: the list, or the chat with `‹` back |
| 50–59 | mobile | One pane, wider bubbles |
| 60–79 | narrow | One pane; `⌕` alone in the header |
| 80–111 | compact | Rail (30% of the width, 30–42 columns) and chat; sender avatars |
| 112–159 | desktop | Rail and chat; details as a side sheet over a veil (F4) |
| 160+ | wide | Rail, chat and details beside it, open by themselves until closed |

From 32 rows, the shortcut row follows focus. While browsing messages it offers
Reply, Actions, Write and Find as space allows. Tap a label or press its key.
The composer shows review and line-break shortcuts in the same space.
Under 24 rows the header is one row, the strip one row and the hint never
shows; under 16 the composer holds two lines and avatars become
one-row chips. The timeline and composer read in a column at most 120 wide,
centred; the header spans the conversation. One pane starts on the chat list;
Enter, Tab or a tap opens the chat, and Esc or `‹` goes back. Below 80
columns nothing names an F-key or a Ctrl chord. Below 40×12 the client says
`Make the terminal larger`, with its size, what it needs and a meter for
each side. Every line fits its cells, including emoji, ZWJ sequences and CJK.
It adapts to truecolor, 256-colour, 16-colour and `NO_COLOR` terminals; when
there is no colour, selection is shown in reverse video.

Environment preferences: `OMAWHATSAPP_ASCII=1` (ASCII glyphs and boxes),
`OMAWHATSAPP_GLYPHS=nerd`, `OMAWHATSAPP_HIGH_CONTRAST=1`,
`OMAWHATSAPP_REDUCE_MOTION=1`, `OMAWHATSAPP_IMAGES=auto|kitty|blocks|off`
(`OMAWHATSAPP_PREVIEWS=0` is `off`), `OMAWHATSAPP_AVATARS=0`,
`OMAWHATSAPP_CELL=WxH`, `OMAWHATSAPP_THEME=auto|omarchy|terminal`,
`OMAWHATSAPP_GLASS=0` (solid sheets), `OMAWHATSAPP_DENSITY=compact`,
`OMAWHATSAPP_EMOJI=split|joined`. Alacritty draws emoji ZWJ sequences as
their parts, so the client detects it and shows only a sequence's first emoji
there (`split`); other terminals keep the joined form.

## Themes, glass and motion

**Colours** come from the native app's formulas, applied to the Omarchy
palette: surfaces are the text colour mixed a few hundredths into the
background (3, 6, 10 and 18 percent for the rail, raised rows, sheets and the
selection), the secondary tone is the text three tenths of the way to the
background, and sender names use the native app's hash on eight hues around
the accent. Text keeps contrast floors on every surface it is drawn on:
secondary text, small labels and draft indicators 4.5:1, sender names 3:1. Bubbles
stand off the background (1.35:1), and your own is told apart from theirs.

**The terminal's own palette.** At start, on a resize and when the terminal
gets the focus back, the client asks the terminal for its colours (OSC 10, 11
and 4). `OMAWHATSAPP_THEME=auto` (the default) uses the terminal's colours
when there is no Omarchy theme or when the terminal's background is visibly
not the theme's (its lightness differs by more than 0.06: a light terminal, a
remote host with its own theme); it keeps Omarchy's accent where it reads at
3:1 there, and the terminal's blue otherwise. `omarchy` never asks;
`terminal` always uses the answer. The first frame is always Omarchy's, a
reply counts only within half a second of the question, and no reply keeps
Omarchy's palette. Replies are parsed strictly (`rgb:r/g/b` with one to four
hex digits a channel, or `#rrggbb`, length-capped) and never reach a key
binding. The client still reloads the Omarchy theme on SIGUSR1 and checks it
every two seconds.

**Glass.** Only chrome that floats is glass: sheets, popovers, the find bar
and toasts. Content (bubbles, lists, cards) stays solid. Every dialog is a
sheet sized to what it shows:

| Screen | Sheet |
|---|---|
| 80 columns or more, 20 rows or more | A card a third of the way down: rounded corners `╭╮╰╯`, a luminous top edge, a one-cell shadow, a title and a `×` |
| One pane (under 80 columns) or under 20 rows | A bottom sheet across the width, with a grabber `──` on its top edge; a drag down it closes the sheet |
| Mentions | A popover anchored to the composer |

Behind a sheet the screen is veiled: its background toward black and its
text halfway into that. In true colour a card is frosted: a little of what is
under it shows through. In 256 colours sheets are solid; in 16 colours and
without colour the veil is SGR dim and the primary button is reverse video.
`OMAWHATSAPP_GLASS=0` turns frost off.

Buttons say what they do in words (`Edit`, `Send`, `Run once`, `Close`); the
primary one is an accent capsule on the right, at least two cells from the
others, and key names follow in the quietest tone only on screens 80 columns
or wider. Each button's tap target is at least three cells wide and as tall
as a finger where there is room. In ASCII a capsule is `[label]`.

The review (Enter in the composer) shows who gets the message by name and
account, never the chat's identity, what goes with it, and the whole message
where it fits (a line says how much more there is where it doesn't).

The command palette fits its results and scopes them: `All`, `Chat`,
`Message`, `Keys` (Tab steps through them, a tap picks one). F1 opens it on
`Keys`. Its counter counts only rows you can choose; headers are skipped by
the arrows. Key names show beside commands at 80 columns or more. On a phone
with room, list rows are two rows tall. Actions that only read local history
run at once, with no review; everything that writes is reviewed first.

Find (Ctrl+F) is a glass band over the timeline: a field, the count `n/N` (1
is the newest hit), capsules `‹` (older), `›` (newer) and `×`, and "no match"
in the danger colour. It matches the loaded messages newest first, 2.5
milliseconds a frame, with accents and compatibility forms folded; a query
without capitals ignores case.

**Motion.** Sheets rise on a spring as their veil fades in (180 ms); cards
grow from seven tenths of their height. Toasts rise from below the screen's
edge. A pressed control's tint fades over 150 ms after the finger lifts.
Spinners and blinking dots step at their own pace with one redraw a step,
never a frame each. On Rex's one-pane tiers (a phone) transitions are capped
at 120 ms. `OMAWHATSAPP_REDUCE_MOTION=1` makes everything instant;
`NO_COLOR` takes the colour away but not the motion.

## Images

Photos, album tiles, stickers and contact pictures draw as real pictures. A
real chat's videos and GIFs never reach the image worker and show as a `▶`
tile; only the demo draws a synthetic video poster. How pictures draw depends
on the terminal, unless `OMAWHATSAPP_IMAGES` names a mode:

- **kitty**: Kitty graphics with Unicode placeholders, on kitty, Ghostty and
  Rex (`TERM=xterm-kitty`, `xterm-ghostty` or `xterm-rex`) with true colour
  and outside tmux or screen. Each picture is sent to the terminal once and
  then placed by ordinary cells, so it scrolls, clips and redraws like text.
  Round corners are small pictures too, as below.
- **blocks**: half-block cells, two dithered pixels to a cell, on every other
  true-colour terminal, such as Alacritty. Where a terminal gets **kitty** and
  its pictures don't show, set `OMAWHATSAPP_IMAGES=blocks`.
- **off**: the text cards, as before. Used for 256 and 16 colours, `NO_COLOR`,
  ASCII mode, and `OMAWHATSAPP_IMAGES=off` or `OMAWHATSAPP_PREVIEWS=0`.

`omawhatsapp tui --graphics-check` prints the mode this terminal gets, says
why, and draws a synthetic picture that way, so you can see whether it works.
`OMAWHATSAPP_CELL=WxH` gives the cell's size in pixels (8x16 by default), which
keeps pictures in shape; round corners take the size the terminal reports, and
this one where it reports none. `OMAWHATSAPP_AVATARS=0`, or turning off avatars
in the shared settings, keeps initials in the rail and header.

In a bubble a picture is 12 to 36 columns wide and up to 14 rows tall, and it
never takes more than six tenths of the timeline. A sticker is 16 by 8. An
album shows two pictures side by side, three as one large and two stacked,
or four in a grid whose last tile says `+N` for the rest. While a picture
decodes, its tile shimmers with its kind and size. A picture that isn't on
this computer yet is a short recessed tile (at most five rows) with
**↓ Download · size**, which opens the download's review. One that can't be
read says *Preview unavailable*. A video or GIF is not decoded here: it is a
dark tile with ▶ and its length (or `GIF`) in a corner. The layout never
moves when a picture arrives. Under a dialog, pictures show as a dark blur,
never as Kitty placements under the sheet. The cursor never recolours a
picture.

In kitty mode the corners of bubbles, the ends of capsules, buttons and
fields and the selected chat's row are true curves instead of block
characters. Initials are a capsule one row tall, for a person and a group
alike: beside a message, and in the chat list and the header on the row of the
chat's name. A poll's bars are thin, with round ends over a quiet track, and
filled to the nearest eighth of a cell. Each is made of pictures one or two
cells wide, drawn by code in the shape's own colours, sent once for each shape
and pair of colours and shared by every place that uses it. There are at most
320 of them, in about 8 MiB; past that, a new one draws as its block character
until older ones make room. A hover or a dialog's veil gets pictures for its
final colours only: while it fades, a corner keeps the nearer end. Text,
layout and taps are the same in every mode.

A tap on a picture or `o` on its message opens the **media viewer**: the picture as
large as the screen allows, on a dark backdrop made from its own colours. The
top bar shows who sent it, when, and `n / N`. The bottom bar holds the
caption and Prev, Next, Details, Save… and Open in OmaWhatsApp. ← → or Space
step through every picture of the chat that is on this computer, round the
ends; Home and End jump to the first and last. `i` shows details, Enter hides
the bars, and Esc, `q` or Backspace close it. With touch, a tap on either
third steps, a tap in the middle hides the bars, a swipe across steps and a
swipe down closes. A video shows its poster with ▶ and plays in OmaWhatsApp.
Zoom stays in OmaWhatsApp too; the zoom keys say so. Holding a picture opens
what can be done with its message.

Pixels come from the desktop's hardened media worker. The terminal asks the
helper to build it (`prepare-inputs`, once, in the background), and pictures
stay text cards until it is ready. Decoded pixels live in memory only, at most
32 MiB for bubbles and avatars and 8 MiB more for the viewer, least recently
drawn first out (and 8 MiB of decoded originals behind the viewer's, 16 MiB for
the viewer in all). In kitty mode every picture sent, corners included, is
deleted from the terminal when pictures are turned off, when the app locks,
before an account-link handoff and on quit. Settings → Media → Image previews
turns pictures on and off for the run; where the terminal can't show them (no
true colour, ASCII, `NO_COLOR`) the row says so instead. Contact pictures draw
only where they read: in kitty mode, or a tile of at least 8×4 cells; smaller
tiles keep the initials. The demo's pictures are made by code; it reads no
files. See [media security](MEDIA-SECURITY.md#the-terminal-client) for the
limits.

## Keyboard and navigation

F1 opens the searchable list of **all 50 shared shortcut actions**, the
vim-style keys and the terminal keys. Select an action to change its binding;
the change is shared with the desktop app and checked against its conflict
rules. Tab, Shift+Tab, Ctrl+C, Ctrl+J, `:` and Escape are reserved. Super and
Meta bindings remain desktop-only.

| Control | Action |
|---|---|
| Tab / Shift+Tab | Next / previous pane |
| Typing a letter in the chat list | Search chats (only `j` `k` `g` `G` move there) |
| Ctrl+K, `/` in the chat list | Find a chat (fuzzy; `@account`, `#view`, `'exact`) |
| Ctrl+N | Start a chat with a known contact |
| Ctrl+F, then Enter / `n` / `N` | Find in this conversation; hits stay for `n`/`N` after Esc closes the bar, Esc again clears them |
| F3 or Ctrl+Shift+F | Search all chats, as you type |
| Ctrl+P or `:` | Command palette: every command and feature action |
| Alt+1…9 | Open the chat at that position |
| Ctrl+G | Cycle accounts |
| Ctrl+U (outside the composer) | Unread chats only; again to go back |
| `{` `}` or Shift+←→ | Chat views (they stop at the ends) |
| J/K or arrows, `g g` / `G`, PageUp/PageDown | Move; Home loads older local messages |
| Enter or F2 on a message | Message actions |
| `i`, `a` or `c` in the conversation | Write |
| `r` `e` `+` `f` `y` `s` `d d` `o` | Reply, edit, react, forward, copy, star, delete for me, attachment details |
| `v` or `x` | Select messages, up to 50 |
| Ctrl+A / Ctrl+E, Ctrl+U / Ctrl+K / Ctrl+W | Composer: line start / end; delete to line start / end / a word (Ctrl+K with an empty draft finds a chat) |
| Ctrl+Shift+A | Select all text in the composer |
| `] u` / `[ u` / `] m`, `g q`, `g i` | Next or previous unread chat, next mention, quoted message, drawer |
| Enter in the composer | Review before sending, unless rebound or Enter-sends is off |
| Shift+Enter, Ctrl+J | Newline |
| F5 in the composer, `@` in groups | Pick a mention |
| Ctrl+O / Ctrl+Shift+O | Attach documents / photos and videos by path |
| Ctrl+Shift+V | Voice recorder; the same key or Enter stops, Esc asks before discarding |
| F6 | Chat and account actions |
| F5 or Ctrl+R | Refresh local history and shared keyboard settings |
| Ctrl+Q | Quit, asking first if drafts would be lost |

Vim-style keys apply only outside text fields. Any of them that collides with
a shared binding in its context is switched off, and F1 says which binding
took it. Bracketed paste is always text: a pasted newline never sends. Text
typed fast with Enter at its end (one terminal read, such as `hi⏎`) still
opens the review; an Enter followed by more text in the same read is a newline.
Mouse and touch: see [Touch and mouse](#touch-and-mouse).

Slash commands in the composer: `/features`, `/help`, `/refresh`, `/unread`,
`/account name`, `/search words`, `/view all|archived|groups|reply|pinned|muted`,
`/media media|docs|links`, `/attach /absolute/path`, `/detach number`,
`/cancel`, `/reviewed`, `/quit`. Use `//text` for a message beginning with `/`.
Commands are parsed as data and never run a shell.

## Touch and mouse

Everything the keyboard reaches is also a tap away, with a finger on a phone
terminal (Rex on iPhone or iPad) or with the mouse. Each frame registers the
exact rectangle of every control it draws, so a tap lands on what is on
screen at any size, from 50x30 on a phone to a wide desktop; an open dialog's
controls sit above everything behind its scrim.

| Control | Tap | Long press (or right click) | Drag |
|---|---|---|---|
| Rail: `✎`, `⛭`, `«`, link dot, account chips | New chat, settings, hide the list, accounts, show one account | | |
| Rail: `Search chats` field, `×` clear, view segments | Focus search, clear it, change view | | |
| Rail chat entry (whole entry) | Open the chat | Open it with chat actions (F6) | Scroll the list by whole entries |
| Header `‹` (narrow) | Back to the chat list | | |
| Header title | Details (beside, a side sheet, or the whole screen on one pane) | | |
| Header `Search messages` / `▤` / `⋮` | Find in the chat / the newest attachment / the chat menu | | |
| Message bubble | First tap selects, even the newest; a second opens its menu | Message menu | Scroll the timeline with the finger |
| Quoted reply in a bubble | Jump to the quoted message | | |
| Poll option, `votes` line | Vote flow with that option filled in, to review | | |
| Buttons and lists in a bubble | Choose flow with that row filled in, to review | | |
| Voice note `▶` / `■` | Play / stop (the demo plays silently) | | |
| Photo, video, document card | Attachment details | | |
| Reaction chips | React picker | | |
| `↑ Older messages` row | Load older local messages | | |
| `Jump to latest` / `↑ N unread` | Jump to the newest message or the unread divider | | |
| `Not sent` `Retry` | The words back in the composer, for review | | |
| Composer | Focus, cursor on the tapped character | | |
| `+` / `☻` / microphone | Attach / emoji / record a voice note | | |
| Send button `➤`, hint `Enter to review` | The send review, exactly as Enter (or completes a `/` command) | | |
| Reply/edit/attachment strip `× cancel` | Cancel it | | |
| Hint parts, and `⏎ newline` `/` `@` on short screens | What their key does | | |
| List title `≡` | Command palette | Keyboard help | |
| Toast / its `×` | The whole notice in a sheet / dismiss it | | |
| Details `‹`/`×`, the veil beside a side sheet | Close the details | | Swipe right on one pane closes them |
| Details `Message` `Mark unread` `Search` `Media`, sections | What they say | | Scroll the details |
| Settings sections, switches, choices | Open the section, switch, choose, for this session | | |
| Dialog rows | Choose the row and run it, as Enter | | Scroll the list; the highlight stays on its item |
| Dialog footer buttons (`Send`, `Edit`, `Run once`, …) | Exactly their key | | |
| Palette scopes (`All`, `Chat`, `Message`, `Keys`), finder `Chats` / `People` | Show that scope | | |
| Dialog `×` in the title row | Close, as Esc | | |
| Bottom sheet grabber `──` | | | Down three rows: close, as Esc |
| Scrim around a dialog | Close lists and finished results, as Esc | | |
| Fields, choice and yes/no chips | Cursor in the field; pick the choice | | |
| React emoji grid | First tap chooses, second reacts | | |

A tap acts on release and only when the finger lifts on the control it went
down on; moving more than two columns or one row first makes it a drag, which
scrolls and taps nothing. The pressed control is tinted while the finger is
down and fades after it lifts, and the mouse pointer's hover is tinted without redrawing on every
movement. A long press fires after 450 ms; a right click is a long press at
once. Every long press also has a tap path, because Rex on iPhone uses touch
and hold for its own word selection. A quick flick coasts on for a moment
(not with `REDUCE_MOTION`) and stops when another chat opens. The wheel keeps its steps: three rows in the
timeline and one entry in the chat list; in a dialog's list it turns two rows
without moving the highlight, which an arrow key brings back into view. Drags, wheel bursts
and hover redraw at most once a frame (16 ms).

Taps never skip the review: the send button and `Enter send` open the same
review Enter opens, and only a tap on the review's `Send` button sends,
exactly as Enter does there. The scrim does not close a forward in progress,
a review that is sending, the voice recorder, a feature form in progress or
the shortcut editor. Agent mode (`--agent`) is unchanged: it never writes.

How Rex delivers touches. Rex turns each touch and wheel event into one
standard SGR mouse report, with no scaling or accumulation, once the program
turns mouse tracking on (`?1003h` and `?1006h`; this client does). A tap is a
left press then a release at the same cell (`ESC[<0;10;5M`, `ESC[<0;10;5m`);
a finger drag is a press, motion reports with code 32 (repeats are not
deduplicated) and a release; hover from a pointer is code 35. Swipes in a
program that handles scrolling itself arrive as wheel steps (64 up, 65 down;
66/67 sideways), one report per step whatever the pixel or line delta. Ctrl
and Alt add 16 and 8; right click is 2. Shift+click is Rex's own. Touch and
hold selects a word in Rex on iPhone, so long presses there may not reach the
app; their actions are reachable by taps.

## Feature coverage

| Desktop capability | Terminal flow |
|---|---|
| Multiple accounts, local history, offline reading | Shared accounts; Ctrl+G; local pagination, chat, conversation and all-chat search; views |
| New chat and onboarding | Ctrl+N known contacts; F6 number check and first message; F6 Link account yields the terminal to the existing linking helper |
| Reply, edit, react, remove a reaction | `r`, `e`, `+` (the picker is the review) or the message actions |
| Selection, delete, star | `v` selects; destructive changes require review |
| Forward several messages to several recipients with a note | `f`, up to 10 same-account recipients, optional note, exact-target review |
| Formatting and mentions | Shared writing shortcuts through FormatModel; mention picker |
| Signatures | Shared per-account signature, shown in the send review |
| Clipboard, documents, photos, video, audio and albums | Bracketed paste; Ctrl+V through the bounded helper; path-based attachments and captions |
| Stickers, polls, voice notes | F6 actions; explicit microphone start, at most five minutes, reviewed before sending |
| Chat flags, contacts, groups, status, media, export, settings, unlink | F6 typed forms with review for every write |
| Shortcut editing | F1 shared catalog with capture and conflict validation |
| Photos, albums, stickers, avatars, media viewer | Kitty graphics or half blocks; text cards where neither draws |
| Image zoom, video playback | An explicit native-app handoff from the viewer |

This is a terminal interpretation of the app, not pixel-for-pixel parity.
Transport gaps listed in [PARITY.md](PARITY.md) remain gaps. The terminal does
not mark chats read or broadcast typing or presence because you open or type
in one. It does show who is typing: it reads the store's `presence.json`, the
same snapshot the desktop reads, and an indicator ends after 25 seconds
without an update, as on the phone. Desktop notifications remain owned by the resident app.

## Failure and privacy behaviour

Drafts are in memory for the session and are kept per **account + chat**. A
send captures its exact target and draft; a later chat switch cannot redirect
it or erase newly typed text. New messages, receipts and edits show within
about half a second: four times a second the terminal looks at each account
store's `wacli.db` and `wacli.db-wal` by size and modification time only (it
reads nothing from them), and refreshes when either changed, as the desktop's
store watch does. A five-second poll stays as the backstop. Both pause during
writes, recording, linking, open dialogs and the app lock. Reads are scheduled
two at a time with the open chat first.

Every write requires an explicit review: a second, lone Enter. A failed or
uncertain write is never retried automatically. An uncertain write of any kind
(a send, attachment, voice note, sticker, poll, vote, reaction, edit, delete
or other chat action) locks that chat against every further write until you
check the conversation and use `/reviewed`; the lock survives a restart
(`$XDG_STATE_HOME/omawhatsapp/terminal-uncertain.json`, mode `0600` in a
`0700` folder, written atomically and never through a link). Quitting while a
write is in progress warns first and records it as uncertain. Multi-recipient
forwarding stops at its first failure and reports the confirmed count.

A write waits as long as the helper's own limits allow: up to ten 120-second
uploads plus a minute for an album, three minutes for a voice note or sticker
and 130 seconds for anything else. Past that the helper gets `SIGTERM` and ten
seconds to report what it finished; a late partial result still says which
attachments went. If it never does, the write is marked uncertain, the draft
keeps its text and drops its attachments, and nothing is retried or staged
again: check the conversation before sending any of them a second time.

The review that a second Enter confirms ignores Enter for its first 300 ms, and
an Enter that arrives in the same read as a paste becomes a newline, so pasted
text that ends in a line break never confirms a send by itself. Ids from the
helper (chats, messages, senders, quoted messages) are taken exactly or the
row is dropped; one that would need cleaning is never turned into another id.

`wl-copy`, `ffmpeg` and `ffplay` run by absolute path from `/usr/bin`, without
a shell, with `PATH=/usr/bin:/bin` and only the display, audio, home and
locale variables they need. The launcher runs Node only if the `node` it finds
(and the file a link points to) belongs to you or root and no other user can
change it, and it drops `NODE_OPTIONS`, `NODE_PATH` and
`NODE_REPL_EXTERNAL_MODULE` before starting it. However the client ends (quit,
`SIGTERM`, `SIGHUP`, `SIGINT`, `SIGQUIT` or a crash) it deletes the pictures
it sent a Kitty terminal and closes its helper calls.

### App lock

With Settings → Reading → App lock on, the terminal opens behind a glass lock
sheet and reads nothing until the PIN is entered. It locks again after the
shared idle time without a key or tap (only the terminal), from **Lock now**
in the command palette (the desktop too) and within five seconds of the shared
lock engaging. Locking forgets every chat, message and picture it had read and
deletes Kitty images; drafts stay. Every key but the PIN, Backspace, Esc
(clear), Enter (unlock), Ctrl+Q (quit) and Ctrl+Z is ignored, and the sheet's
keypad and buttons answer taps. The PIN is masked and goes only on the
helper's stdin to `app-lock check`, which shares the desktop's throttle but
leaves the desktop locked; a throttle's wait counts down on the sheet. With
the lock off, or a helper that predates it, nothing changes. See
[privacy](PRIVACY.md#app-lock).

Private requests reach the helper only over bounded stdin, never argv. Every
external string is stripped of control sequences and bidirectional overrides
before it is drawn. No private stores, messages, recordings or credentials are
committed or logged.

`--demo` never calls the real helper, starts a microphone, links an account,
reads the system clipboard or opens another app. `--demo --agent` lets an AI
agent drive the synthetic demo through `tui/agent` (`omawhatsapp tui mcp`
serves it, takes no other arguments, and exits when its client closes stdin). The agent policy only works in the demo. It can look, move and open
chats, but it cannot type into or submit the composer, confirm any review,
react, forward or run features. Without `--demo`, `--agent` is refused.

## Development

```sh
cd tui
npm ci --ignore-scripts
npm run demo                     # or: node src/main.ts --demo [--demo-large]
npm run check                    # stages shared models, then tsc --noEmit
npm test                         # node --test: createTestApp UI, core and golden screens
node src/main.ts --bench         # frame times paging all 50,000 demo messages; fails above p99 4 ms
UPDATE_GOLDEN=1 npm test         # rewrite tests/golden after a deliberate visual change
```

Remove `tui/node_modules` (and `tui/bin`) before `bash scripts/test` or a
deploy: `omarchy plugin validate` rejects the symlinks npm creates there. The
launcher's cache never lives inside the plugin folder.

tui 0.5.0, scriptc 0.5.2 and @scriptc/types 0.5.2 are Apache-2.0 licensed;
their notices are in [tui/THIRD-PARTY-NOTICES.txt](../tui/THIRD-PARTY-NOTICES.txt).
The layout took inspiration from WhatsCLI and OmaX; no WhatsCLI transport or
session code is used.
