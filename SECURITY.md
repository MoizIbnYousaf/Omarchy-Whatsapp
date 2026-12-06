# Security and privacy

OmaWhatsApp handles a private local message mirror. Please do not include a
WhatsApp session, database, JID, phone number, message content, media file, or
real conversation screenshot in an issue, pull request, or reproduction.

Report a vulnerability with GitHub's private vulnerability reporting when it
is available for this repository. Otherwise, contact the maintainer privately
and share the smallest synthetic reproduction possible.

The app lock is a privacy screen for the app, the bar dropdown and the
terminal client, not a security boundary: anyone using your session can read
the local mirror and run the helper, the MCP server or the agent skill. A
bypass of the screen itself (seeing or opening a chat while it shows, in the
app, the dropdown or the terminal client) is a bug worth reporting; reading
the mirror from the same account is not. See
[docs/PRIVACY.md](docs/PRIVACY.md#app-lock).

Supported releases receive fixes on the latest `main` branch. The security
model and local data boundaries are documented in
[docs/PRIVACY.md](docs/PRIVACY.md) and
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
