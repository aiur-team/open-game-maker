"""Batch and publication tests with synthetic inputs; no model or private map bytes required."""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vtt_maps as V
import vtt_tag_arms as A
import vtt_tag_batch as B
from vtt_tag_cards import card_path


def answer():
    raw = {**{field: values[0] for field, values in A.VOCAB.items() if field in A.SINGLE},
           **{field: [A.VOCAB[field][0]] for field in A.MULTI},
           "levels": 1, "rooms_est": 2, "description": "An old stone bridge and manor"}
    return raw, {"status": "complete", "empty_reasons": {}, "dropped": []}


class BatchTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        collection = root / "inspiration" / "vtt-maps" / "v1"
        (collection / "records").mkdir(parents=True)
        self.addCleanup(patch.stopall)
        patch.object(V, "ASSETS", root).start()
        patch.object(V, "COLL", collection).start()
        V.write_collection_card()
        self.record = {"id": "bridge", "title": "Bridge", "cells": [10, 5], "vtt": [], "variations": []}
        self.calls = []
        self.add_variation("day-gridded", "Day", True)
        self.add_variation("day-gridless", "Day", False)
        self.add_variation("night-gridless", "Night", False)

    def add_variation(self, identifier, look, gridded):
        path = V.COLL / "extracted" / f"{identifier}.png"
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(identifier.encode())
        digest = V.sha256(path)
        key = f"private/previews/{digest[:2]}/{digest[:16]}-1568.jpg"
        preview = V.safe_preview(V.ASSETS, key, create=True)
        preview.write_bytes(b"synthetic preview")
        variation = {"id": identifier, "look": look, "gridded": gridded,
                     "file": f"Maps/{path.name}", "bytes": path.stat().st_size, "sha256": digest, "format": "png",
                     "preview": key, "width_px": 100, "height_px": 50, "opaque_share": 1.0}
        self.record["variations"].append(variation)
        self.write_record()
        return variation

    def write_record(self):
        (V.COLL / "records" / "bridge.map.json").write_text(json.dumps(self.record))

    def qwen(self, items):
        for _, variation, _ in items:
            self.calls.append(variation["id"])
            yield answer()

    def failures(self, items):
        for _, variation, _ in items:
            self.calls.append(variation["id"])
            yield {}, {"status": "failed", "error": "output token cap"}

    def cards(self):
        return [json.loads(card_path(self.record, v).read_text()) for v in self.record["variations"]]

    def test_one_look_covers_every_variation_and_keeps_their_own_words(self):
        result = B.batch(qwen=self.qwen, fallback=False)
        self.assertEqual(result, {"looks": 1, "images": 3, "complete": 1, "fallback": 0, "failed": 0})
        self.assertEqual(self.calls, ["day-gridded"])
        cards = self.cards()
        self.assertEqual(len({card["id"] for card in cards}), 3)
        self.assertEqual(len({card["source"]["content_hash"] for card in cards}), 3)
        self.assertTrue(all(card["rights"]["uses"] == ["vision-input"] for card in cards))
        self.assertTrue(all(card["rights"]["processing"] == "local-only" for card in cards))
        self.assertIn("day", cards[0]["describe"]["hints"])
        self.assertIn("night", cards[2]["describe"]["hints"])
        self.assertNotIn("day", cards[2]["describe"]["hints"])

    def test_looked_at_picture_is_reused_after_regrouping(self):
        B.batch({"bridge:night-gridless"}, qwen=self.qwen, fallback=False)
        self.record["id"], self.record["title"] = "bridge-main", "Bridge main"
        (V.COLL / "records" / "bridge.map.json").unlink()
        (V.COLL / "records" / "bridge-main.map.json").write_text(json.dumps(self.record))
        self.assertEqual(B.batch(qwen=self.qwen, fallback=False)["complete"], 1)
        self.assertEqual(self.calls, ["night-gridless"])
        self.assertEqual(sorted(p.name for p in (V.COLL.parent / "cards").iterdir()), ["bridge", "bridge-main"])
        self.assertEqual(list((V.COLL.parent / "cards" / "bridge").iterdir()), [])

    def test_answers_from_another_machine_match_the_preview_bytes(self):
        jobs, answers = Path(self.tmp.name) / "jobs", Path(self.tmp.name) / "answers"
        self.assertEqual(B.write_jobs(jobs), {"jobs": 1})
        job = json.loads(jobs.read_text())
        tags, evidence = answer()
        evidence["attempts"] = [{"input": 1, "output": 2}]
        answers.write_text(json.dumps({"key": "0" * 64, "tags": tags, "evidence": evidence}) + "\n")
        self.assertEqual(B.batch(qwen=B.answers_arm(answers), fallback=False)["failed"], 1)
        answers.write_text(json.dumps({"key": job["key"], "tags": tags, "evidence": evidence}) + "\n")
        self.assertEqual(B.batch(qwen=B.answers_arm(answers), fallback=False)["complete"], 1)
        self.assertEqual(B.write_jobs(jobs), {"jobs": 0})

    def test_fallback_is_labelled_and_replaced_when_qwen_recovers(self):
        def clip(items):
            for _ in items:
                yield {"map_type": "castle", "description": "A castle in a forest"}, {}
        result = B.batch(qwen=self.failures, clip=clip)
        self.assertEqual(result["fallback"], 1)
        self.assertEqual(result["complete"], 0)
        self.assertTrue(all("clip-fallback" in card["provenance"]["describe"]["tool"] for card in self.cards()))
        for path in (V.COLL / "tags").rglob("*.tags.json"):
            cached = json.loads(path.read_text())
            self.assertEqual(cached["status"], "fallback")
            self.assertIn("levels", cached["empty_reasons"])
            self.assertTrue(A.complete_tags(cached["tags"], cached["empty_reasons"]))
        self.assertEqual(B.batch(qwen=self.qwen)["complete"], 1)
        self.assertTrue(all("qwen" in card["provenance"]["describe"]["tool"] for card in self.cards()))

    def test_cutoff_cannot_publish_and_preview_change_invalidates_old_result(self):
        self.assertEqual(B.batch(qwen=self.qwen, fallback=False)["complete"], 1)
        variation = self.record["variations"][0]
        V.safe_preview(V.ASSETS, variation["preview"]).write_bytes(b"changed preview")
        result = B.batch(qwen=self.failures, fallback=False)
        self.assertEqual(result["failed"], 1)
        self.assertEqual([c["status"] for c in self.cards()], ["draft"] * 3)

    def test_missing_preview_is_blocked_without_inference(self):
        self.assertEqual(B.batch(qwen=self.qwen, fallback=False)["complete"], 1)
        self.calls.clear()
        V.safe_preview(V.ASSETS, self.record["variations"][2]["preview"]).unlink()
        result = B.batch(qwen=self.qwen, fallback=False)
        self.assertEqual(result["failed"], 1)
        self.assertEqual(self.calls, [])
        self.assertEqual([c["status"] for c in self.cards()], ["draft"] * 3)

    def test_collection_without_vision_rights_never_reaches_model(self):
        path = V.COLL.parent / "collection.card.json"
        document = json.loads(path.read_text())
        document["rights"]["basis"][0]["uses"] = []
        path.write_text(json.dumps(document))
        with self.assertRaisesRegex(ValueError, "does not permit local vision"):
            B.batch(qwen=self.qwen)
        self.assertEqual(self.calls, [])

    def test_rejected_or_quarantined_collection_never_reaches_model(self):
        path = V.COLL.parent / "collection.card.json"
        document = json.loads(path.read_text())
        for status in ("rejected", "quarantined"):
            document["status"] = status
            path.write_text(json.dumps(document))
            with self.assertRaisesRegex(ValueError, "does not permit local vision"):
                B.batch(qwen=self.qwen)
        self.assertEqual(self.calls, [])

    def test_card_rights_written_by_model_are_ignored(self):
        path = V.COLL.parent / "collection.card.json"
        document = json.loads(path.read_text())
        document["provenance"]["rights"] = {"by": "model"}
        path.write_text(json.dumps(document))
        with self.assertRaisesRegex(ValueError, "does not permit local vision"):
            B.batch(qwen=self.qwen)
        self.assertEqual(self.calls, [])

    def test_quarantined_image_is_not_used_as_look_source(self):
        path = card_path(self.record, self.record["variations"][0])
        path.parent.mkdir(parents=True)
        path.write_text(json.dumps({"status": "quarantined"}))
        result = B.batch(qwen=self.qwen, fallback=False)
        self.assertEqual(result["failed"], 1)
        self.assertEqual(self.calls, [])
        self.assertEqual(json.loads(path.read_text())["status"], "quarantined")

    def test_unrecognised_selection_fails_before_loading_model(self):
        with self.assertRaisesRegex(ValueError, "unknown map variations"):
            B.batch({"bridge:missing"}, qwen=self.qwen)
        self.assertEqual(self.calls, [])

    def test_new_variation_reuses_the_look(self):
        self.record["variations"].pop(1)
        self.write_record()
        self.assertEqual(B.batch(qwen=self.qwen, fallback=False)["images"], 2)
        self.add_variation("day-gridless", "Day", False)
        self.assertEqual(B.batch(qwen=self.qwen, fallback=False)["images"], 3)
        self.assertEqual(self.calls, ["day-gridded"])
        self.assertEqual(len(self.cards()), 3)


if __name__ == "__main__":
    unittest.main()
