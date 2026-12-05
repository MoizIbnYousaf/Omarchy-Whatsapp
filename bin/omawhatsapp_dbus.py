"""A minimal session-bus client for desktop notifications, standard library only.

Opt-in notification content (a sender, or a preview) must never cross the
process list: notify-send, gdbus and busctl all take it as arguments. This
speaks the D-Bus wire protocol directly over the session bus's Unix socket,
just enough to call org.freedesktop.Notifications.Notify and wait for the
popup's action. Every step is bounded in size and time; any failure raises
BusError and the caller falls back to a generic popup.
"""

from __future__ import annotations

import os
import socket
import struct
import time
from typing import Any

NOTIFICATIONS = "org.freedesktop.Notifications"
NOTIFICATIONS_PATH = "/org/freedesktop/Notifications"
BUS = "org.freedesktop.DBus"
BUS_PATH = "/org/freedesktop/DBus"
MAX_MESSAGE = 64 * 1024
MAX_AUTH_LINE = 512
METHOD_CALL, METHOD_RETURN, ERROR, SIGNAL = 1, 2, 3, 4
NO_REPLY_EXPECTED = 0x1
FIELD_CODES = {"path": 1, "interface": 2, "member": 3, "error_name": 4,
               "reply_serial": 5, "destination": 6, "sender": 7, "signature": 8}
FIELD_TYPES = {1: "o", 2: "s", 3: "s", 4: "s", 5: "u", 6: "s", 7: "s", 8: "g"}
FIELD_NAMES = {code: name for name, code in FIELD_CODES.items()}
ALIGN = {"y": 1, "b": 4, "i": 4, "u": 4, "s": 4, "o": 4, "g": 1, "a": 4, "v": 1,
         "(": 8, "{": 8}


class BusError(Exception):
    """The bus could not be reached or did not answer as expected."""


class ErrorReply(BusError):
    """The called service answered with an error."""


class Unanswered(BusError):
    """A call went out but its reply did not arrive: it may still take effect."""


def session_address(environ: dict[str, str] | None = None) -> tuple[int, str | bytes]:
    """The session bus socket; only local Unix sockets, never TCP."""
    env = os.environ if environ is None else environ
    for entry in str(env.get("DBUS_SESSION_BUS_ADDRESS") or "").split(";"):
        transport, _, options = entry.partition(":")
        if transport != "unix":
            continue
        values = dict(part.split("=", 1) for part in options.split(",") if "=" in part)
        if values.get("path", "").startswith("/"):
            return socket.AF_UNIX, values["path"]
        if values.get("abstract"):
            return socket.AF_UNIX, b"\0" + values["abstract"].encode()
    runtime = str(env.get("XDG_RUNTIME_DIR") or "")
    if runtime.startswith("/"):
        return socket.AF_UNIX, os.path.join(runtime, "bus")
    raise BusError("no local session bus")


# ------------------------------------------------------------------ marshal

def _pad(buffer: bytearray, alignment: int) -> None:
    buffer.extend(b"\0" * (-len(buffer) % alignment))


def _split_types(signature: str) -> list[str]:
    """Complete types of a signature, e.g. 'sa{sv}i' -> ['s', 'a{sv}', 'i']."""
    types, index = [], 0
    while index < len(signature):
        end = index
        while signature[end] == "a":
            end += 1
        if signature[end] in "({":
            depth = 0
            while True:
                depth += signature[end] in "({"
                depth -= signature[end] in ")}"
                end += 1
                if depth == 0:
                    break
        else:
            end += 1
        types.append(signature[index:end])
        index = end
    return types


def _variant_signature(value: Any) -> str:
    if isinstance(value, bool):
        return "b"
    if isinstance(value, Byte):
        return "y"
    if isinstance(value, int):
        return "i"
    if isinstance(value, str):
        return "s"
    raise BusError("unsupported variant")


class Byte(int):
    """An int marshalled as a D-Bus byte (y), e.g. the urgency hint."""


