"""Drive Maps import from verified revisions through preview generation and local card tagging."""
import hashlib
import importlib.util
import io
import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vtt_intake as I
import vtt_maps as V
import vtt_tag_arms as A
import vtt_tag_batch as B


def png(colour):
    from PIL import Image
    stream = io.BytesIO()
    Image.new("RGB", (24, 12), colour).save(stream, format="PNG")
    return stream.getvalue()


class IntakeTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        old = V.ASSETS, V.COLL
        self.addCleanup(lambda: (setattr(V, "ASSETS", old[0]), setattr(V, "COLL", old[1])))
        V.ASSETS = Path(self.temp.name)
        V.COLL = V.ASSETS / "inspiration/vtt-maps/v1"
        V.COLL.mkdir(parents=True)

    def entry(self, relative, data, file_id, **extra):
        return {"path": relative, "drive_id": file_id, "size": len(data),
                "md5": hashlib.md5(data, usedforsecurity=False).hexdigest(), "downloaded": True, **extra}

    def manifest(self, name, revision, files, contents=(), **extra):
        root = V.ASSETS / "inbox/quarantine" / name
        root.mkdir(parents=True)
        for relative, data in contents:
            p = root / "files" / relative
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(data)
        path = root / "manifest.json"
        path.write_text(json.dumps({"schema": "ogm-drive-drop/1", "kind": "folder", "name": "Maps",
                                    "drop_id": "maps", "revision": revision, "integrity_ok": True,
                                    "usage_rights": V.DEFAULT_RIGHTS, "license_files": [], "files": files, **extra}))
        return path

    @unittest.skipUnless(importlib.util.find_spec("PIL") and importlib.util.find_spec("numpy"), "image worker dependencies")
    def test_moved_file_is_read_in_place_and_newer_revision_cannot_be_rolled_back(self):
        path, data = "Maps/Old.png", png("red")
        old = self.entry(path, data, "file")
        a = self.manifest("a", 0, [old], [(path, data)])
        moved = {**old, "path": "Maps/Folder/New.png", "downloaded": False, "previous_quarantine": "a"}
        b = self.manifest("b", 1, [moved])
        self.assertEqual(I.ingest(b, workers=1), [])
        self.assertEqual([r["folder"] for r in V.load_records().values()], ["Folder"])
        updated = self.entry(path, png("green"), "file")
        c = self.manifest("c", 2, [updated], [(path, png("green"))])
        I.ingest(c, workers=1)
        I.ingest(a, workers=1)
        record = next(iter(V.load_records().values()))
        self.assertEqual(record["variations"][0]["sha256"], hashlib.sha256(png("green")).hexdigest())
        self.assertFalse((V.COLL / "extracted").exists())
        pack = json.loads((V.COLL / "pack.json").read_text())
        self.assertEqual(pack["usage_rights"]["processing"], "local-only")
        self.assertEqual(pack["license"], "unknown")

    def test_drop_folder_may_live_on_a_larger_drive_but_its_files_may_not_be_links(self):
        path, data = "Maps/Notes.pdf", b"notes"
        manifest = self.manifest("big", 0, [self.entry(path, data, "file")], [(path, data)])
        elsewhere = V.ASSETS / "other-drive"
        manifest.parent.rename(elsewhere)
        manifest.parent.symlink_to(elsewhere)
        self.assertEqual(I.ingest(manifest, workers=1), [])
        real = elsewhere / "files" / path
        real.rename(elsewhere / "outside.pdf")
        real.symlink_to(elsewhere / "outside.pdf")
        with self.assertRaisesRegex(ValueError, "no verified copy"):
            I.ingest(manifest, workers=1)

    def test_refuses_unverified_bytes_rights_and_unsafe_zip(self):
        path, data = "Maps/Test.png", b"fake"
        entry = self.entry(path, data, "test")
        blocked = self.manifest("rights", 0, [entry], [(path, data)], usage_rights={})
        with self.assertRaisesRegex(ValueError, "allow private local"):
            I.ingest(blocked)
        mismatch = self.manifest("mismatch", 1, [entry], [(path, b"evil")])
        self.assertIn("bytes differ", I.ingest(mismatch, workers=1)[0])
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as z:
            z.writestr("../GL_Bridge_Day.png", b"x")
        path, data = "Maps/Bridge [varies] (Gridless).zip", archive.getvalue()
        unsafe = self.manifest("unsafe", 2, [self.entry(path, data, "zip")], [(path, data)])
        self.assertIn("unsafe archive", " ".join(I.ingest(unsafe, workers=1)))
        card = V.COLL.parent / "collection.card.json"
        card.write_text(json.dumps({"status": "quarantined", "rights": V.DEFAULT_RIGHTS}))
        with self.assertRaisesRegex(ValueError, "collection rights"):
            I.ingest(mismatch)

    @unittest.skipUnless(importlib.util.find_spec("PIL") and importlib.util.find_spec("numpy"), "image worker dependencies")
    def test_new_loose_image_pipeline_resumes_and_indexes_fallback_before_retry(self):
        outputs = []
        inference = []
        use_fallback = False
        omit_index_row = False

        def model(items):
            for record, variation, _ in items:
                inference.append((record["id"], variation["id"]))
                if use_fallback:
                    yield {}, {"status": "failed"}
                else:
                    raw = {key: [values[0]] if key in A.MULTI else values[0] for key, values in A.VOCAB.items()}
                    raw.update(levels=1, rooms_est=1, description="A small test map")
                    yield raw, {"status": "complete", "empty_reasons": {}}

        def clip(items):
            for _ in items:
                yield {"map_type": "town", "description": "A fallback test map"}, {}

        def run(args, *, env, check):
            self.assertEqual(env["HF_HUB_OFFLINE"], "1")
            self.assertEqual(env["TRANSFORMERS_OFFLINE"], "1")
            if args[2].endswith("vtt_tag_batch.py"):
                result = B.batch(qwen=model, clip=clip)
                return subprocess.CompletedProcess(args, int(bool(result["fallback"] or result["failed"])))
            self.assertEqual(args, ["gm", "maps", "index", "--json"])
            cards = [json.loads(path.read_text()) for path in (V.COLL.parent / "cards").rglob("*.card.json")]
            outputs.append(len(cards))
            path = V.ASSETS / "index/maps.index.json"
            path.parent.mkdir(exist_ok=True)
            rows = [{"id": card["id"], "resource": "map", "collection": card["collection"],
                     "content_hash": card["source"]["content_hash"], "thumbnail": card["previews"]["thumb"]}
                    for card in cards]
            path.write_text(json.dumps({"rows": rows[:-1] if omit_index_row else rows}))
            return subprocess.CompletedProcess(args, 0)

        first = self.entry("Maps/First.png", png("red"), "first")
        a = self.manifest("a", 0, [first], [(first["path"], png("red"))])
        receipt = I.process_revision(a, "gm", run=run)
        self.assertEqual(receipt["status"], "awaiting-license")
        self.assertEqual(outputs, [1])
        omit_index_row = True
        with self.assertRaisesRegex(ValueError, "missing from index"):
            I.process_revision(a, "gm", run=run)
        omit_index_row = False
        I.process_revision(a, "gm", run=run)
        self.assertEqual(len(inference), 1)
        second = self.entry("Maps/Second.png", png("green"), "second")
        old = {**first, "downloaded": False, "previous_quarantine": "a"}
        b = self.manifest("b", 1, [old, second], [(second["path"], png("green"))])
        use_fallback = True
        with self.assertRaises(subprocess.CalledProcessError):
            I.process_revision(b, "gm", run=run)
        self.assertEqual(outputs[-1], 2)
        use_fallback = False
        I.process_revision(b, "gm", run=run)
        self.assertEqual(inference, [("first", "original"), ("second", "original"), ("second", "original")])
        for record in V.load_records().values():
            for variation in record["variations"]:
                self.assertTrue(variation["preview"].startswith("private/previews/"))
                self.assertTrue((V.ASSETS / variation["preview"]).is_file())

    def test_bakeoff_cards_reject_legacy_partial_qwen(self):
        arm = V.ASSETS / "arm"
        arm.mkdir()
        (arm / "arm.json").write_text(json.dumps({"arm": "qwen", "model": "qwen"}))
        (arm / "old.tags.json").write_text(json.dumps({"map": "old", "variation": "day", "arm": "qwen",
                                                      "tags": {"description": "truncated"}}))
        output = V.ASSETS / "cards"
        with self.assertRaisesRegex(ValueError, "incomplete or stale"):
            V.cards(arm, output)
        self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()
