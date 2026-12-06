# Media decoder boundaries

## Findings and coverage

| Finding / related path | Prevention | Regression evidence |
| --- | --- | --- |
| Incoming PNG documents expand compressed text before pixel limits (HANCORE-linux, marketplace #10728) | Drop all PNG ancillary chunks except palette transparency, then decode in a separate limited process. The shell receives raw RGBA, never the PNG. | Valid one-pixel PNG with 192 separate 1-MiB compressed text chunks; ordinary Qt probe exhausts its 384-MiB limit, worker returns four pixel bytes. |
| The same decoder serves photos, albums, avatars, outgoing attachments, media browser/viewer, GIFs and stickers | All image surfaces use SafeImage/SafeAnimatedImage. Only the worker contains QImageReader. | Source inventory, static/multiframe tests, malformed media, cancellation, rapid source replacement and concurrent image loads. |
| Other image formats may contain huge metadata, frames, dimensions, or expensive decoding | Explicit PNG/JPEG/GIF/WebP/BMP allowlist. Per-process address/CPU/wall limits, input/pixel/frame limits, bounded raw output, aggregate display budget. SVG and unknown formats fail closed. | Oversized dimensions and input, FIFO, unsupported vectors, live resource limits, forged output, excessive stdout, stalled/crashed worker, aggregate budget pressure. |
| Qt multimedia can parse image artwork or other metadata in original audio/video containers | Limited FFmpeg worker decodes/re-encodes selected audio/video streams without source metadata, chapters, subtitles, data or attached artwork. Qt only opens the generated preview. | Regenerated audio/video playback, explicit stream/container/protocol policy and inventory guard against direct MediaPlayer usage. |
| Additional installed image plugins and per-thread allocator arenas can exhaust a bounded worker before a normal preview finishes (nerdislb, #21) | Select a decoder from allowlisted magic bytes without plugin probing; one glibc arena and at most two Qt pool threads. Give FFmpeg room for linked libraries while retaining a total address-space cap. | Every allowed format, lying headers, actual JPEG process mappings, 48 baseline/progressive photo decodes, and live image/media resource limits. CI includes kimageformats. |
| Notifications could reopen remote avatar images in the shared desktop | Notifications use a fixed application icon. Text is generic unless the user opts in to the sender or a preview; no avatar or media path is passed to the daemon at any level. | Notification privacy suite (argv/stdin/bus content at every level) and fixed-icon inventory regression. |

## Enforced limits and behavior

- Image workers: at most two concurrent jobs; each has a 384-MiB address-space limit, five CPU seconds and six wall seconds. The parent also enforces a seven-second deadline. A bounded queue holds at most 128 pending jobs; image requests expire after ten seconds waiting for a worker (media requests after seventy).
- Images: at most 64 MiB input, 32 megapixels declared size (Qt's additional 96-MiB allocation limit applies), 1,000 animation frames, and 1,024 pixels per rendered edge. Only one bounded raw frame per request reaches the shell. Animation advances on the event loop and stops when hidden or paused.
- The shell retains at most 32 MiB of decoded image pixels across all these controls. Worker failures, malformed replies or budget exhaustion show an unavailable state; no original-file fallback exists.
- The image decoder is selected directly from PNG/JPEG/GIF/WebP/BMP signatures; other installed Qt decoders are not probed. One glibc allocator arena and at most two Qt pool threads avoid excessive virtual-memory reservations. Allocation failures return an unavailable preview.
- Audio/video: one concurrent worker, 1-GiB total address space (including mapped codec libraries), 30 CPU seconds, 60 wall seconds, 512-MiB input and 128-MiB output. FFmpeg uses one glibc arena and a 64-MiB per-allocation limit; that per-allocation setting does not replace the total process cap. No duration-based truncation: a worker killed by a limit fails the entire preview. Source container/protocol allowlists exclude network and playlist inputs. Video is regenerated at no more than 1280×720 and 24 fps; audio is 48-kHz stereo. Original files remain unchanged for saving/opening explicitly.
- Media previews use private anonymous memory files, capped at 128 MiB total retained output. They disappear on source replacement/destruction or process exit; no decoded disk cache is created.
- Workers disable core dumps, set no-new-privileges and die with their parent. Arguments contain no source filenames; requests use bounded stdin. Decoder diagnostics are discarded rather than copied to UI or logs. A missing compiler/worker or missing FFmpeg fails closed.

This is a resource boundary, not a general-purpose sandbox or a guarantee that
codecs have no vulnerabilities. Explicitly opening the original in another
application transfers decoding to that application. Future decoder/library
upgrades still require review and the regression suite.

## The terminal client

The terminal client decodes no image itself. It runs the same image worker
the desktop builds, found through the helper's `prepare-inputs` and accepted
only where the build cache keeps it: inside `$XDG_CACHE_HOME/omawhatsapp-inputs`
(or `~/.cache/omawhatsapp-inputs`), with every directory on the way and the
worker itself owned by you, writable by no one else, and no symbolic links.
The worker must be executable. Anything else leaves pictures as text cards.

- The worker is started without a shell, with no arguments and only
  `PATH=/usr/bin:/bin` and `MALLOC_ARENA_MAX=1` in its environment. The
  request (path, edge and frame) goes over stdin; its stderr is discarded.
- Only absolute paths of at most 4,096 characters, with no control characters
  and no `.`, `..` or empty segments, are sent. A path is judged exactly as the
  helper reported it, before any text cleaning, so a refused path is never
  turned into a different one that exists. A contact picture must be one of
  the helper's own `avatars/<sha256>.jpg|png|webp` files.
- Paths are checked as text, not resolved: a symbolic link inside the media
  store is followed by the worker when it opens the file. The paths come only
  from the helper's local store, never from message text, and whatever the
  link names is still decoded in the limited worker and returned only as
  bounded raw pixels, so a link cannot make the terminal read more than one
  capped picture or show anything but pixels.
- Videos and GIFs are not sent to the image worker, which reads pictures:
  they draw as a dark tile with ▶ and their length, and play in OmaWhatsApp.
- The reply's header must be valid JSON within 512 bytes, with whole-number
  width and height from 1 to the requested edge (at most 1,024). Exactly
  width × height × 4 bytes must follow, and no more than 4 MiB + 512 bytes in
  all. A seven-second deadline ends in `SIGKILL`.
- At most two workers run at once. Up to 128 requests wait, newest first, and
  expire after ten seconds. Opening another chat drops the old chat's
  waiting and running requests. Every failure is silent and shows an
  unavailable tile.
- Decoded pixels are kept in memory only: at most 32 MiB for bubbles and
  avatars, and 16 MiB for the viewer (8 MiB of pictures at the screen's size
  and 8 MiB of the decoded originals they are scaled from). Nothing decoded is
  written to disk. A picture sent to a Kitty-graphics terminal is raw RGBA,
  never the original file, and every picture sent is deleted from the
  terminal's memory when pictures are turned off, when the client steps aside
  for an account link and when it quits.

## Developer verification

Run `./scripts/test`. Where Node.js 24 is installed it also runs the terminal
suite, including `tui/tests/core/worker.test.ts`, which drives the real
built image worker with hostile synthetic files and a FIFO and checks each
one is refused or bounded. All hostile fixtures are generated locally from synthetic
bytes and run only in offscreen/disposable test processes. Never reproduce a
metadata bomb by opening it in the live shared shell with ordinary Image.
`tests/png_metadata_probe.cpp` is the intentionally unguarded comparison probe;
it sets resource limits before constructing Qt and is never installed.