def _marshal(buffer: bytearray, kind: str, value: Any) -> None:
    code = kind[0]
    _pad(buffer, ALIGN[code])
    if code == "y":
        buffer.append(int(value) & 0xFF)
    elif code == "b":
        buffer += struct.pack("<I", 1 if value else 0)
    elif code == "i":
        buffer += struct.pack("<i", int(value))
    elif code == "u":
        buffer += struct.pack("<I", int(value))
    elif code in "so":
        data = str(value).encode("utf-8")
        buffer += struct.pack("<I", len(data)) + data + b"\0"
    elif code == "g":
        data = str(value).encode("ascii")
        buffer += bytes([len(data)]) + data + b"\0"
    elif code == "v":
        signature = value[0]
        _marshal(buffer, "g", signature)
        _marshal(buffer, signature, value[1])
    elif code == "a":
        element = kind[1:]
        length_at = len(buffer)
        buffer += b"\0\0\0\0"
        _pad(buffer, ALIGN[element[0]])
        start = len(buffer)
        items = value.items() if element[0] == "{" else value
        for item in items:
            _marshal(buffer, element, item)
        struct.pack_into("<I", buffer, length_at, len(buffer) - start)
    elif code in "({":
        for part, item in zip(_split_types(kind[1:-1]), value):
            _marshal(buffer, part, item)
    else:
        raise BusError("unsupported type")


class _Reader:
    def __init__(self, data: bytes) -> None:
        self.data, self.offset = data, 0

    def take(self, size: int) -> bytes:
        if self.offset + size > len(self.data):
            raise BusError("truncated message")
        chunk = self.data[self.offset:self.offset + size]
        self.offset += size
        return chunk

    def align(self, alignment: int) -> None:
        self.offset += -self.offset % alignment

    def read(self, kind: str) -> Any:
        code = kind[0]
        self.align(ALIGN[code])
        if code == "y":
            return self.take(1)[0]
        if code in "bu":
            value = struct.unpack("<I", self.take(4))[0]
            return bool(value) if code == "b" else value
        if code == "i":
            return struct.unpack("<i", self.take(4))[0]
        if code in "so":
            size = struct.unpack("<I", self.take(4))[0]
            text = self.take(size).decode("utf-8", errors="replace")
            self.take(1)
            return text
        if code == "g":
            size = self.take(1)[0]
            text = self.take(size).decode("ascii", errors="replace")
            self.take(1)
            return text
        if code == "v":
            return self.read(self.read("g"))
        if code == "a":
            size = struct.unpack("<I", self.take(4))[0]
            element = kind[1:]
            self.align(ALIGN[element[0]])
            end = self.offset + size
            if end > len(self.data):
                raise BusError("truncated array")
            items = []
            while self.offset < end:
                items.append(self.read(element))
            return dict(items) if element[0] == "{" else items
        if code in "({":
            return tuple(self.read(part) for part in _split_types(kind[1:-1]))
        raise BusError("unsupported type")


def encode_message(kind: int, serial: int, fields: dict[str, Any],
                   signature: str = "", body: tuple = (), flags: int = 0) -> bytes:
    payload = bytearray()
    for part, value in zip(_split_types(signature), body):
        _marshal(payload, part, value)
    if signature:
        fields = dict(fields, signature=signature)
    header = bytearray(b"l" + bytes([kind, flags, 1]))
    header += struct.pack("<II", len(payload), serial)
    entries = [(FIELD_CODES[name], (FIELD_TYPES[FIELD_CODES[name]], value))
               for name, value in fields.items()]
    _marshal(header, "a(yv)", entries)
    _pad(header, 8)
    message = bytes(header + payload)
    if len(message) > MAX_MESSAGE:
        raise BusError("message too large")
    return message


