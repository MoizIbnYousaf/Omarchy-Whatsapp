#!/usr/bin/python3
"""Opt-in, read-only touchpad contact observer. Never grabs or injects input."""
import fcntl
import json
import os
from pathlib import Path
import selectors
import stat
import struct
import sys

EV_SYN, EV_KEY = 0, 1
SYN_REPORT, SYN_DROPPED = 0, 3
CONTACT_KEYS = (0x14D, 0x14E, 0x14F, 0x148)  # two, three, four, five fingers
EVENT = struct.Struct("@llHHi")
KEY_BYTES = 96
EVIOCGKEY = 0x80000000 | (KEY_BYTES << 16) | (ord("E") << 8) | 0x18


class Contacts:
    """Track only contact-count keys; commit once per hardware event frame."""
    def __init__(self, down=()):
        self.down = set(down)
        self.touching = bool(self.down)
        self.dropped = False

    def feed(self, kind, code, value, resync):
        if kind == EV_SYN and code == SYN_DROPPED:
            self.dropped = True
        elif kind == EV_SYN and code == SYN_REPORT:
            if self.dropped:
                self.down = set(resync())
                self.dropped = False
            touching = bool(self.down)
            grabbed = touching and not self.touching
            self.touching = touching
            return grabbed
        elif not self.dropped and kind == EV_KEY and code in CONTACT_KEYS:
            if value:
                self.down.add(code)
            else:
                self.down.discard(code)
        return False


def key_state(fd):
    bits = bytearray(KEY_BYTES)
    fcntl.ioctl(fd, EVIOCGKEY, bits, True)
    return [code for code in CONTACT_KEYS if bits[code // 8] & (1 << (code % 8))]


def is_touchpad(properties):
    return properties.get("ID_INPUT_TOUCHPAD") == "1" and properties.get("ID_INPUT_KEYBOARD") != "1"


def touchpads():
    for entry in sorted(Path("/sys/class/input").glob("event*")):
        try:
            device = (entry / "dev").read_text().strip()
            data = Path("/run/udev/data") / ("c" + device)
            properties = dict(line[2:].split("=", 1) for line in data.read_text().splitlines()
                              if line.startswith("E:") and "=" in line)
            if is_touchpad(properties):
                major, minor = map(int, device.split(":"))
                yield Path("/dev/input") / entry.name, os.makedev(major, minor)
        except (OSError, ValueError):
            continue


def enabled():
    config = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    try:
        path = config / "omarchy/touchpad-momentum.json"
        if path.stat().st_size > 4096:
            return False
        return json.loads(path.read_text()).get("contact_stop") is True
    except (OSError, ValueError, AttributeError):
        return False


def run():
    if not enabled():
        print("disabled", flush=True)
        return
    selector = selectors.DefaultSelector()
    devices = {}
    previous_status = None
    try:
        while True:
            # Re-discover on hotplug, never inspect keyboard nodes.
            for path, expected in touchpads():
                if path in devices:
                    continue
                fd = None
                try:
                    fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_CLOEXEC | os.O_NOFOLLOW)
                    info = os.fstat(fd)
                    if not stat.S_ISCHR(info.st_mode) or info.st_rdev != expected:
                        raise OSError("device changed")
                    state = Contacts(key_state(fd))
                    selector.register(fd, selectors.EVENT_READ, (path, state))
                    devices[path] = fd
                except OSError:
                    if fd is not None:
                        os.close(fd)
            status = "ready" if devices else "permission-denied"
            if status != previous_status:
                print(status, flush=True)
                previous_status = status
            for key, _ in selector.select(timeout=2):
                path, state = key.data
                try:
                    raw = os.read(key.fd, EVENT.size * 64)
                    if not raw or len(raw) % EVENT.size:
                        raise OSError("device disconnected")
                    for _, _, kind, code, value in EVENT.iter_unpack(raw):
                        if state.feed(kind, code, value, lambda: key_state(key.fd)):
                            print("grab", flush=True)
                except BlockingIOError:
                    continue
                except OSError:
                    selector.unregister(key.fd)
                    devices.pop(path, None)
                    os.close(key.fd)
    finally:
        for fd in devices.values():
            os.close(fd)
        selector.close()


if __name__ == "__main__":
    try:
        run()
    except (BrokenPipeError, KeyboardInterrupt):
        sys.exit(0)
