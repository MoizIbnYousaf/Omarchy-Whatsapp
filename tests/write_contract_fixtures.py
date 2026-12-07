#!/usr/bin/env python3
"""Writes the ContractFixtures QML module: what the real helper answers about a synthetic store
(made-up chats only, built by tui/tests/fixtures/synthetic_store.py, the same store the terminal's
contract tests use). The desktop tests feed these answers to the Service, so both clients are
held to one helper contract rather than to their own stand-ins.

Usage: write_contract_fixtures.py DESTINATION
"""
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HELPER = ROOT / "bin" / "omawhatsapp"
spec = importlib.util.spec_from_file_location("synthetic_store", ROOT / "tui/tests/fixtures/synthetic_store.py")
assert spec and spec.loader
synthetic = importlib.util.module_from_spec(spec)
spec.loader.exec_module(synthetic)


def helper(environment: dict, command: str, payload: dict, *arguments: str) -> str:
    result = subprocess.run([sys.executable, str(HELPER), command, *arguments], input=json.dumps(payload),
                            text=True, capture_output=True, env=environment, timeout=60, check=False)
    reply = json.loads(result.stdout)
    if reply.get("ok") is not True:
        raise SystemExit(f"contract fixtures: {command} failed: {reply.get('error')}")
    return result.stdout.strip()


def main(destination: Path) -> int:
    with tempfile.TemporaryDirectory(prefix="omaw-contract-") as temporary:
        root = Path(temporary)
        truth = synthetic.build(root)
        run = root / "run"
        run.mkdir(mode=0o700)
        environment = dict(os.environ, WACLI_STORE_DIR=truth["store"], WACLI_BIN=truth["wacli"],
                           XDG_STATE_HOME=str(root / "state"), XDG_CONFIG_HOME=str(root / "config"),
                           XDG_CACHE_HOME=str(root / "cache"), XDG_RUNTIME_DIR=str(run))
        # The desktop's own requests: messages at 240, older pages at 200, as Service.qml asks.
        chats = helper(environment, "chats", {})
        studio = helper(environment, "messages", {"jid": synthetic.STUDIO, "query": ""}, "--limit", "240")
        oldest = json.loads(studio)["messages"][-1]
        older = helper(environment, "messages", {"jid": synthetic.STUDIO,
                       "before": {"ts": oldest["timestamp"], "id": oldest["id"]}}, "--limit", "200")
        alex = helper(environment, "messages", {"jid": synthetic.ALEX, "query": ""}, "--limit", "240")
        newest = max(chat["newest_ts"] for chat in truth["chats"].values())
        after_truth = synthetic.add(root, synthetic.STUDIO, "s9999", newest + 600, "just landed")
        chats_after = helper(environment, "chats", {})
        studio_after = helper(environment, "messages", {"jid": synthetic.STUDIO, "query": ""}, "--limit", "240")
    fixtures = {
        "truth": json.dumps(truth["chats"]), "truthAfter": json.dumps(after_truth["chats"]),
        "chats": chats, "studio": studio, "studioOlder": older, "alex": alex,
        "chatsAfter": chats_after, "studioAfter": studio_after,
    }
    module = destination / "ContractFixtures"
    module.mkdir(parents=True, exist_ok=True)
    lines = ["pragma Singleton", "import QtQuick", "", "QtObject {"]
    for name, text in fixtures.items():
        lines.append(f"  readonly property string {name}: {json.dumps(text)}")
    lines.append("}")
    (module / "ContractFixtures.qml").write_text("\n".join(lines) + "\n", encoding="utf-8")
    (module / "qmldir").write_text("module ContractFixtures\nsingleton ContractFixtures 1.0 ContractFixtures.qml\n",
                                   encoding="utf-8")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print(__doc__, file=sys.stderr)
        sys.exit(2)
    sys.exit(main(Path(sys.argv[1])))
