"""The touchpad contact observer: opt-in, touchpads only, one grab per touch."""
import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

SCRIPT = Path(__file__).resolve().parents[1] / "bin/omawhatsapp_touchpad_contact.py"
spec = importlib.util.spec_from_file_location("omawhatsapp_touchpad_contact", SCRIPT)
contact = importlib.util.module_from_spec(spec)
spec.loader.exec_module(contact)

TWO, THREE = contact.CONTACT_KEYS[:2]


class TouchpadContactTests(unittest.TestCase):
    def feed(self, state, *events, resync=()):
        return [state.feed(*event, lambda: resync) for event in events]

    def test_one_grab_when_the_fingers_land(self):
        state = contact.Contacts()
        report = (contact.EV_SYN, contact.SYN_REPORT, 0)
        self.assertEqual(self.feed(state, (contact.EV_KEY, TWO, 1), report), [False, True])
        self.assertEqual(self.feed(state, (contact.EV_KEY, TWO, 0),
                                   (contact.EV_KEY, THREE, 1), report), [False] * 3,
                         "changing the finger count is the same touch")
        self.assertEqual(self.feed(state, (contact.EV_KEY, THREE, 0), report), [False, False])

    def test_one_finger_is_not_a_grab(self):
        state = contact.Contacts()
        self.assertEqual(self.feed(state, (contact.EV_KEY, 0x145, 1),
                                   (contact.EV_SYN, contact.SYN_REPORT, 0)), [False, False])

    def test_dropped_events_resync_from_the_device(self):
        state = contact.Contacts()
        self.assertEqual(self.feed(state, (contact.EV_SYN, contact.SYN_DROPPED, 0),
                                   (contact.EV_KEY, THREE, 1),
                                   (contact.EV_SYN, contact.SYN_REPORT, 0), resync=(TWO,)),
                         [False, False, True])
        self.assertEqual(state.down, {TWO})

    def test_keyboards_are_never_candidates(self):
        self.assertTrue(contact.is_touchpad({"ID_INPUT_TOUCHPAD": "1"}))
        self.assertFalse(contact.is_touchpad({"ID_INPUT_KEYBOARD": "1"}))
        self.assertFalse(contact.is_touchpad({"ID_INPUT_TOUCHPAD": "1", "ID_INPUT_KEYBOARD": "1"}))

    def test_off_unless_the_file_turns_it_on(self):
        with tempfile.TemporaryDirectory() as folder, \
                mock.patch.dict(os.environ, {"XDG_CONFIG_HOME": folder}):
            path = Path(folder) / "omarchy/touchpad-momentum.json"
            self.assertFalse(contact.enabled())
            path.parent.mkdir()
            for text, expected in (('{"contact_stop": true}', True), ('{"contact_stop": 1}', False),
                                   ("[]", False), ("{", False), ("{}", False)):
                path.write_text(text, encoding="utf-8")
                self.assertIs(contact.enabled(), expected, text)
            path.write_text("{}", encoding="utf-8")
            with mock.patch.object(contact, "touchpads") as touchpads, mock.patch("builtins.print"):
                contact.run()
            touchpads.assert_not_called()


if __name__ == "__main__":
    unittest.main()
