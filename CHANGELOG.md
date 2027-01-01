# Changelog

## Unreleased

- Transcribe button on voice and audio messages, using the local Voxtype.

## 0.22.6 — Terminal runtime update

- Updated vercel-labs/tui to 0.5.0 and the optional scriptc compiler and
  types to 0.5.2. Standard terminal setup still installs only tui, excluding
  the new optional compiler peer and its platform binaries.
- After updating the full app, run `omawhatsapp tui --setup` or
  `omawhatsapp tui --setup --native` and reopen the client.
- Includes the app lock fix and interface improvements in 0.22.5 below.

## 0.22.5 — Terminal app lock and tui 0.4.1

- When browsing messages, use the shortcut row to reply, open actions, write
  or find text. Stronger contrast makes small labels and text selections
  easier to read. Compact previews reserve room for the message itself.
- The composer shows your actual review and newline keys while typing. The
  newline control inserts a line even if Shift+Enter is bound to review.
- Compact chat lists keep the active account visible and count hidden accounts.
  Clear search keeps your filters. Home actions show shortcuts when space
  allows. Poll tracks distinguish votes by shape as well as colour.
- Re-enabling and engaging the desktop lock covers the terminal again after
  disabling it, including during PIN entry. Thanks to @HANCORE-linux for
  reporting the stale lock state. Both paths now have regression tests.
- Updated vercel-labs/tui from 0.2.1 to 0.4.1. Adapted focus handling, theme
  roles and Kitty image cleanup. Run `omawhatsapp tui --setup` after updating
  the full app, or `omawhatsapp tui --setup --native` for the optional build.

## 0.22.4 — The terminal's open chat matches its chat list; held to the real helper

- Terminal client: an open chat now shows the newest messages at the bottom,
  matching the chat list's preview. The helper answers newest first (index 0
  is the newest, which the desktop reads bottom to top), but the terminal took
  each page as oldest first. A real chat therefore opened at its oldest
  loaded page, often a day or more behind the list, and older pages joined in
  the wrong order. The demo answered oldest first, so the demo and its tests
  never showed it. Pages are now turned around once, where the reply is read,
  and the demo answers the helper's way.
- Search everything shows each chat's newest matches, which the same mix-up
  had turned into its oldest ones.
- Terminal client: who is typing now shows in the chat list and the header for
  real chats. The terminal reads each store's `presence.json`, the same
  snapshot and parser the desktop uses, and shows it for at most 25 seconds
  without an update. Only the demo used to show it. It never writes or sends
  presence.
- Tests: cross-stack contract tests run the real helper in source against a
  synthetic wacli store (made-up chats only).
  - The terminal, through the real bridge and on screen: every chat opens on
    the message the chat list shows, paging back is gapless and in order, a
    write to the store reaches the list and the open chat, search order holds,
    and typing works.
  - The desktop: a new `tst_contract_alignment.qml`, fed the same helper's
    replies through the generated `ContractFixtures` module, holds it to the
    same newest-message truth, paging and live update.
  - The release gate now runs the desktop's QML tests against an empty
    temporary store, never the developer's own.

## 0.22.3 — The terminal updates live

- Terminal client: new messages, receipts and edits show within about half a
  second instead of at the next 5-second poll. Four times a second it looks at
  each account store's `wacli.db` and `wacli.db-wal`, by size and modification
  time only, and refreshes when either changed, as the desktop's store watch
  does. A change that lands mid-refresh runs one more refresh right after it.
  The 5-second poll stays as the backstop, and both still pause during writes,
  recording, linking, open dialogs and the app lock. The look uses `statSync`,
  not `fs.watch`, so the optional native build keeps working.

## 0.22.2 — The desktop notices the terminal's Lock now; tidier Keys sheet

- Desktop app: an open window or dropdown now notices within 5 seconds when
  another client engages the app lock, such as the terminal's Lock now, which
  locks the desktop too. Until now it noticed only at the next full status
  refresh, up to two minutes later. While the lock is on, unengaged, and chats
  are on screen, it asks the helper's cheap `app-lock status` every 5 seconds.
  A failed check stays silent, and a PIN change made during one waits its turn
  instead of being dropped. This is the desktop-side counterpart of 0.22.1's
  terminal fix.
- Terminal client: the Keys sheet (F1) lays out title, hint and key in three
  columns. Hints all start in one column and are cut only between words, never
  mid-word ("reco…", "includin…"). Where there is not room for the whole title
  and a few words of hint, the hint is left out.

## 0.22.1 — The terminal notices the lock being turned on

- Terminal client: the app lock turned on and engaged at the desktop now covers
  a terminal chat that was already open, within one 5-second poll. The terminal
  asked about the shared lock only while it had last seen it on, so a lock
  enabled afterwards went unnoticed until something else reloaded settings. It
  now asks every 5 seconds whether the lock is on or off (one cheap `status`
  call); a helper that predates the app lock is asked once and then left alone.
  Thanks to @HANCORE-linux for the review finding.

## 0.22.0 — The terminal client and app lock

OmaWhatsApp now has two front ends. Beside the Quickshell app there is a
terminal client that draws the same app, screen for screen, and an optional
app lock covers both. One install, one helper and one safety model serve them.

### Terminal client

