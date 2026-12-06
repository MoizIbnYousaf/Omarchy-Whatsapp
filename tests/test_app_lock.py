"""The app lock's helper side: the verifier, the throttle and what it hides.

The lock is a privacy screen. These tests pin down that the PIN is only ever
checked here, that its verifier is owner-only helper state and never part of
preferences.json, that wrong guesses are throttled across restarts, and that
popups fall back to generic content while it is engaged.
"""
from __future__ import annotations

from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

from test_backend import SCHEMA, SCRIPT, backend_module, installed_units

PIN = "2468"


class AppLockTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        runtime = self.root / "runtime"
        runtime.mkdir(mode=0o700)
        environment = mock.patch.dict(os.environ, {"XDG_RUNTIME_DIR": str(runtime)})
        environment.start()
        self.addCleanup(environment.stop)
        quiet = mock.patch.object(backend_module, "OMARCHY_NOTIFICATION_STATE",
                                  self.root / "omarchy-notifications-absent.json")
        quiet.start()
        self.addCleanup(quiet.stop)
        self.store = self.root / "store"
        self.store.mkdir()
        self.wacli = self.root / "wacli"
        self.wacli.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
        self.wacli.chmod(0o700)
        with closing(sqlite3.connect(self.store / "wacli.db")) as connection, connection:
            connection.executescript(SCHEMA)
        self.state = self.root / "state"
        self.backend = self.fresh()

    def fresh(self):
        """A new helper process, as after a restart, on the same state."""
        return backend_module.Backend(store_dir=self.store, state_dir=self.state,
                                      wacli=self.wacli, unit_dir=installed_units(self.root))

    def lock_file(self) -> Path:
        return self.state / backend_module.APP_LOCK_FILE

    def test_off_by_default_and_everywhere_reported(self) -> None:
        self.assertEqual(self.backend.app_lock("status"),
                         {"ok": True, "kind": "app-lock", "app_lock_enabled": False,
                          "app_lock_locked": False, "app_lock_retry_after": 0})
        for payload in (self.backend.settings(), self.backend.status()):
            self.assertIs(payload["app_lock_enabled"], False)
            self.assertIs(payload["app_lock_locked"], False)
        with self.assertRaisesRegex(backend_module.OmaWhatsAppError, "not on"):
            self.backend.app_lock("verify", PIN)
        with self.assertRaisesRegex(backend_module.OmaWhatsAppError, "not supported"):
            self.backend.app_lock("peek")

    def test_set_lock_and_unlock_with_the_right_pin(self) -> None:
        self.assertTrue(self.backend.app_lock("set", PIN)["app_lock_enabled"])
        self.assertTrue(self.backend.settings()["app_lock_enabled"])
        locked = self.backend.app_lock("lock")
        self.assertTrue(locked["app_lock_locked"])
        self.assertTrue(self.backend.status()["app_lock_locked"])
        result = self.backend.app_lock("verify", PIN)
        self.assertIs(result["verified"], True)
        self.assertFalse(result["app_lock_locked"])
        self.assertFalse(self.backend.status()["app_lock_locked"])

    def test_check_proves_the_pin_without_unlocking_the_shared_lock(self) -> None:
        with self.assertRaisesRegex(backend_module.OmaWhatsAppError, "not on"):
            self.backend.app_lock("check", PIN)
        self.backend.app_lock("set", PIN)
        self.backend.app_lock("lock")
        result = self.backend.app_lock("check", PIN)
        self.assertIs(result["verified"], True)
        # The desktop stays locked: only verify unlocks the shared flag.
        self.assertTrue(result["app_lock_locked"])
        self.assertTrue(self.fresh().status()["app_lock_locked"])
        self.assertIs(self.backend.app_lock("check", "1357")["verified"], False)
        self.assertTrue(self.backend.status()["app_lock_locked"])
        # With the lock disengaged, check leaves it disengaged.
        self.backend.app_lock("verify", PIN)
        self.assertIs(self.backend.app_lock("check", PIN)["app_lock_locked"], False)

    def test_check_shares_the_backoff_with_verify(self) -> None:
        self.backend.app_lock("set", PIN)
        self.backend.app_lock("lock")
        for _ in range(backend_module.APP_LOCK_FREE_ATTEMPTS):
            self.assertIs(self.backend.app_lock("check", "0000")["verified"], False)
        # Wrong checks count against verify too, across a restart, and the right PIN waits.
        waiting = self.fresh().app_lock("verify", PIN)
        self.assertIs(waiting["verified"], False)
        self.assertGreater(waiting["app_lock_retry_after"], 0)
        self.assertIs(self.fresh().app_lock("check", PIN)["verified"], False)
        self.assertTrue(self.backend.status()["app_lock_locked"])

    def test_wrong_pin_keeps_it_locked(self) -> None:
        self.backend.app_lock("set", PIN)
        self.backend.app_lock("lock")
        for guess in ("1357", "24680", "", None, 2468, "2468 "):
            result = self.backend.app_lock("verify", guess)
            self.assertIs(result["verified"], False, guess)
            self.assertTrue(result["app_lock_locked"], guess)

    def test_pin_and_passcode_rules(self) -> None:
        for bad in ("123", "x" * 65, " 1234", "1234 ", "12\n34", "12​34", None, 1234):
            with self.assertRaisesRegex(backend_module.OmaWhatsAppError, "4 to 64"):
                self.backend.app_lock("set", bad)
        self.assertFalse(self.lock_file().exists(), "a refused PIN writes nothing")
        current = None
        for good in ("0000", "9" * 12, "correct horse battery", "pässwört", "x" * 64):
            self.backend.app_lock("set", good, current_pin=current)
            current = good
            self.assertTrue(self.fresh().app_lock("verify", good)["verified"])

    def test_wrong_guesses_back_off_and_the_wait_survives_a_restart(self) -> None:
        self.backend.app_lock("set", PIN)
        clock = [1_000_000.0]
        with mock.patch.object(backend_module.time, "time", lambda: clock[0]):
            for _ in range(backend_module.APP_LOCK_FREE_ATTEMPTS - 1):
                self.assertEqual(self.backend.app_lock("verify", "0000")["app_lock_retry_after"], 0)
            result = self.backend.app_lock("verify", "0000")
            self.assertEqual(result["app_lock_retry_after"], backend_module.APP_LOCK_BACKOFF_FIRST)
            # A restart does not reset the wait, and even the right PIN waits.
            backend = self.fresh()
            self.assertEqual(backend.status()["app_lock_retry_after"], 30)
            waiting = backend.app_lock("verify", PIN)
            self.assertIs(waiting["verified"], False)
            self.assertEqual(waiting["app_lock_retry_after"], 30)
            with self.assertRaisesRegex(backend_module.OmaWhatsAppError, "Too many wrong PINs"):
                backend.app_lock("clear", current_pin=PIN)
            # Each further miss doubles the wait, up to the cap.
            clock[0] += 31
            self.assertEqual(backend.app_lock("verify", "0000")["app_lock_retry_after"], 60)
            clock[0] += 61
            self.assertEqual(backend.app_lock("verify", "0000")["app_lock_retry_after"], 120)
            for _ in range(12):
                clock[0] += backend_module.APP_LOCK_BACKOFF_MAX + 1
                last = backend.app_lock("verify", "0000")["app_lock_retry_after"]
            self.assertEqual(last, backend_module.APP_LOCK_BACKOFF_MAX)
            # A clock set back never stretches the wait past the cap.
            clock[0] -= 86_400
            self.assertEqual(backend.status()["app_lock_retry_after"],
                             backend_module.APP_LOCK_BACKOFF_MAX)
            clock[0] += 86_400 + backend_module.APP_LOCK_BACKOFF_MAX + 1
            self.assertTrue(backend.app_lock("verify", PIN)["verified"])
            self.assertEqual(json.loads(self.lock_file().read_text())["failures"], 0,
                             "the right PIN clears the count")

    def test_change_and_remove_need_the_current_pin(self) -> None:
        self.backend.app_lock("set", PIN)
        for action, kwargs in (("set", {"pin": "1111"}), ("clear", {})):
            for current in (None, "9999"):  # four misses: still under the throttle
                with self.assertRaisesRegex(backend_module.OmaWhatsAppError, "current PIN"):
                    self.backend.app_lock(action, current_pin=current, **kwargs)
        self.backend.app_lock("set", "1111", current_pin=PIN)
        self.assertFalse(self.backend.app_lock("verify", PIN)["verified"])
        self.assertTrue(self.backend.app_lock("verify", "1111")["verified"])
        off = self.backend.app_lock("clear", current_pin="1111")
        self.assertFalse(off["app_lock_enabled"])
        self.assertFalse(self.backend.status()["app_lock_enabled"])

    def test_an_engaged_lock_survives_a_restart(self) -> None:
        self.backend.app_lock("set", PIN)
        self.backend.app_lock("lock")
        restarted = self.fresh()
        self.assertTrue(restarted.status()["app_lock_locked"])
        self.assertTrue(restarted.settings()["app_lock_locked"])
        self.assertTrue(restarted.app_lock("verify", PIN)["verified"])

    def test_the_verifier_is_owner_only_state_and_never_in_preferences(self) -> None:
        self.backend.settings({"app_lock_timeout": 1})
        self.backend.app_lock("set", PIN)
        self.backend.app_lock("lock")
        self.backend.app_lock("verify", "0000")
        self.backend.settings({"app_lock_timeout": 60})
        path = self.lock_file()
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(self.state.stat().st_mode) & 0o077, 0)
        stored = json.loads(path.read_text())
        self.assertEqual(stored["kdf"], "scrypt")
        self.assertEqual(stored["n"], backend_module.APP_LOCK_SCRYPT_COST)
        self.assertNotIn(PIN, path.read_text())
        preferences_text = (self.state / "preferences.json").read_text()
        preferences = json.loads(preferences_text)
        self.assertEqual(preferences["app_lock_timeout"], 60)
        self.assertNotIn("app_lock", preferences)
        for secret in (PIN, stored["hash"], stored["salt"]):
            self.assertNotIn(secret, preferences_text)
        # Nothing the UI or an agent reads whole carries the verifier.
        for payload in (self.backend.settings(), self.backend.status(),
                        self.backend.app_lock("status")):
            text = json.dumps(payload)
            for secret in (PIN, stored["hash"], stored["salt"]):
                self.assertNotIn(secret, text)

    def test_a_legacy_verifier_in_preferences_is_dropped_not_trusted(self) -> None:
        self.backend.settings({"app_lock_timeout": 1})
        path = self.state / "preferences.json"
        value = json.loads(path.read_text())
        value["app_lock"] = {"enabled": True, "salt": "00" * 16, "hash": "11" * 32,
                             "iterations": 1}
        self.backend._write_state_json("preferences.json", value, backend_module.MAX_PREFERENCES)
        self.assertFalse(self.fresh().status()["app_lock_enabled"])
        self.fresh().settings({"app_lock_timeout": 15})
        self.assertNotIn("app_lock", json.loads(path.read_text()))

    def test_a_tampered_or_unsafe_lock_file_is_not_trusted(self) -> None:
        self.backend.app_lock("set", PIN)
        path = self.lock_file()
        stored = json.loads(path.read_text())
        for broken in ({**stored, "n": 2}, {**stored, "salt": "zz"}, {**stored, "hash": ""}, []):
            self.backend._write_state_json(backend_module.APP_LOCK_FILE, broken,
                                           backend_module.MAX_APP_LOCK_STATE)
            self.assertFalse(self.fresh().status()["app_lock_enabled"], broken)
        self.backend._write_state_json(backend_module.APP_LOCK_FILE, stored,
                                       backend_module.MAX_APP_LOCK_STATE)
        os.chmod(path, 0o644)
        self.assertTrue(self.fresh().status()["app_lock_enabled"])
        self.fresh().app_lock("lock")
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600,
                         "the next write puts it back to owner-only")

    def test_timeout_preference_validates(self) -> None:
        self.assertEqual(self.backend.settings()["app_lock_timeout"], 15)
        for good in (0, 1, 15, 60):
            self.assertEqual(self.backend.settings({"app_lock_timeout": good})["app_lock_timeout"], good)
        for bad in (5, "15", True, None, -1):
            with self.assertRaisesRegex(backend_module.OmaWhatsAppError, "unsupported value"):
                self.backend.settings({"app_lock_timeout": bad})

    def test_popups_are_generic_while_locked_whatever_the_level(self) -> None:
        content = {"preview": {"summary": "Design team", "body": "Sam: hello"},
                   "sender": {"summary": "Design team", "body": "Sam: 1 new message"}}
        # Turning popups on needs notify-send, which a test machine need not have.
        with mock.patch.object(self.backend, "_notify_send_ready", return_value=True):
            self.backend.set_notifications(True, None)
        self.backend.set_notifications(content="preview", confirmed=True)
        self.assertEqual(self.backend._notification_content(content), ("Design team", "Sam: hello"))
        self.backend.app_lock("set", PIN)
        self.assertEqual(self.backend._notification_content(content), ("Design team", "Sam: hello"),
                         "set but not engaged: the chosen level applies")
        self.backend.app_lock("lock")
        self.assertIsNone(self.backend._notification_content(content))
        self.assertIsNone(self.fresh()._notification_content(content),
                          "a restarted helper still knows it is locked")
        self.backend.app_lock("verify", PIN)
        self.assertEqual(self.backend._notification_content(content), ("Design team", "Sam: hello"))

    def test_the_command_line_takes_the_pin_on_stdin_only(self) -> None:
        environment = dict(os.environ)
        environment.update({
            "WACLI_BIN": str(self.wacli),
            "WACLI_STORE_DIR": str(self.store),
            "XDG_STATE_HOME": str(self.root / "state-home"),
        })

        def run(payload):
            result = subprocess.run([sys.executable, str(SCRIPT), "app-lock"],
                                    input=json.dumps(payload), text=True,
                                    capture_output=True, env=environment, check=False)
            return json.loads(result.stdout)

        self.assertTrue(run({"action": "set", "pin": PIN})["app_lock_enabled"])
        self.assertTrue(run({"action": "lock"})["app_lock_locked"])
        self.assertFalse(run({"action": "verify", "pin": "0000"})["verified"])
        self.assertTrue(run({"action": "verify", "pin": PIN})["verified"])
        refused = run({"action": "clear", "current_pin": "0000"})
        self.assertFalse(refused["ok"])
        lock = self.root / "state-home" / "omawhatsapp" / backend_module.APP_LOCK_FILE
        self.assertEqual(stat.S_IMODE(lock.stat().st_mode), 0o600)


if __name__ == "__main__":
    unittest.main()
