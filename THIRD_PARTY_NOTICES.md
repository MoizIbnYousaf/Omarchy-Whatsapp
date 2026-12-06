# Third-party notices

## Omamail

The original resident-service, full-window, and bar ownership model was
informed by [Omamail](https://github.com/huacnlee/omamail).

Copyright © 2026 Jason Lee. Omamail is available under the MIT License in its
upstream repository. OmaWhatsApp does not vendor Omamail source or
assets.

## wacli

WhatsApp linking, synchronization, messaging, and media transfer are provided
through the public [`openclaw/wacli`](https://github.com/openclaw/wacli) CLI.
OmaWhatsApp ships reviewable patches (`dependencies/*.patch`) that are applied
to pinned upstream source and built locally under upstream's MIT License. One is
an exact backport of an upstream commit, credited to its authors in
`dependencies/README.md`. No wacli source or binary is vendored.

## Omasnap

[`tobi/omasnap`](https://github.com/tobi/omasnap) is an optional external image
annotation integration. OmaWhatsApp does not vendor Omasnap source or
assets.

## Terminal client

The optional terminal client runs on
[`vercel-labs/tui`](https://github.com/vercel-labs/tui) 0.2.1 and can be
compiled to a native binary with [scriptc](https://scriptc.dev) 0.5.0 (with
`@scriptc/types` 0.5.0 for type checking). All three are available under the
Apache License 2.0. They are installed by `npm ci` from the committed
`tui/package-lock.json` into a private cache outside the package, never
vendored; their licence and notices are reproduced in
[`tui/THIRD-PARTY-NOTICES.txt`](tui/THIRD-PARTY-NOTICES.txt).