- New: `omawhatsapp tui` opens your chats in the terminal. It is built on
  [vercel-labs/tui](https://github.com/vercel-labs/tui), runs on Node.js 24,
  and uses the same helper, linked accounts, local history, shortcuts,
  signatures and guarded transport as the desktop app; it creates no second
  WhatsApp session. `omawhatsapp tui --setup` installs its locked npm
  dependencies with `npm ci --ignore-scripts` into a private cache, an
  ordinary launch never installs anything, and `--demo` runs it on synthetic
  chats only. Guide: [docs/TERMINAL.md](docs/TERMINAL.md).
- The native app's layout at every size from 40×12 to 240×70: one pane with
  `‹` back below 80 columns, the chat list and conversation from 80, the
  details as a side sheet from 112 and beside the chat from 160. Below 40×12
  it says how much larger the terminal must be. Menus open beside the control
  that opened them, or as bottom sheets on a small screen.
- Liquid Glass: menus, sheets, dialogs, toasts and the find band are frosted
  and tinted by what lies under them; content stays solid. Colours come from
  the native app's formulas over the Omarchy palette, or the terminal's own
  where it differs. Motion runs on frame time and stops with
  `OMAWHATSAPP_REDUCE_MOTION=1`.
- The native anatomy: the chat list with views, account chips and two-row
  entries; rounded bubbles with reply cards and reaction capsules; cards for
  polls, documents, locations, contacts, voice notes and albums; `Not sent`
  with `Retry`, which never resends by itself; the details panel with Mute,
  Pin, Unread, Search and Export, media counts, starred messages and members;
  and settings in the native order.
- Pictures: photos, albums, stickers, video posters and contact pictures draw
  with Kitty graphics (Unicode placeholders, so they scroll and clip like
  text) on kitty and Ghostty, as dithered half blocks on other true-colour
  terminals, and as text cards elsewhere, with a full-screen viewer.
  `--graphics-check` shows what a terminal gets; Settings → Media → Image
  previews turns them off.
- Every chat opens at its newest message with the composer ready; a flick
  still coasting in the previous chat does not scroll the next one, and a
  resize keeps a scrolled conversation on the message it showed.
- Keys: F1 lists and rebinds the 50 shared shortcut actions (the change
  reaches the desktop too, checked against its conflict rules), Ctrl+P runs
  any command and F6 opens the chat and account actions. Every control is a
  finger-sized target for mouse and touch, and a double tap cannot send or
  delete.
- Long chats stay fast: an older page is laid out on its own, and the
  50,000-message bench fails if its 99th-percentile frame exceeds 4 ms.
- `omawhatsapp tui --setup --native` optionally compiles a native binary with
  scriptc on your machine; it is used only after its self-check reproduces
  the demo's exact write payloads, and the client keeps running on Node
  otherwise.

### App lock

- Settings → Reading → App lock asks for a PIN or passcode (4 to 64
  characters) before the full app, the bar dropdown or the terminal client
  shows a chat. It is off until you turn it on, and with it off nothing
  changes. It covers open dialogs and the media viewer too, turns their
  shortcuts off, keeps popups to "New message" whatever the content level,
  and holds back automatic reading, receipts and online presence until
  unlocked. A popup clicked while locked opens the lock first and its chat
  after. It locks when the shell starts, after 1 minute, 15 minutes or an hour
  without use (or as soon as you close it), and from Lock now.
- The helper keeps a salted scrypt verifier in its owner-only state, never in
  `preferences.json`, checks every PIN itself in constant time and throttles
  wrong guesses: five tries, then a wait from 30 seconds doubling to an hour,
  which survives a restart.
- The terminal client opens covered by a glass lock sheet and reads nothing
  until the PIN. It locks again on its own idle timeout, on Lock now and
  within five seconds of the shared lock engaging, forgetting what it had read
  and every picture. It checks the PIN with the helper's new `app-lock check`
  action, which shares the throttle and leaves the desktop locked.
- It is a privacy screen, not encryption: the helper, MCP server, agent skill
  and the local mirror stay readable to anyone using your session. See
  [docs/PRIVACY.md](docs/PRIVACY.md#app-lock).

### Security

The terminal client follows the desktop app's safety model, with tests for
each point:

- Every write needs an explicit review, a second lone Enter. A paste's Enter
  is always a newline, and the review ignores Enter for its first 300 ms.
- A failed or uncertain write is never retried. An uncertain one of any kind
  (send, attachment, voice note, sticker, poll, vote, reaction, edit, delete
  or chat action) locks that chat until you check it and use `/reviewed`; the
  lock file is written atomically, owner-only and never through a link.
- Writes wait as long as the helper's own limits (up to ten 120-second
  uploads for an album), then stop with `SIGTERM`, so a late partial result
  still says which attachments went; an abandoned album is never staged again.
- Private requests reach the helper only over bounded stdin, never argv.
  Ids from the helper are taken exactly or the row is dropped, and every
  external string is stripped of control sequences and bidirectional
  overrides before it is drawn.
- Pictures are decoded only by the app's isolated, bounded media worker and
  kept in memory. A real chat's videos and GIFs never reach it, avatars must
  be files directly in the helper's avatar cache, and Kitty pictures are
  deleted from the terminal however the client ends.
- `wl-copy`, `ffmpeg` and `ffplay` run by absolute path from `/usr/bin` with a
  minimal environment. The launcher runs only a `node` that no other user can
  change and drops `NODE_OPTIONS` and `NODE_PATH`.
- `--demo` never calls the real helper, and an AI agent connected through
  `omawhatsapp tui mcp` works only in the demo, where it can look and move but
  cannot type, confirm, react, forward or change settings.
- `scripts/test` runs the terminal client's suite, hostile files through the
  real media worker and the payload self-check wherever Node.js 24 is
  installed, and CI runs them on every change in a new `terminal-client` job.

### Credits

- @sohumvenkatadri7 for the app lock and its first version in #35.
- [vercel-labs/tui](https://github.com/vercel-labs/tui) (Apache-2.0), on which
  the terminal client is built; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## 0.21.1 — Message yourself

- Fixed: sending to your own chat ("Message yourself") failed with "Private
  WhatsApp command failed." wacli refuses to send to the linked account itself
  unless asked, because WhatsApp can acknowledge such a message without
  delivering it. OmaWhatsApp now asks only when the chat is your own (its phone
  JID or one of its @lid aliases); every other send is unchanged. With a wacli
  older than 0.18.0, which cannot do this, it says so instead of failing
  silently. Thanks to @ronyalves083 for the precise report and fix in #42.

## 0.21.0 — Keyboard navigation, notification content and audio that follows your devices

- Play voice notes, videos and recording previews on the speakers or headphones
  you switch to, without restarting the shell, and record from the microphone
  you switch to. A recording in progress keeps its microphone until it stops.
  Thanks to @MarlonPassos-git for #37.
- Move around the full app by keyboard: new Focus previous/next pane and
  Navigate up/down actions (unassigned; see Shortcuts for the `Ctrl+H/J/K/L`
  setup, which first moves Switch chat off `Ctrl+K`), H/L and Left/Right on the
  filter row and the New chat, Settings and Hide chat list buttons, and Enter or
  Space on them. Thanks to @MarlonPassos-git for #38 (refs #36).
- Changed: Enter on a highlighted chat now opens it with its history focused;
  `C` still jumps to the message box. `K` or Up on the first chat moves to the
  filters instead of staying put.
- Navigate Settings by keyboard: J/K through sections and controls, L or Enter to
  open, H or Escape back, Space or Enter on switches, choices and buttons, and
  Tab kept inside Settings. Thanks to @MarlonPassos-git for #39 (refs #36).
- Closing Settings by any route returns keyboard focus to where it was, and a
  mouse click on a sidebar button no longer leaves focus on that button.
- Open OmaWhatsApp from Omarchy's Apps menu (`Super+Space`). Setup adds the
  entry, existing installs get it after updating (except installs managed by
  My Plugins), and Remove takes it away.
  A launcher of the same name that belongs to something else, or an Apps
  folder that cannot be written, is left alone and never blocks setup. Thanks to @MarlonPassos-git for #41.
- Choose what desktop popups show: Nothing private (still the default, also after
  upgrading), Sender, or Sender and preview. Showing more asks first; showing
  less applies at once, even to popups already queued. Content never touches
  process arguments: it goes to the notification service over the session
  bus, marked to stay out of its history, and falls back to the generic popup
  if the bus is unavailable. Under do not disturb the generic popup is sent
  instead so the history keeps a trace; over a fullscreen window Omarchy drops
  these popups without one. An older client's "no previews" answer (the
  helper's legacy `preview: false`) lowers Sender and preview to Sender.
  Thanks to @MarlonPassos-git for #40.
- Press `?` or `F1` for the shortcut list; Escape returns to where you were.
  A binding you assigned to `?`, `F1`, H or L keeps working where its action
  applies.
  Escape now closes the chat list's right-click menu, the chat header menu, the
  attachment tray and the message box's right-click menu, which used to ignore
  it, and focus returns to where each was opened from (refs #36).
- Upgrade: update the plugin (`omarchy plugin update io.github.moizibnyousaf.omawhatsapp`)
  and restart the shell. Popups stay generic until you choose more in
  Settings → Notifications. The private wacli build is unchanged.
- Thanks to Marlon Felipe dos Passos (@MarlonPassos-git) for #37, #38, #39 and
  #41, and for the keyboard (#36) and notification (#40) requests.

## 0.20.1 — Connection status, second accounts and image previews

- Show a connected account as connected again. On systemd 262, journalctl lists
  search results newest first, so a connected account stayed on connecting.
  Thanks to @ricardofelixb for #33.
- Add a second account while the main account is syncing. Linking used to open
  and close the terminal at once with "store is locked". Thanks to
  @ricardofelixb for #34. Unlink and the agent gateway's `accounts use` and
  `accounts remove` take the same lock and now get the same fix: Unlink used to
  log the account out but leave it listed.
- Preview images on NVIDIA and hybrid-graphics machines. The graphics-driver
  choice that Omarchy sets on NVIDIA systems loaded hundreds of megabytes into
  the image worker before it could decode anything. Thanks to @MatthieuGanush
  for #32, with the diagnosis and the fix.
- Say plainly that the agent host, not OmaWhatsApp, decides whether you are
  asked before an agent changes WhatsApp. Reported in marketplace review.
- Keep the release gate meaningful on Qt 6.12.1, which no longer reads the
  clipboard to decide whether Paste is possible.

## 0.20.0 — Optional plain bar icon

- Turn off status styling in Settings → Notifications to keep the WhatsApp icon plain. The unread count and mute controls still work independently. Thanks to @hgtesta for PR #31.

## 0.19.1 — Reliable attachment saves

- Make Save as work from the bar dropdown as well as the full app. Keep the
  original account, chat and attachment throughout selection and confirmation.
- Suggest the attachment filename with a media-type fallback; preserve extensions
  and bound Unicode names by characters and UTF-8 bytes.
- Pass suggested names privately through stdin to a GTK 4 native save picker,
  keeping attachment names out of process arguments and environment.
- Show the confirmation after the native picker dismisses the dropdown; require
  explicit overwrite consent and prevent another save from replacing it.
- Cover picker completion, cancellation, account switches and long filenames;
  correct a timezone-dependent test assertion. Thanks to @zulhamsy for #29.

## 0.19.0 — Chats by position, clear send outcomes and quiet test runs

- Open a chat by its position in the full app with Alt+1–Alt+9, following the current
  list's order, search, view and account filter. Each position can be rebound or
  disabled in Settings → Shortcuts.
- Keep custom shortcuts that already use a key a new default wants: your binding keeps
  working, the new action starts unassigned, and Enter sends and other settings still
  save. Settings' Reset names the action that holds the key.
- Read saved shortcuts entry by entry, so a rollback or upgrade between releases keeps
  every binding that is still valid instead of resetting them all. Rolling back to
  0.18.6 or earlier still resets custom shortcuts once any Open chat N entry is saved,
  including one left unassigned by an upgrade.
- End a message selection whenever the open chat changes (rail, Alt+N, quick switcher,
  mini client, notification), so forward, star and delete never combine one chat's
  origin with another chat's messages.
- A slow app-state read mark (mark read or unread) no longer holds up messages waiting
  behind it; receipt read marks stay in order and keep their pacing. A message still
  queued when its time runs out is never sent late: it fails as definitely not sent,
  so trying again is safe.
- When WhatsApp does not confirm a message in time, the bubble says it may have been
  sent and nothing is retried automatically; Try again stays your choice. The agent
  tools report the same not-sent or uncertain outcome. Older private builds that fail
  at their deadline are treated as uncertain.
- Pass each operation's deadline to wacli in whole milliseconds, slightly below the
  helper's unchanged hard limit (including the 2-second total for inline mention
  lookups), so wacli can answer first.
- Private wacli build `omawhatsapp.3`: three reviewable patches on the unchanged wacli
  0.19.0 base (private input, an exact backport of upstream wacli #456 from v0.20.0,
  and a small OmaWhatsApp outcomes patch). The builder verifies that every patch
  applied completely, works in any locale and records each patch digest; Settings →
  About shows the build label. THIRD_PARTY_NOTICES now says OmaWhatsApp ships patches
  built locally from pinned upstream source under its MIT License, with no wacli
  source or binary vendored.
- Keep test runs from writing into the plugin folder the shell watches. `make test`,
  the release gate, `scripts/check-wacli-parity`, `scripts/earlier-copies` and the
  media fixture writer leave no Python bytecode beside the sources, and the QML tests'
  synthetic media are generated in the gate's temporary folder as a `MediaFixtures`
  module, so a run in an installed plugin cannot trigger the shell's hot reload
  (Omarchy #11929/#12859). The gate syntax-checks Python exactly as `py_compile` does
  and fails when a run leaves any new file in the checkout.
- Upgrade: update the plugin (`omarchy plugin update io.github.moizibnyousaf.omawhatsapp`)
  and restart the shell. Rebuild the private wacli with `scripts/build-private-wacli`
  so it carries all three bundled patches and install it, then run
  `systemctl --user restart wacli-sync.service` and restart each running
  `wacli-sync@<account>.service`. Until sync restarts, it keeps the old send queue.
- Thanks to Zulham Syafrawi (@zulhamsy) for the bytecode fix in #26 and Brunno Vert
  (@caniswim / @BrunnoVert) for chat positions in #27 and the read-mark and deadline
  work in #28.
  The send-queue fix is upstream wacli #456 by Tsavo Knott, with co-authors Peter
  Steinberger and Claude.

## 0.18.6 — Source-build evidence, reachable menus and mention names

- Withdraw historical prebuilt installation paths and require the reviewed pinned-source
  build. Record source archive, patch, toolchain and output digests in CI build evidence.
- Keep message action menus inside the window, flipping above bottom-edge messages.
- Resolve group mention names in messages, quotes and previews with bounded private
  read-only lookups and a per-account cache. Keep unresolved identifiers intact.
- Thanks to @zulhamsy for the menu and mention fixes in #24 and #25.

## 0.18.5 — Verified dependency install and clear onboarding

- Bind the supported prebuilt wacli archive and binary SHA256 values to this
  reviewed source tree. The explicit installer verifies both before publishing
  an executable, rejects unsafe archives and leaves an existing install intact
  on failure. Keep the pinned-source build alternative.
- Show the missing private-wacli requirement before opening a QR terminal and
  explain blocked sync for existing accounts. Thanks to @Crucialjun for #22 and
  @XNinety9 for the onboarding/status fixes in #23.
- Preserve the distinction between a missing dependency capability and an
  unlinked account when the private doctor probe cannot run.


## 0.18.4 — Private reads, safe saves, and stable group titles

- Keep group subjects ahead of cached sender names throughout the chat rail,
  search, details and notifications. The maintained sync build no longer falls
  back to a participant's push name when group metadata is unavailable.
- Protect sensitive read commands, presence, profile/media lookups and terminal
  auth with private input. Notification clicks and account linking use bounded,
  expiring, one-use local handoffs; account status probes use stdin. Save dialogs
  suggest generic names instead of putting chat/file names in process arguments.
- Save attachments privately at 0600 and bind output to the chosen directory.
  Save/export without overwrite permission atomically refuse a destination
  created during download or pagination; failed copies clean up temporary files.
- Reject malformed Unicode, invalid IDs and oversized/deep agent requests before
  dispatch. The MCP server continues serving healthy requests after rejection.
- Add synthetic regressions for process privacy, file races/permissions, handoff
  replay/expiry, group renames and protocol recovery. Retain clipboard and media
  isolation protections from previous releases.


## 0.18.3 — 2026-10-17

- Keep private text, recipients, queries, account names, captions and file paths out of the optional agent skill's JSON-builder process arguments. Use a Bash-builtin/stdin request builder throughout the focused and advanced examples. Thanks to @HANCORE-linux for identifying the remaining `jq --arg` exposure.
- Select the image decoder directly from allowlisted file signatures, without probing unrelated installed codecs. Bound glibc allocator arenas and Qt pool threads so normal JPEG/GIF previews do not exhaust the worker's address space. Thanks to @nerdislb for reporting and investigating #21.
- Allow bounded FFmpeg previews room for their mapped codec libraries, with one allocator arena and a 1-GiB total address-space cap. Retain the input/output, per-allocation, CPU, wall-time, protocol and concurrency limits.
- Test the actual shipped agent examples with synthetic values and procfs inspection; add repeated baseline/progressive phone-photo decodes, supported/lying format tests and a CI environment with kimageformats.

## 0.18.2 — 2026-10-17

- Redraw decoded frames after visibility changes and the initial scene update, so a cold photo preview appears without resizing the window.

- Keep media imports deferred until native bootstrap completes, including the resident voice recorder. Add a cold-start regression with native import paths absent.

- Fix the PNG compressed-metadata blocker reported by @HANCORE-linux. Strip PNG ancillary metadata before decoding, and move every image decode out of the shared shell into a resource-limited worker that returns only bounded raw pixels.
- Cover message/document images, albums, avatars, stickers, the media browser/viewer and outgoing attachment previews with the same boundary. Bound retained pixels and concurrent decoders; fail closed on malformed, unsupported, oversized or timed-out input.
- Regenerate audio/video previews through limited FFmpeg workers, dropping original metadata, chapters, extra streams and artwork before Qt playback. Keep previews in anonymous memory files with a total size budget. Originals remain untouched for saving.
- Add regressions for compressed metadata, real worker limits, cancellation, worker failures, raw-pixel rendering, animation, and normalized playback. FFmpeg is now an explicit preview dependency; no automatic package installation or unsafe decoder fallback.


## 0.18.1 — 2026-10-16

- Keep outgoing message text, new-chat messages, edits, captions and all other mutation arguments out of process command lines. Send the complete command over a bounded private stdin protocol to the accompanying privacy-enabled wacli 0.19.0 build. Older binaries fail closed for these operations; local reads remain available.
- Replace native Qt AnimatedImage/QMovie surfaces with a local, bounded frame reader. Advance GIF/WebP frames by timer, keep only one decoded frame, stop on decode errors, and avoid the recursive Qt movie signal path seen in shared-shell crashes. Apply this to stickers, the picker, timeline/album previews and the viewer.
- Preserve the 0.18.0 clipboard protections. Add process-boundary, deadline, account-routing, malformed-animation and repeated-preview regression coverage. Thanks to HANCORE-linux for identifying the outgoing-message argv exposure.

## 0.18.0 (2026-10-16)

- Protect every text editor from Qt’s automatic foreign-clipboard reads: full-app and mini-client search, composers, settings, emoji search and all dialogs use native clipboard-safe controls. Normal Unicode input, IME, selection and undo remain native.
- Explicit text paste is asynchronous, capped at 1 MiB and three seconds, and discarded when the editing target changes. Failed media/text reads no longer trigger an automatic fallback read. Native middle-button and text-drop clipboard paths are disabled.
- Build the small native input module locally for the installed Qt version; requires gcc and pkgconf. Editors remain unloaded if preparation fails. Thanks to @HANCORE-linux for identifying the remaining search-field path.

## 0.17.2 (2026-10-15)

- Replace both editable account-name fields (the account switcher and Settings → Accounts) with one bounded identifier control. Its native editor stays read-only, preventing Qt 6.12 from acquiring foreign clipboard text automatically. Typing, selection, copy/cut, undo/redo and explicit paste remain available.
- Route account-name paste through a separate bounded helper read (256 bytes, three-second total deadline), validate the 64-character ASCII identifier before returning it, and discard stale paste results. No new runtime dependencies or WhatsApp operations. Thanks to @HANCORE-linux for reporting the native clipboard path.

## 0.17.1 (2026-10-15)

- Require a modified key or function key for forwarding shortcuts, so typing recipient names cannot trigger forwarding. Keep custom letter-based navigation inactive in composers, where letters always enter text, and isolate media-viewer cancellation from message selection.

## 0.17.0 (2026-10-15)

- Make Settings → Shortcuts editable: search and group 37 actions, click to record keys, add alternatives, detect conflicts, remove bindings, and reset one action or all defaults.
- Apply private device-wide shortcuts to the full app, mini client, composers, forwarding and media viewer, with matching hints and protected typing/navigation. Preserve custom keys on save failures and ignore stale status responses after a save. Demo edits stay local to the preview.
- Keep the desktop-wide launch binding under Omarchy/Hyprland ownership. No new dependencies or WhatsApp transport capabilities.

## 0.16.0 (2026-10-15)

- Add a separate, off-by-default per-account choice to request sender-facing read receipts with wacli 0.19.0 or newer. Preserve existing automatic-reading choices and WhatsApp privacy settings. No new dependencies or change to the general wacli minimum. Thanks to @marcos-antonio (Marcos Junior) for PR #20.

## 0.15.5 (2026-10-09)

- Restore readable text and theme surfaces on Qt 6.12 by explicitly resolving Omarchy’s theme color singleton. Fixes the app, dropdown, settings, dialogs and media UI across themes. No new dependencies.

## 0.15.4

- Tab through All, Unread, To reply and Groups, then into the chat list for J/K navigation. Shift+Tab reverses the path; Archived joins when present. Each focused filter activates immediately and has a visible focus outline.
- Keep `/` search available from the filters and chats. Focus survives live unread-count updates, and overflowed filters scroll into view. No new dependencies.

## 0.15.3

- Show a compact connection indicator beside Chats in the full app. Healthy sync no longer takes up a full status card; recovery details and actions remain visible when needed.

- Keep private chat names, message previews and avatar paths out of desktop notification process arguments. Popups use a generic notice, keep click-to-open and replacement behavior, and sanitize pending requests from older versions.
- Remove the message-preview toggle from notification settings because desktop popups always hide private content. No new dependencies.

## 0.15.2 (2026-10-03)

- Reject pairing success when wacli exits zero after a 401 logout; verify fresh local credentials and invalidate stale authentication status.
- Keep unlinked accounts out of sync retry loops, even when a session database remains on disk.
- Allow named accounts with expired credentials to start fresh pairing without deleting saved chats.
- Detect explicit logout output even when local credentials remain, and retain connection status during busy logs.

## 0.15.1 (2026-10-03)

- Show account linkage and actual sync state beneath the account switcher, with a direct relink action when WhatsApp revokes the session.
- Keep cached chats readable while a link is expired; block remote changes until relinked.
- Stop treating an online preference or a successful service start as a live WhatsApp connection.

## 0.15.0 (2026-10-03)

- Add forwarding, message selection, favorites, emoji and text formatting.
- Add contact/group details, group administration, new-chat search and onboarding.
- Add media browsing, older-message pagination, audio controls and pending-send queues.
- Improve notification routing, chat filters, unread counts, delivery ticks and optional presence.
- Add opt-in agent setup and an MCP server backed by the guarded helper.
- Harden setup ownership checks, teardown and sync locking; support wacli 0.17.1–0.19.0.
- Deploy the complete app through My Plugins so UI and helper cannot drift apart.
- Preserve existing notification and private-reading choices during upgrades.
- Validate every shipped QML/JavaScript component and test multi-account preference migrations.


## 0.14.0 — 2026-09-16

- Add `toggleDropdown` IPC for hot corners and keybindings, contributed by
  nagualcode (@ffloress) in PR #14. Existing open-only IPC remains available.
- Fix fresh installs and uninstall when no sync instance unit files exist,
  while still rejecting service-manager discovery failures (PR #15).
  Resolves #17, reported by Josh Biddick (@sadsa).
- Show the selected chat’s cached photo, initials, or group icon in the full
  app conversation header, with account-specific identity (PR #16).
- Thanks to Guilherme Casimiro (@gocasimiro) for the installer and avatar fixes
  and their regression coverage. Add toggle and discovery-failure regressions.

## 0.13.1 — 2026-09-08

- Stop a background refresh loop caused by SQLite closing write-open WAL
  sidecars after read-only queries. Watch actual database changes instead.
- Preserve prompt chat updates for committed WAL writes, checkpoints, database
  replacement/removal, and rollback-journal commits. Keep the existing
  debounce, per-account watchers, and periodic refresh fallback.
- Add regression coverage for repeated write/read cycles and reading while
  sync has no persistent database writer. No changes to WhatsApp permissions,
  receipts, or sending behavior.

## 0.13.0 — 2026-09-08

- Add a saved **System / 12-hour / 24-hour** timestamp preference across chat
  previews, message bubbles, and the media viewer. System follows the locale
  by default. Requested by [Henning Weiss (@hdweiss)](https://github.com/hdweiss)
  in [#10](https://github.com/MoizIbnYousaf/Omarchy-Whatsapp/issues/10).
- Add a confirmed **Remove local chat** action that deletes a conversation
  from the local mirror, including while offline, without deleting it from
  WhatsApp's servers ([PR #11](https://github.com/MoizIbnYousaf/Omarchy-Whatsapp/pull/11)).
- Expand the message composer in the full app and bar dropdown, with a
  configurable line limit and scrolling for longer drafts
  ([PR #12](https://github.com/MoizIbnYousaf/Omarchy-Whatsapp/pull/12)).
- Local chat removal and the expanding composer were contributed by
  [Pedro Barbosa (@petebarbosa)](https://github.com/petebarbosa).
- Harden the reviewed changes: keep the cursor visible after the composer
  shrinks, preserve saved preference updates, and handle demo chat removal
  across accounts and an empty chat list.

## 0.12.0 — 2026-09-05

- Move chat-photo refresh from the account rail into settings, keeping its
  progress/error feedback and explicit remote-read action (#8).
- Add manual update checks and an opt-in check when opening the full app.
  Checks contact GitHub only, stay off in demo/offline mode, and never install
  automatically (#9). A newer release is announced with a settings prompt.
- Standalone installs made with this version can launch a confirmation terminal
  and upgrade the complete app through the existing transactional installer.
  Downloads are commit-pinned, bounded, and reject redirects and unsafe archive
  paths. Managed and older installations retain their existing upgrade route.
- Thanks to FoxesRCool1 for both suggestions.
- Fix demo image references to use the bundled PNG in timeline and viewer.

## 0.11.2 — 2026-08-31

- Make the aggregate notification count in the dropdown header actionable.
  Clearing it requires confirmation, dismisses only local notification badges,
  and never marks messages read or sends read receipts.
- Add an offscreen dropdown regression harness with shell-surface test doubles,
  covering cancel, confirm, and already-clear behavior without loading private
  chat data.
- Resolve [#7](https://github.com/MoizIbnYousaf/Omarchy-Whatsapp/issues/7),
  reported by [FoxesRCool1](https://github.com/FoxesRCool1).

## 0.11.1 — 2026-08-31

- Keep the last decoded GIF or video frame visible when another timeline
  player takes over. Fully hidden surfaces still stop and release media
  resources instead of retaining offscreen decoders.
- Press `R` or `r` while navigating messages to reply to the selected message
  and focus the composer. Modified shortcuts and active text fields remain
  untouched, so ordinary typing and shortcuts such as `Ctrl+R` do not get
  intercepted. Demo replies preserve their quoted-message preview, and the
  keyboard selection outline appears only while the timeline owns focus.

## 0.11.0 — 2026-08-30

- Add one-click `All`/per-account rail filters and a guarded in-app account
  linking flow. An existing unnamed session remains untouched and appears as
  `primary`, while every linked account keeps its own store and sync unit.
- Add explicit profile-photo refresh for a bounded recent-chat batch. Remote
  URLs stay behind the helper boundary; QML receives only owner-private,
  account-isolated local cache paths and ordinary browsing stays local-only.
- Turn a missing video's explicit download action into the same native player once its
  bytes arrive, with real decoded previews for locally available videos.
- Extend the isolated release harness with legacy-root, authorization,
  avatar privacy, remote-URL rejection, account-filter, and real-video
  transition regressions.
- Resolve reports [#3](https://github.com/MoizIbnYousaf/Omarchy-Whatsapp/issues/3)
  and [#5](https://github.com/MoizIbnYousaf/Omarchy-Whatsapp/issues/5), and
  improve the explicit-download path tracked in
  [#4](https://github.com/MoizIbnYousaf/Omarchy-Whatsapp/issues/4), reported by
  [FoxesRCool1](https://github.com/FoxesRCool1).

## 0.10.1 — 2026-08-30

- Bound every image, GIF, sticker, audio control, and video preview to its
  bubble; keep a poster before first play and the decoded frame while paused.
  One shared playback lease prevents the app, dropdown, and gallery from
  playing media over one another.
- Keep every deferred action attached to the exact account, chat, and message
  that created it. Chat switches can no longer redirect file-picker results,
  drafts, replies, forwarding, polls, receipts, or message actions—even when
  two accounts contain the same JID.
- Serialize and coalesce read acknowledgements independently of other helper
  work, without allowing an older completion to clear newer unread state.
- Make local state, clipboard previews, wacli parity, authorization flags,
  systemd lifecycle changes, and partial-delivery reporting fail closed at
  their boundaries. Interactive linking now restores only the exact account
  service it changed.
- Make install, upgrade, recovery, and uninstall durable transactions. A
  terminated run is recovered before the next operation, so users never keep
  a mixed helper/QML/service version.
- Exercise the media pipeline with generated MP4, GIF, and WebP fixtures and
  cover cross-account, deferred-intent, playback, lifecycle, and interrupted
  installation behavior without reading or sending real WhatsApp data.
- Preserve and build on the desktop-notification and multi-account work from
  [Leonardo Lucas de Castro Filho](https://github.com/LLawli) in
  [PR #1](https://github.com/MoizIbnYousaf/Omarchy-Whatsapp/pull/1).

## 0.10.0 — 2026-08-29

- Document the required upgrade path: after pulling a release, re-run
  `./scripts/install` so the QML, helper, skill, and user-service templates are
  upgraded together instead of mixing new UI code with an older helper.
- Merge desktop notifications and multi-account support contributed by
  [Leonardo Lucas de Castro Filho](https://github.com/LLawli) in
  [PR #1](https://github.com/MoizIbnYousaf/Omarchy-Whatsapp/pull/1).
- Make `J`/Down move visibly downward and `K`/Up move visibly upward through
  messages in both the full client and compact bar conversation.
- Preserve the newest-first, bottom-anchored timeline while adding bounded
  direction regressions for both conversation surfaces.
- Support every wacli account on the machine. The chat rail merges them into
  one list, each row named by the account it came from, and the bar badge sums
  them.
- Keep each account's world separate where it matters: a chat is resolved in
  its own mirror, every wacli command carries `--account`, and sending,
  receipts, drafts, forwarding, the badge, and offline mode all stay inside the
  account of the chat on screen. An account that has never synced is reported
  as unready beside the rail instead of emptying it.
- Key private state by store rather than by account name, so renaming an
  account keeps its history and the same contact reachable from two linked
  phones keeps two independent badges. Version 1 preferences migrate into the
  default account on first read.
- Run one `wacli-sync@<account>.service` instance per account, asking the
  helper whether that account has a linked session. A machine that never named
  an account keeps the original unit and pays for no extra work.
- Sweep every account in one notification pass, under one shared burst cap,
  naming the account in the popup when more than one is linked.
- Fix the agent gateway's exact-chat guard, which validated a `--to` JID
  against the default store even when the request named another account.
- Add optional desktop notifications: one bounded popup per chat that gained
  incoming messages, delivered through `notify-send` and off by default.
  The header pill toggles quiet/notify on left click and drops the message
  preview on right click.
- Keep popups independent of the bar badge. A chat WhatsApp reports as read
  elsewhere still notifies when its timestamp advances, hiding the badge with
  the unread-count preference does not silence anything, and a closed window
  and dropdown suppress nothing. Only the chat currently on screen is skipped.
- Adopt the existing archive when notifications are switched on, and seed the
  watermark on first run, so enabling the feature never replays history.
- Keep muted and archived chats silent, cap a burst at five popups plus one
  summary, and render every chat name, sender, and preview as a single
  markup-inert line.

## 0.9.1 — 2026-08-29

- Balance message-bubble spacing by applying the existing theme margin above
  the content as well as below it, preserving compact natural-width bubbles
  and clean wrapping at narrow sizes.
- Add an offscreen layout regression that verifies the bubble keeps equal top
  and bottom breathing room.

## 0.9.0 — 2026-08-28

- Add native OGG/Opus voice-note recording to the full client and compact bar
  conversation, with `Ctrl+Shift+V` as the shared start/stop shortcut.
- Stop into a WhatsApp-style review draft: preview playback, elapsed time,
  explicit discard, and explicit send. Stopping never sends automatically.
- Keep one resident recorder across both surfaces, release the microphone
  before review, bind the draft to its original exact chat/reply, and stop
  safely when its surface closes or the user switches conversations.
- Create recordings only inside an owner-private directory, validate the final
  bytes as OGG/Opus, retain failed sends for retry, and delete a draft only
  after wacli confirms delivery.
- Cover the lifecycle with backend boundary tests and an offscreen state-model
  suite without opening a microphone or creating a WhatsApp test message.

## 0.8.3 — 2026-08-28

- Show only each participant's latest reaction on a message, so changing an
  emoji replaces the old one and removing a reaction clears it.
- Keep reactions from different participants independently countable, with
  backend regressions for changes and removals.

## 0.8.2 — 2026-08-26

- Press `/` from the full-app chat list to focus chat search immediately;
  Escape returns to the J/K navigation layer.
- Keep slash inert while typing and outside the chat-list context, with an
  offscreen keyboard regression test for the complete transition.

## 0.8.1 — 2026-08-26

- Use the same crisp, theme-native WhatsApp mark in the bar, compact client,
  and full app instead of mixing the brand mark with a generic group glyph.
- Guard the three branded surfaces in the release test so their identity stays
  visually consistent across future UI work.

## 0.8.0 — 2026-08-26

- Replace the bar item's full-window launch with a compact, bar-anchored mini
  client backed by the already-resident local service.
- Add unread badges, local chat search, online/offline state, configurable
  5/7/9-row density, refresh, outside-click dismissal, and J/K, arrow, `/`,
  Enter, Escape, and `O` keyboard flows.
- Read recent messages and send text, replies, reactions, clipboard text, and
  staged clipboard files directly from the dropdown; `O` expands the exact
  chat into the full client with its composer focused.
- Add a theme-native settings card for private reading/read receipts,
  background sync, bar badge visibility, and 5/7/9-chat dropdown density.
  Private reading remains the default; opting in is explicit and persisted in
  the mode-0600 local preferences file.
- Move full-window ownership into the single resident service so bar clicks
  cannot race Omarchy's generic panel loader. `Super+Shift+W` remains the
  direct full-client toggle.
- Make the receipt boundary regression-tested: private reading can never
  auto-write, offline/busy states suppress opted-in receipts, opening the
  already-warm conversation honors an enabled receipt preference, and demo
  windows never refresh or acknowledge the real account.
- Install into Omarchy's canonical manifest-id directory and remove the old
  short-name directory, preventing a stale marketplace copy from winning a
  duplicate-id scan after shell restart.

## 0.7.0 — 2026-08-26

- Give the shared `$omawhatsapp` skill guarded parity with all 103 command
  leaves in wacli 0.17.1: calls, channels, contacts, group administration,
  history, media recovery, polls, presence, profiles, accounts, status,
  synchronization, exports, and store maintenance now share one bounded JSON
  gateway.
- Classify every advanced operation as local read, remote read, local write,
  sync, WhatsApp write, destructive, or interactive. Unknown future commands
  fail closed, local reads force `--read-only`, offline mode blocks network
  work, and mutations require an exact current-request authorization token.
- Add a terminal-preserving path for interactive account linking and
  foreground sync without replacing the resident wacli service.
- Make Enter from the keyboard-selected chat list open that conversation with
  the composer focused immediately; the next keypress now types the message.
- Add twelve backend parity/escape-boundary tests and one keyboard-transition
  test, including an end-to-end fake-wacli invocation with no live mutations.

## 0.6.1 — 2026-08-24

- Stream wacli, systemctl, and clipboard output under hard byte caps instead
  of capturing unbounded child output before validation.
- Read, lock, and atomically replace helper state through descriptor-bound,
  owner-checked, no-follow file operations.
- Force every QML `Text` surface to plain-text mode so chat, sender, button,
  filename, and error strings can never trigger Qt rich-text interpretation.
- Expand the fixture suite with subprocess-cap, symlink-refusal, and QML
  plain-text invariants.

## 0.6.0 — 2026-08-24

- Ship a shared `omawhatsapp` agent skill that lets compatible on-device
  agents search the local archive and perform clearly requested WhatsApp
  actions through the same exact-chat helper boundary as the UI.
- Install the skill under `~/.agents/skills/omawhatsapp` for cross-agent
  discovery, remove it on uninstall, and validate its safety contract during
  installation preflight.

## 0.5.0 — 2026-08-24

- Add a persistent online/offline toggle: offline mode disables and stops
  background sync while keeping the read-only local archive fully available.
- Split notification acknowledgement from WhatsApp read state. Opening a chat
  or middle-clicking the bar clears only OmaWhatsApp's local new-message badge;
  new arrivals reappear, while actual unread counts remain intact.
- Make read receipts an explicit chat-menu action labelled
  `Mark read · send receipt`; OmaWhatsApp emits no desktop message popups by
  default, and its in-app confirmations auto-dismiss.
- Adopt the permanent marketplace ID
  `io.github.moizibnyousaf.omawhatsapp` and migrate existing shell entries
  automatically during installation.
- Remove private-extension references and prepare one privacy-audited public
  source snapshot for marketplace submission.

## 0.4.0 — 2026-08-24

- Focus the chat rail on direct messages and standalone groups; channels,
  calls, Communities, and Community-linked subgroups are intentionally hidden.
- Add native mentions, selection-to-copy, compact message bubbles, responsive
  rail collapse, album sending, rich media, and the native media viewer.
- Add a versioned install preflight and a hardened background sync service;
  upgrades now restart that service so a changed unit
  takes effect immediately.
- Refresh the repository presentation with a release preview, responsive demo
  gallery, and public-facing metadata.

## 0.3.0 — 2026-08-24

### Added

- Native full-window image/GIF/video viewer with zoom, fit, gallery navigation,
  playback, metadata, and external-open controls.
- Optional Omasnap handoff for annotating an open image, with a system-viewer
  fallback for other media and installations.
- Multi-file review queue, drag/drop, staged clipboard images/files, caption,
  sticker picker, poll composer, and per-chat attachment drafts.
- Reply, reaction, edit, delete, forward, interactive-option, and copy actions.
- Keyboard-first real group mentions backed by the locally indexed participant
  list, plus drag-selection auto-copy with a confirmation toast.
- `Ctrl+1` through `Ctrl+9` instant chat jumps that follow the visible/search
  order and enter the conversation in single-pane mode.
- `Ctrl+B` chat-rail focus mode with an animated, state-preserving collapse.
- Multi-photo sends retain one private batch identity and render as a single
  responsive album while preserving each real WhatsApp message ID.
- Metric-driven text bubbles that hug short messages while reserving exactly
  enough room for sender and delivery metadata, then wrap at a responsive max.
- Quote, reaction, forwarded, edited, starred, location, poll/button, and typed
  media rendering.
- 360 px single-pane, narrow, compact, and wide responsive modes.
- Configurable unread bar item in a combined service/panel/bar plugin.
- Offscreen QML tests, an uninstall path, and release docs.

### Reliability

- Restrict chat discovery to direct messages and standalone groups; channels,
  calls, Community parents, and linked Community subgroups remain out of scope.
- Collapse all chat previews to one line before QML rendering so feed-style
  content cannot bleed across neighboring rows.
- Stage the complete installed plugin before one shell stop/restart, avoiding
  watched-directory partial reloads.
- Move file picking out of the Quickshell process so picker/portal failures
  cannot crash the desktop shell.
- Keep writes scoped to an indexed chat/message and preserve background sync
  across every fallback path.
- Reconcile successful outgoing uploads to their original local path so sent
  photos and GIFs preview immediately instead of flashing a download card.

## 0.2.0 — 2026-08-23

- Added typed local media rendering and verified on-demand media download.

## 0.1.0 — 2026-08-23

- Added the resident service, all-chat rail, local conversation view, bar item,
  background wacli sync, and `Super+Shift+W` launch flow.
