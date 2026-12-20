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
[`vercel-labs/tui`](https://github.com/vercel-labs/tui) 0.5.0 and can be
compiled to a native binary with [scriptc](https://scriptc.dev) 0.5.2 (with
`@scriptc/types` 0.5.2 for type checking). All three are available under the
Apache License 2.0. They are installed by `npm ci` from the committed
`tui/package-lock.json` into a private cache outside the package, never
vendored; their licence and notices are reproduced in
[`tui/THIRD-PARTY-NOTICES.txt`](tui/THIRD-PARTY-NOTICES.txt).

## Chromium

`plugins/omawhatsapp/momentum/Fling.js` ports the touchpad fling curve,
release velocity and repeat-flick boost from
[Chromium](https://chromium.googlesource.com/chromium/src/), under this license:

> Copyright 2015 The Chromium Authors
>
> Redistribution and use in source and binary forms, with or without
> modification, are permitted provided that the following conditions are
> met:
>
> * Redistributions of source code must retain the above copyright
>   notice, this list of conditions and the following disclaimer.
> * Redistributions in binary form must reproduce the above
>   copyright notice, this list of conditions and the following disclaimer
>   in the documentation and/or other materials provided with the
>   distribution.
> * Neither the name of Google LLC nor the names of its
>   contributors may be used to endorse or promote products derived from
>   this software without specific prior written permission.
>
> THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
> "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
> LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
> A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
> OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
> SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
> LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
> DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
> THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
> (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
> OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
