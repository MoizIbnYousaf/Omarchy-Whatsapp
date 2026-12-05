"""The stdlib session-bus client that shows opt-in notification content.

A fake Notifications service speaks the wire protocol on a private socket,
so no desktop popup ever appears; when dbus-run-session exists, the same
client also runs against a real, private bus daemon.
"""
from __future__ import annotations

import os
from pathlib import Path
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import textwrap
import threading
import time
import unittest

BIN = Path(__file__).resolve().parents[1] / "bin"
sys.path.insert(0, str(BIN))
import omawhatsapp_dbus as bus  # noqa: E402


class FakeNotifications(threading.Thread):
    """Answers Hello, AddMatch and Notify, then emits the given signals."""

    OWNER = ":1.5"

    def __init__(self, path: str, signals: list[tuple] | None = None,
                 silent: bool = False, oversize: bool = False,
                 notify_delay: float = 0.0, owner: str | None = OWNER,
                 notify_error: str = "") -> None:
        super().__init__(daemon=True)
        # Each signal is (member, signature, body) or (member, signature,
        # body, sender); the default sender owns the Notifications name.
        self.notify_delay = notify_delay
        self.owner = owner
        self.notify_error = notify_error
        self.server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.server.bind(path)
        self.server.listen(1)
        self.signals = signals or []
        self.silent = silent
        self.oversize = oversize
        self.calls: list[dict] = []
        self.auth = b""

    def run(self) -> None:
        with self.server:
            connection, _ = self.server.accept()
        with connection:
            data = b""
            while b"\r\n" not in data:
                data += connection.recv(256)
            self.auth, data = data.split(b"\r\n", 1)
            connection.sendall(b"OK 0123456789abcdef0123456789abcdef\r\n")
            while not data.startswith(b"BEGIN\r\n"):
                data += connection.recv(256)
            data = data[len(b"BEGIN\r\n"):]
            serial = 100
            while True:
                while len(data) < 16:
                    chunk = connection.recv(4096)
                    if not chunk:
                        return
                    data += chunk
                size = bus.message_length(data[:16])
                while len(data) < size:
                    data += connection.recv(4096)
                message, data = bus.decode_message(data[:size]), data[size:]
                self.calls.append(message)
                if self.silent:
                    continue
                member = message["fields"].get("member")
                serial += 1
                if self.oversize:
                    connection.sendall(b"l\x02\x00\x01" + struct.pack("<III", 10 ** 7, serial, 0))
                    continue
                reply = {"reply_serial": message["serial"], "destination": ":1.9"}
                if member == "Hello":
                    connection.sendall(bus.encode_message(bus.METHOD_RETURN, serial, reply,
                                                          "s", (":1.9",)))
                elif member == "GetNameOwner":
                    if self.owner:
                        connection.sendall(bus.encode_message(bus.METHOD_RETURN, serial, reply,
                                                              "s", (self.owner,)))
                    else:
                        connection.sendall(bus.encode_message(bus.ERROR, serial, dict(
                            reply, error_name="org.freedesktop.DBus.Error.NameHasNoOwner")))
                elif member == "Notify":
                    time.sleep(self.notify_delay)
                    if self.notify_error:
                        connection.sendall(bus.encode_message(bus.ERROR, serial, dict(
                            reply, error_name=self.notify_error)))
                        continue
                    connection.sendall(bus.encode_message(bus.METHOD_RETURN, serial, reply,
                                                          "u", (77,)))
                    self.owner = self.owner or self.OWNER  # started by the call
                    for name, signature, body, *sender in self.signals:
                        serial += 1
                        connection.sendall(bus.encode_message(bus.SIGNAL, serial, {
                            "path": bus.NOTIFICATIONS_PATH, "interface": bus.NOTIFICATIONS,
                            "member": name, "sender": sender[0] if sender else self.owner},
                            signature, body))
                else:
                    connection.sendall(bus.encode_message(bus.METHOD_RETURN, serial, reply))


class NotificationBusTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.path = os.path.join(self.temporary.name, "bus")

    def serve(self, **options) -> FakeNotifications:
        server = FakeNotifications(self.path, **options)
        server.start()
        return server

    def test_only_local_unix_sockets_are_used(self) -> None:
        self.assertEqual(bus.session_address({"DBUS_SESSION_BUS_ADDRESS": "unix:path=/run/u/bus"}),
                         (socket.AF_UNIX, "/run/u/bus"))
        self.assertEqual(bus.session_address({"DBUS_SESSION_BUS_ADDRESS": "unix:abstract=/tmp/x,guid=1"}),
                         (socket.AF_UNIX, b"\0/tmp/x"))
        self.assertEqual(bus.session_address({"DBUS_SESSION_BUS_ADDRESS": "tcp:host=example,port=1",
                                              "XDG_RUNTIME_DIR": "/run/user/7"}),
                         (socket.AF_UNIX, "/run/user/7/bus"))
        with self.assertRaises(bus.BusError):
            bus.session_address({"DBUS_SESSION_BUS_ADDRESS": "tcp:host=example,port=1"})

    def test_messages_round_trip_through_the_codec(self) -> None:
        body = ("OmaWhatsApp", 5, "whatsapp", "Désign · 2 new", "Sam: 👋", ["default", "Open chat"],
                {"transient": ("b", True), "urgency": ("y", 1), "category": ("s", "im.received")},
                8000)
        data = bus.encode_message(bus.METHOD_CALL, 3, {"path": "/x", "member": "Notify"},
                                  "susssasa{sv}i", body)
        self.assertEqual(len(data), bus.message_length(data[:16]))
        message = bus.decode_message(data)
        self.assertEqual(message["serial"], 3)
        self.assertEqual(message["fields"]["member"], "Notify")
        self.assertEqual(message["body"][:6], body[:6])
        self.assertEqual(message["body"][6], {"transient": True, "urgency": 1,
                                              "category": "im.received"})
        self.assertEqual(message["body"][7], 8000)

    def test_a_popup_is_shown_transient_and_its_click_is_reported(self) -> None:
        server = self.serve(signals=[
            ("NotificationClosed", "uu", (12, 1)),       # someone else's popup
            ("ActionInvoked", "us", (77, "default"))])
        with bus.Connection((socket.AF_UNIX, self.path), timeout=2) as connection:
            popup = bus.notify(connection, "Design team", "Sam: hello", app_name="OmaWhatsApp",
                               icon="whatsapp", replaces_id=5, actions=["default", "Open chat"],
                               hints={"transient": True, "urgency": bus.Byte(1),
                                      "category": "im.received"}, expire_ms=8000)
            self.assertEqual(popup, 77)
            self.assertEqual(bus.wait_for_action(connection, popup, time.monotonic() + 2),
                             "default")
        self.assertTrue(server.auth.startswith(b"\0AUTH EXTERNAL "))
        self.assertEqual(bytes.fromhex(server.auth.split()[-1].decode()).decode(), str(os.getuid()))
        members = [call["fields"].get("member") for call in server.calls]
        self.assertEqual(members, ["Hello", "GetNameOwner", "AddMatch", "Notify"],
                         "the match is in place before the popup can be clicked")
        self.assertIn(f"sender='{FakeNotifications.OWNER}'", server.calls[2]["body"][0])
        notify = server.calls[-1]
        self.assertEqual(notify["fields"]["destination"], bus.NOTIFICATIONS)
        self.assertEqual(notify["fields"]["signature"], "susssasa{sv}i")
        app, replaces, icon, summary, body, actions, hints, expire = notify["body"]
        self.assertEqual((app, replaces, icon, summary, body), ("OmaWhatsApp", 5, "whatsapp",
                                                                "Design team", "Sam: hello"))
        self.assertEqual(actions, ["default", "Open chat"])
        self.assertEqual(hints, {"transient": True, "urgency": 1, "category": "im.received"})
        self.assertEqual(expire, 8000)

    def test_a_closed_popup_reports_no_action(self) -> None:
        self.serve(signals=[("NotificationClosed", "uu", (77, 2))])
        with bus.Connection((socket.AF_UNIX, self.path), timeout=2) as connection:
            popup = bus.notify(connection, "S", "B", app_name="A", icon="i")
            self.assertEqual(bus.wait_for_action(connection, popup, time.monotonic() + 2), "")

    def test_a_click_forged_by_another_bus_client_is_ignored(self) -> None:
        self.serve(signals=[
            ("ActionInvoked", "us", (77, "default"), ":1.66"),     # not the service
            ("NotificationClosed", "uu", (77, 1), ":1.66"),
            ("ActionInvoked", "us", (77, "default"))])
        with bus.Connection((socket.AF_UNIX, self.path), timeout=2) as connection:
            popup = bus.notify(connection, "S", "B", app_name="A", icon="i",
                               actions=["default", "Open chat"])
            self.assertEqual(bus.wait_for_action(connection, popup, time.monotonic() + 2),
                             "default", "the service's own click still counts")
        os.unlink(self.path)
        self.serve(signals=[("ActionInvoked", "us", (77, "default"), ":1.66")])
        with bus.Connection((socket.AF_UNIX, self.path), timeout=2) as connection:
            popup = bus.notify(connection, "S", "B", app_name="A", icon="i")
            self.assertEqual(bus.wait_for_action(connection, popup, time.monotonic() + 0.5), "")

    def test_a_service_started_by_the_call_is_still_the_only_sender(self) -> None:
        server = self.serve(owner=None, signals=[
            ("ActionInvoked", "us", (77, "default"), ":1.66"),
            ("ActionInvoked", "us", (77, "default"))])
        with bus.Connection((socket.AF_UNIX, self.path), timeout=2) as connection:
            popup = bus.notify(connection, "S", "B", app_name="A", icon="i")
            self.assertEqual(connection.notifications_owner, FakeNotifications.OWNER)
            self.assertEqual(bus.wait_for_action(connection, popup, time.monotonic() + 2),
                             "default")
        members = [call["fields"].get("member") for call in server.calls]
        self.assertEqual(members, ["Hello", "GetNameOwner", "Notify", "GetNameOwner", "AddMatch"])

    def test_a_late_notify_reply_counts_as_shown_and_an_error_does_not(self) -> None:
        self.serve(notify_delay=0.8)
        with bus.Connection((socket.AF_UNIX, self.path), timeout=0.3) as connection:
            with self.assertRaises(bus.Unanswered):
                bus.notify(connection, "S", "B", app_name="A", icon="i")
        os.unlink(self.path)
        self.serve(notify_error="org.freedesktop.DBus.Error.ServiceUnknown")
        with bus.Connection((socket.AF_UNIX, self.path), timeout=2) as connection:
            with self.assertRaises(bus.BusError) as raised:
                bus.notify(connection, "S", "B", app_name="A", icon="i")
            self.assertNotIsInstance(raised.exception, bus.Unanswered)

    def test_silence_and_oversized_replies_fail_within_bounds(self) -> None:
        self.serve(silent=True)
        started = time.monotonic()
        with self.assertRaises(bus.BusError):
            bus.Connection((socket.AF_UNIX, self.path), timeout=0.3)
        self.assertLess(time.monotonic() - started, 3)
        os.unlink(self.path)
        self.serve(oversize=True)
        with self.assertRaisesRegex(bus.BusError, "too large"):
            bus.Connection((socket.AF_UNIX, self.path), timeout=1)
        with self.assertRaises(bus.BusError):
            bus.Connection((socket.AF_UNIX, os.path.join(self.temporary.name, "absent")))

    @unittest.skipUnless(shutil.which("dbus-run-session"), "dbus-run-session is not installed")
    def test_a_real_private_bus_accepts_the_messages(self) -> None:
        # A fake Notifications service on a private bus daemon: the daemon
        # validates every message this client marshals.
        script = textwrap.dedent(f"""
            import sys, threading, time
            sys.path.insert(0, {str(BIN)!r})
            import omawhatsapp_dbus as bus
            seen = {{}}
            ready = threading.Event()
            def service():
                c = bus.Connection(timeout=5)
                c.call(bus.BUS, bus.BUS_PATH, bus.BUS, "RequestName", "su", (bus.NOTIFICATIONS, 4))
                ready.set()
                deadline = time.monotonic() + 10
                while True:
                    m = c.receive(deadline)
                    if m["type"] == bus.METHOD_CALL and m["fields"].get("member") == "Notify":
                        seen["body"] = m["body"]
                        c.send(bus.METHOD_RETURN, {{"reply_serial": m["serial"],
                               "destination": m["fields"]["sender"]}}, "u", (42,))
                        c.send(bus.SIGNAL, {{"path": bus.NOTIFICATIONS_PATH,
                               "interface": bus.NOTIFICATIONS, "member": "ActionInvoked"}},
                               "us", (42, "default"))
                        return
            threading.Thread(target=service, daemon=True).start()
            ready.wait(5)
            with bus.Connection(timeout=5) as c:
                popup = bus.notify(c, "Design team", "Sam: <hi>", app_name="OmaWhatsApp",
                                   icon="whatsapp", actions=["default", "Open chat"],
                                   hints={{"transient": True, "urgency": bus.Byte(1)}})
                action = bus.wait_for_action(c, popup, time.monotonic() + 5)
            assert popup == 42 and action == "default", (popup, action)
            assert seen["body"][3:5] == ("Design team", "Sam: <hi>"), seen
            assert seen["body"][6] == {{"transient": True, "urgency": 1}}, seen
            print("ok")
        """)
        result = subprocess.run(["dbus-run-session", "--", sys.executable, "-B", "-c", script],
                                capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("ok", result.stdout)

    @unittest.skipUnless(shutil.which("dbus-run-session"), "dbus-run-session is not installed")
    def test_a_real_private_bus_never_reports_another_clients_click(self) -> None:
        # Another connection on the same bus emits ActionInvoked for the
        # popup's id; the service itself never reports a click.
        script = textwrap.dedent(f"""
            import sys, threading, time
            sys.path.insert(0, {str(BIN)!r})
            import omawhatsapp_dbus as bus
            ready, shown = threading.Event(), threading.Event()
            def service():
                c = bus.Connection(timeout=5)
                c.call(bus.BUS, bus.BUS_PATH, bus.BUS, "RequestName", "su", (bus.NOTIFICATIONS, 4))
                ready.set()
                deadline = time.monotonic() + 10
                while True:
                    m = c.receive(deadline)
                    if m["type"] == bus.METHOD_CALL and m["fields"].get("member") == "Notify":
                        c.send(bus.METHOD_RETURN, {{"reply_serial": m["serial"],
                               "destination": m["fields"]["sender"]}}, "u", (42,))
                        shown.set()
                        time.sleep(5)
                        return
            def intruder():
                shown.wait(5)
                c = bus.Connection(timeout=5)
                c.send(bus.SIGNAL, {{"path": bus.NOTIFICATIONS_PATH, "interface": bus.NOTIFICATIONS,
                       "member": "ActionInvoked"}}, "us", (42, "default"))
                time.sleep(2)
            threading.Thread(target=service, daemon=True).start()
            threading.Thread(target=intruder, daemon=True).start()
            ready.wait(5)
            with bus.Connection(timeout=5) as c:
                popup = bus.notify(c, "S", "B", app_name="OmaWhatsApp", icon="whatsapp",
                                   actions=["default", "Open chat"])
                action = bus.wait_for_action(c, popup, time.monotonic() + 1.5)
            assert popup == 42 and action == "", (popup, action)
            print("ok")
        """)
        result = subprocess.run(["dbus-run-session", "--", sys.executable, "-B", "-c", script],
                                capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("ok", result.stdout)


if __name__ == "__main__":
    unittest.main()
