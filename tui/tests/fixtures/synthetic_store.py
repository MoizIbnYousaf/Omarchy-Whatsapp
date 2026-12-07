#!/usr/bin/env python3
"""A synthetic WhatsApp store for cross-stack tests: the real helper reads it, the terminal and
the desktop are fed what the helper answers. Every name, number and text is made up.

  synthetic_store.py build ROOT          writes ROOT/wacli/wacli.db and ROOT/wacli-bin, prints a summary
  synthetic_store.py add ROOT JID ID TS TEXT   one more incoming message, as wacli's sync writes it

The summary (JSON) names each chat's newest message, which both clients must show last-at-bottom.
"""
import json
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

# The same tables the helper's backend tests use: the helper reads nothing else for chats and messages.
SCHEMA = """
CREATE TABLE chats (
  jid TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT, last_message_ts INTEGER,
  archived INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0,
  muted_until INTEGER NOT NULL DEFAULT 0, unread INTEGER NOT NULL DEFAULT 0,
  unread_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE groups (
  jid TEXT PRIMARY KEY, name TEXT, owner_jid TEXT, created_ts INTEGER,
  is_parent INTEGER NOT NULL DEFAULT 0, linked_parent_jid TEXT,
  left_at INTEGER, updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE group_participants (
  group_jid TEXT NOT NULL, user_jid TEXT NOT NULL, role TEXT, updated_at INTEGER,
  PRIMARY KEY (group_jid, user_jid)
);
CREATE TABLE contacts (
  jid TEXT PRIMARY KEY, phone TEXT, push_name TEXT, full_name TEXT,
  first_name TEXT, business_name TEXT, system_name TEXT, updated_at INTEGER
);
CREATE TABLE contact_aliases (
  jid TEXT PRIMARY KEY, alias TEXT NOT NULL, notes TEXT, updated_at INTEGER NOT NULL
);
CREATE TABLE messages (
  rowid INTEGER PRIMARY KEY AUTOINCREMENT, chat_jid TEXT NOT NULL, chat_name TEXT,
  msg_id TEXT NOT NULL, sender_jid TEXT, sender_name TEXT, ts INTEGER NOT NULL,
  from_me INTEGER NOT NULL, text TEXT, display_text TEXT, quoted_msg_id TEXT,
  quoted_sender_jid TEXT, is_forwarded INTEGER NOT NULL DEFAULT 0,
  forwarding_score INTEGER NOT NULL DEFAULT 0, reaction_to_id TEXT,
  reaction_emoji TEXT, media_type TEXT, media_caption TEXT, filename TEXT,
  mime_type TEXT, direct_path TEXT, media_key BLOB, file_sha256 BLOB,
  file_enc_sha256 BLOB, file_length INTEGER, local_path TEXT, downloaded_at INTEGER,
  media_unavailable_at INTEGER, revoked INTEGER NOT NULL DEFAULT 0,
  deleted_for_me INTEGER NOT NULL DEFAULT 0, deleted_at INTEGER,
  deletion_reason TEXT, payload_purged_at INTEGER, edited INTEGER NOT NULL DEFAULT 0,
  edited_ts INTEGER NOT NULL DEFAULT 0, buttons TEXT,
  UNIQUE(chat_jid, msg_id)
);
CREATE TABLE starred (
  chat_jid TEXT NOT NULL, msg_id TEXT NOT NULL, sender_jid TEXT,
  from_me INTEGER NOT NULL DEFAULT 0, starred_at INTEGER NOT NULL,
  PRIMARY KEY (chat_jid, msg_id)
);
CREATE TABLE message_locations (
  chat_jid TEXT NOT NULL, msg_id TEXT NOT NULL, latitude REAL,
  longitude REAL, name TEXT, address TEXT, is_live INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (chat_jid, msg_id)
);
"""

# Fixed, well in the past, so no clock decides the result. One day apart per span below.
BASE = 1_700_000_000
DAY = 86_400
STUDIO = "studio@g.us"
ALEX = "alex@s.whatsapp.net"
QUIET = "quiet@s.whatsapp.net"
# More than one page (the terminal asks 160, the desktop 240), across three days.
STUDIO_COUNT = 260


def fake_wacli(path: Path) -> None:
    path.write_text("#!/bin/sh\nif [ \"$1\" = \"--private-args-version\" ]; then "
                    "echo '{\"protocol\":1,\"max_bytes\":65536}'; fi\nexit 0\n", encoding="utf-8")
    path.chmod(0o700)


