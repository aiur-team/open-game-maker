"""A private-audience audio pack must stop naming public preview keys (#1870), without touching public packs or rights."""

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import privatize_previews

PRIVATE_RIGHTS = {"uses": ["in-game"], "audience": "private", "redistribution": "in-build", "processing": "local-only"}
PUBLIC_RIGHTS = {"uses": ["in-game"], "audience": "public", "redistribution": "free", "processing": "any"}


def pack(root: Path, name: str, rights: dict, card_extra: dict | None = None) -> tuple[Path, Path, str]:
    base = root / "packs" / name
    (base / "cards").mkdir(parents=True)
    (base / "collection.card.json").write_text(json.dumps({"id": f"t1:{name}@1", "rights": rights}))
    key = f"previews/ab/{name}-clip.ogg"
    (root / key).parent.mkdir(parents=True, exist_ok=True)
    (root / key).write_bytes(name.encode())
    card = {"id": f"t1:{name}/hit@1", "collection": f"t1:{name}@1", "kind": "audio", "rights": rights,
            "source": {"files": [{"path": "Hit.wav"}]}, "previews": {"clip": key}, **(card_extra or {})}
    card_path = base / "cards" / "hit.card.json"
    card_path.write_text(json.dumps(card, indent=1) + "\n")
    sidecar = base / "1" / "analysis" / "Hit.analysis.json"
    sidecar.parent.mkdir(parents=True)
    sidecar.write_text(json.dumps({"file": "Hit.wav", "preview": {"clip": key}}))
    return card_path, sidecar, key


class PrivatizePreviewsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_private_pack_moves_to_private_prefix_and_keeps_public_copy(self):
        card, sidecar, key = pack(self.root, "vendor-sfx", PRIVATE_RIGHTS)
        rights_before = json.loads(card.read_text())["rights"]
        privatize_previews.main(["--root", str(self.root), "--apply"])
        data = json.loads(card.read_text())
        self.assertEqual(data["previews"]["clip"], "private/" + key)
        self.assertEqual(data["rights"], rights_before)
        self.assertEqual(json.loads(sidecar.read_text())["preview"]["clip"], "private/" + key)
        self.assertEqual((self.root / "private" / key).read_bytes(), b"vendor-sfx")
        # Deleting the public copy needs separate authorisation, so the migration never does it.
        self.assertTrue((self.root / key).is_file())

    def test_locked_reviewed_card_is_included(self):
        card, _, key = pack(self.root, "locked-sfx", PRIVATE_RIGHTS,
                            {"status": "reviewed", "provenance": {"*": {"locked": True}}})
        privatize_previews.main(["--root", str(self.root), "--apply"])
        self.assertEqual(json.loads(card.read_text())["previews"]["clip"], "private/" + key)

    def test_public_pack_is_left_alone(self):
        card, sidecar, key = pack(self.root, "free-sfx", PUBLIC_RIGHTS)
        before = card.read_text(), sidecar.read_text()
        privatize_previews.main(["--root", str(self.root), "--apply"])
        self.assertEqual((card.read_text(), sidecar.read_text()), before)
        self.assertFalse((self.root / "private" / key).exists())

    def test_dry_run_changes_nothing_and_manifest_lists_public_copies(self):
        card, _, key = pack(self.root, "vendor-sfx", PRIVATE_RIGHTS)
        before = card.read_text()
        manifest = self.root / "manifest.json"
        privatize_previews.main(["--root", str(self.root), "--manifest", str(manifest)])
        self.assertEqual(card.read_text(), before)
        self.assertFalse((self.root / "private").exists())
        self.assertEqual(json.loads(manifest.read_text())["public_copies"], [key])

    def test_differing_private_copy_stops_the_run(self):
        card, _, key = pack(self.root, "vendor-sfx", PRIVATE_RIGHTS)
        (self.root / "private" / key).parent.mkdir(parents=True)
        (self.root / "private" / key).write_bytes(b"other bytes")
        with self.assertRaises(ValueError):
            privatize_previews.main(["--root", str(self.root), "--apply"])
        self.assertEqual(json.loads(card.read_text())["previews"]["clip"], key)


if __name__ == "__main__":
    unittest.main()