def decode_message(data: bytes) -> dict[str, Any]:
    if data[:1] != b"l":
        raise BusError("only little-endian messages are read")
    reader = _Reader(data)
    reader.take(1)
    kind, flags, _version = reader.take(3)
    body_length, serial = struct.unpack("<II", reader.take(8))
    fields = {FIELD_NAMES.get(code, str(code)): value
              for code, value in reader.read("a(yv)")}
    reader.align(8)
    body_reader = _Reader(reader.take(body_length))
    signature = str(fields.get("signature") or "")
    body = tuple(body_reader.read(part) for part in _split_types(signature))
    return {"type": kind, "flags": flags, "serial": serial, "fields": fields, "body": body}


def message_length(prefix: bytes) -> int:
    """Total size of a message from its first 16 bytes."""
    if prefix[:1] != b"l":
        raise BusError("only little-endian messages are read")
    body_length, _serial, fields_length = struct.unpack("<III", prefix[4:16])
    header = 16 + fields_length
    return header + (-header % 8) + body_length


# ------------------------------------------------------------------ client

class Connection:
    def __init__(self, address: tuple[int, str | bytes] | None = None,
                 timeout: float = 2.0) -> None:
        family, path = address or session_address()
        self.timeout = timeout
        self.serial = 0
        self.buffer = b""
        self.queue: list[dict[str, Any]] = []
        # The unique name that owned the Notifications service when a popup
        # was shown; only its signals are about that popup.
        self.notifications_owner = ""
        self.sock = socket.socket(family, socket.SOCK_STREAM | socket.SOCK_CLOEXEC)
        self.sock.settimeout(timeout)
        try:
            self.sock.connect(path)
            self._authenticate()
            self.unique_name = str(self.call(BUS, BUS_PATH, BUS, "Hello")[0])
        except (OSError, ValueError, struct.error) as error:
            self.close()
            raise BusError(str(error)) from error
        except BusError:
            self.close()
            raise

    def close(self) -> None:
        try:
            self.sock.close()
        except OSError:
            pass

    def __enter__(self) -> "Connection":
        return self

    def __exit__(self, *_: Any) -> None:
        self.close()

    def _authenticate(self) -> None:
        uid = str(os.getuid()).encode().hex().encode()
        self.sock.sendall(b"\0AUTH EXTERNAL " + uid + b"\r\n")
        line = b""
        while not line.endswith(b"\r\n"):
            chunk = self.sock.recv(64)
            if not chunk or len(line) > MAX_AUTH_LINE:
                raise BusError("authentication failed")
            line += chunk
        if not line.startswith(b"OK "):
            raise BusError("authentication rejected")
        self.sock.sendall(b"BEGIN\r\n")

    def send(self, kind: int, fields: dict[str, Any], signature: str = "",
             body: tuple = (), flags: int = 0) -> int:
        self.serial += 1
        self.sock.sendall(encode_message(kind, self.serial, fields, signature, body, flags))
        return self.serial

    def _read(self, size: int, deadline: float) -> None:
        while len(self.buffer) < size:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise BusError("timed out")
            self.sock.settimeout(min(remaining, self.timeout))
            try:
                chunk = self.sock.recv(min(65536, size - len(self.buffer)))
            except socket.timeout as error:
                if time.monotonic() >= deadline:
                    raise BusError("timed out") from error
                continue
            if not chunk:
                raise BusError("the bus closed the connection")
            self.buffer += chunk

    def receive(self, deadline: float) -> dict[str, Any]:
        if self.queue:
            return self.queue.pop(0)
        self._read(16, deadline)
        size = message_length(self.buffer[:16])
        if size > MAX_MESSAGE:
            raise BusError("message too large")
        self._read(size, deadline)
        data, self.buffer = self.buffer[:size], self.buffer[size:]
        return decode_message(data)

    def call(self, destination: str, path: str, interface: str, member: str,
             signature: str = "", body: tuple = ()) -> tuple:
        serial = self.send(METHOD_CALL, {"path": path, "interface": interface,
                                         "member": member, "destination": destination},
                           signature, body)
        return self.reply(serial)

    def reply(self, serial: int) -> tuple:
        """The body of the reply to a sent call; ErrorReply if it failed."""
        deadline = time.monotonic() + self.timeout
        held: list[dict[str, Any]] = []
        try:
            while True:
                message = self.receive(deadline)
                if message["fields"].get("reply_serial") == serial:
                    if message["type"] == ERROR:
                        raise ErrorReply(str(message["fields"].get("error_name") or "error"))
                    return message["body"]
                if message["type"] == SIGNAL and len(held) < 32:
                    held.append(message)
        finally:
            self.queue.extend(held)