def build(root: Path) -> dict:
    store = root / "wacli"
    store.mkdir(parents=True, exist_ok=True)
    fake_wacli(root / "wacli-bin")
    rows = []
    # Studio: three days of talk, oldest first in time; ids count up with time.
    for index in range(STUDIO_COUNT):
        ts = BASE + index * (3 * DAY // STUDIO_COUNT)
        mine = index % 3 == 0
        text = "oldest in studio" if index == 0 else "newest in studio" if index == STUDIO_COUNT - 1 else f"studio note {index}"
        rows.append((STUDIO, "Studio", f"s{index:04d}", "" if mine else "riya@s.whatsapp.net",
                     "" if mine else "Riya", ts, 1 if mine else 0, text))
    # Two messages in the same second: the later row is newer (rowid breaks the tie).
    tie = BASE + 3 * DAY + 60
    rows.append((ALEX, "Alex", "a0001", ALEX, "Alex", BASE + DAY, 0, "hello from yesterday"))
    rows.append((ALEX, "Alex", "a0002", "", "", tie, 1, "same second, first"))
    rows.append((ALEX, "Alex", "a0003", ALEX, "Alex", tie, 0, "same second, second"))
    rows.append((QUIET, "Quiet", "q0001", QUIET, "Quiet", BASE - 7 * DAY, 0, "a week ago"))
    with closing(sqlite3.connect(store / "wacli.db")) as connection, connection:
        connection.executescript(SCHEMA)
        connection.executemany(
            "INSERT INTO messages (chat_jid, chat_name, msg_id, sender_jid, sender_name, ts, from_me, text)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?)", rows)
        chats = [(STUDIO, "group", "Studio"), (ALEX, "dm", "Alex"), (QUIET, "dm", "Quiet")]
        for jid, kind, name in chats:
            newest = connection.execute("SELECT MAX(ts) FROM messages WHERE chat_jid = ?", (jid,)).fetchone()[0]
            connection.execute("INSERT INTO chats (jid, kind, name, last_message_ts) VALUES (?, ?, ?, ?)",
                               (jid, kind, name, newest))
        connection.execute("INSERT INTO groups (jid, name, created_ts) VALUES (?, ?, ?)", (STUDIO, "Studio", BASE))
        connection.executemany("INSERT INTO contacts (jid, phone, full_name) VALUES (?, ?, ?)",
                               [(ALEX, "15550100", "Alex"), ("riya@s.whatsapp.net", "15550101", "Riya"),
                                (QUIET, "15550102", "Quiet")])
    return summary(root)


def summary(root: Path) -> dict:
    with closing(sqlite3.connect(root / "wacli" / "wacli.db")) as connection:
        newest = {}
        for (jid,) in connection.execute("SELECT jid FROM chats"):
            row = connection.execute(
                "SELECT msg_id, ts, text FROM messages WHERE chat_jid = ? ORDER BY ts DESC, rowid DESC LIMIT 1",
                (jid,)).fetchone()
            oldest = connection.execute(
                "SELECT msg_id FROM messages WHERE chat_jid = ? ORDER BY ts ASC, rowid ASC LIMIT 1", (jid,)).fetchone()
            count = connection.execute("SELECT COUNT(*) FROM messages WHERE chat_jid = ?", (jid,)).fetchone()[0]
            newest[jid] = {"newest_id": row[0], "newest_ts": row[1], "newest_text": row[2],
                           "oldest_id": oldest[0], "count": count}
    return {"store": str(root / "wacli"), "wacli": str(root / "wacli-bin"), "chats": newest}


def add(root: Path, jid: str, message_id: str, ts: int, text: str) -> dict:
    """One more incoming message and the chat's new time, in one transaction, as a sync would."""
    with closing(sqlite3.connect(root / "wacli" / "wacli.db")) as connection, connection:
        connection.execute(
            "INSERT INTO messages (chat_jid, msg_id, sender_jid, sender_name, ts, from_me, text)"
            " VALUES (?, ?, ?, ?, ?, 0, ?)", (jid, message_id, jid, "Synthetic", ts, text))
        connection.execute("UPDATE chats SET last_message_ts = MAX(COALESCE(last_message_ts, 0), ?),"
                           " unread_count = unread_count + 1 WHERE jid = ?", (ts, jid))
    return summary(root)


def main(argv: list[str]) -> int:
    if len(argv) >= 2 and argv[0] == "build":
        result = build(Path(argv[1]))
    elif len(argv) == 6 and argv[0] == "add":
        result = add(Path(argv[1]), argv[2], argv[3], int(argv[4]), argv[5])
    else:
        print(__doc__, file=sys.stderr)
        return 2
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
