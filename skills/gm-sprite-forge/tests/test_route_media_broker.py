"""The explicit mock-broker route stays image-only and outside automatic selection."""
from __future__ import annotations

import hashlib
import json
import os
import sys
import tempfile
import types
import unittest
from argparse import Namespace
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[2] / "vendor/sprite-forge/generate2dmedia/scripts"
sys.path.insert(0, str(SCRIPT))
try:
    import PIL  # noqa: F401
except ModuleNotFoundError:
    # Route selection does not decode images; the optional runtime dependency is irrelevant here.
    image = types.SimpleNamespace(DecompressionBombError=OSError)
    sys.modules["PIL"] = types.SimpleNamespace(Image=image)
import route_media


class BrokerRouteTests(unittest.TestCase):
    def test_broker_is_explicit_and_image_only(self):
        self.assertEqual(route_media.requested_routes("image", "broker"), ["broker:image"])
        self.assertNotIn("broker:image", route_media.requested_routes("image", "auto"))
        self.assertEqual(route_media.requested_routes("video", "broker"), [])

    def test_native_aspects_include_9_by_19_5(self):
        self.assertEqual(route_media.broker_aspect("900x1950"), "9:19.5")
        wanted = route_media.Wanted(size="900x1950")
        self.assertIsNone(route_media.unsupported_broker("image", route_media.Candidate("broker:image"), wanted))

    def test_unknown_aspects_and_more_than_eight_refs_are_rejected(self):
        candidate = route_media.Candidate("broker:image")
        self.assertIn("native aspects", route_media.unsupported_broker(
            "image", candidate, route_media.Wanted(size="1000x1700")))
        self.assertIn("at most 8", route_media.unsupported_broker(
            "image", candidate, route_media.Wanted(size="1024x1024", references=[None] * 9)))

    def test_broker_refuses_caps_it_cannot_enforce_before_writing(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            prompt = root / "prompt.txt"
            prompt.write_text("draw an icon", encoding="utf-8")
            for budget, max_calls, message in ((1.0, None, "--budget-usd"), (None, 1, "--max-calls")):
                output = root / "output"
                args = Namespace(
                    command="image",
                    route="broker",
                    prompt_file=str(prompt),
                    reference=[],
                    last_frame=None,
                    out_dir=str(output),
                    dry_run=False,
                    model=None,
                    provider_option=[],
                    size="1024x1024",
                    budget_usd=budget,
                    max_calls=max_calls,
                )
                with self.assertRaisesRegex(route_media.RouteError, message):
                    route_media.check_inputs(args)
                self.assertFalse(output.exists())
            with patch.dict(os.environ, {"FORGE_MAX_PAID_REQUESTS": "1"}):
                args.budget_usd = None
                args.max_calls = None
                with self.assertRaisesRegex(route_media.RouteError, "FORGE_MAX_PAID_REQUESTS"):
                    route_media.check_inputs(args)
                self.assertFalse(output.exists())

    def test_broker_dispatch_forwards_refs_aspect_and_returns_artifact_record(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / ".git").mkdir()
            script = root / "skills/gm-image-mock/scripts/request-mock.py"
            script.parent.mkdir(parents=True)
            script.write_text(
                "import json, os, pathlib, sys\n"
                "args=sys.argv[1:]\n"
                "value=lambda flag: args[args.index(flag)+1]\n"
                "out=pathlib.Path(value('--out'))\n"
                "out.mkdir(parents=True, exist_ok=True)\n"
                "image=out/'broker.png'\n"
                "image.write_bytes(b'broker image')\n"
                "record=out/'broker.json'\n"
                "record.write_text(json.dumps({'kind':'image','file':'broker.png'}))\n"
                "pathlib.Path('seen.json').write_text(json.dumps(args))\n"
                "print(os.path.relpath(image, pathlib.Path.cwd()))\n",
                encoding="utf-8",
            )
            (root / "prompt.txt").write_text("make a square portrait", encoding="utf-8")
            (root / "first.png").write_bytes(b"first")
            (root / "second.png").write_bytes(b"second")
            previous = Path.cwd()
            os.chdir(root)
            try:
                outcome = route_media.run_broker(
                    route_media.Candidate("broker:image", model="mock-broker-image"),
                    Namespace(
                        out_dir="output",
                        dry_run=False,
                        prompt_file="prompt.txt",
                        reference=["first.png", "second.png"],
                        size="900x1950",
                        timeout=30,
                    ),
                )
            finally:
                os.chdir(previous)
            args = json.loads((root / "seen.json").read_text(encoding="utf-8"))
            forwarded = [args[index + 1] for index, arg in enumerate(args) if arg == "--ref"]
            self.assertEqual(forwarded, [str(root / "first.png"), str(root / "second.png")])
            self.assertEqual(args[args.index("--aspect") + 1], "9:19.5")
            self.assertEqual(outcome["sha256"], hashlib.sha256(b"broker image").hexdigest())
            self.assertEqual(Path(outcome["record"]).name, "broker.json")
            self.assertIsNone(outcome["estimateUsd"])


if __name__ == "__main__":
    unittest.main()