def name_owner(connection: Connection, name: str) -> str:
    """The unique name that currently owns a well-known bus name."""
    reply = connection.call(BUS, BUS_PATH, BUS, "GetNameOwner", "s", (name,))
    owner = str(reply[0]) if reply else ""
    if not owner.startswith(":"):
        raise BusError("the name has no owner")
    return owner


def _watch_notifications(connection: Connection, owner: str) -> None:
    # Only the service's own signals: any other client on the bus can emit
    # an ActionInvoked with a guessed popup id.
    connection.call(BUS, BUS_PATH, BUS, "AddMatch", "s", (
        f"type='signal',sender='{owner}',interface='{NOTIFICATIONS}',"
        f"path='{NOTIFICATIONS_PATH}'",))
    connection.notifications_owner = owner


def notify(connection: Connection, summary: str, body: str, *, app_name: str,
           icon: str, replaces_id: int = 0, actions: list[str] | None = None,
           hints: dict[str, Any] | None = None, expire_ms: int = -1) -> int:
    """Show one popup; returns its id. Signals for it are matched first.

    Once Notify has been written, a failure other than an error reply raises
    Unanswered: the service may still show the popup, so the caller must not
    show another.
    """
    connection.notifications_owner = ""
    try:
        owner = name_owner(connection, NOTIFICATIONS)
    except ErrorReply:
        owner = ""  # not running yet; the Notify call below starts it
    if owner:
        _watch_notifications(connection, owner)
    variants = {key: (_variant_signature(value), value) for key, value in (hints or {}).items()}
    serial = connection.send(METHOD_CALL, {
        "path": NOTIFICATIONS_PATH, "interface": NOTIFICATIONS, "member": "Notify",
        "destination": NOTIFICATIONS}, "susssasa{sv}i", (
            app_name, replaces_id, icon, summary, body, list(actions or []), variants, expire_ms))
    try:
        reply = connection.reply(serial)
    except ErrorReply:
        raise
    except (BusError, OSError, ValueError, struct.error) as error:
        raise Unanswered(str(error)) from error
    if not reply or not isinstance(reply[0], int) or reply[0] <= 0:
        raise BusError("the notification service gave no id")
    if not owner:
        try:
            _watch_notifications(connection, name_owner(connection, NOTIFICATIONS))
        except (BusError, OSError, ValueError, struct.error):
            pass  # shown, but its clicks cannot be told apart from forgeries
    return int(reply[0])


def wait_for_action(connection: Connection, popup: int, deadline: float) -> str:
    """The action the user chose on a popup, or '' once it closes or time runs out.

    Only signals sent by the service that showed the popup count.
    """
    owner = connection.notifications_owner
    if not owner:
        return ""
    while True:
        try:
            message = connection.receive(deadline)
        except (BusError, OSError, ValueError, struct.error):
            return ""
        if message["type"] != SIGNAL or message["fields"].get("interface") != NOTIFICATIONS:
            continue
        if message["fields"].get("sender") != owner:
            continue
        member = message["fields"].get("member")
        body = message["body"]
        if not body or body[0] != popup:
            continue
        if member == "ActionInvoked" and len(body) > 1:
            return str(body[1])[:64]
        if member == "NotificationClosed":
            return ""
