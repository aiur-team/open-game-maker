"""Regression tests for complete map tags without loading the local model."""
import json
import sys
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vtt_qwen as Q
import vtt_tag_arms as A


def raw_response(fields=Q.FIELDS):
    raw = {field: None for field in fields}
    raw.update({field: value for field, value in {
        "map_type": "town", "settings": "fantasy, medieval", "environments": "town, village, city",
        "features": ["Bridge", "road"], "structures": ["market", "street", "bridge"],
        "weather": [], "levels": 1, "rooms_est": 0,
        "description": "A town with a stone bridge and market.",
    }.items() if field in raw})
    return raw


class ResponseTest(unittest.TestCase):
    def test_comma_separated_values_and_explicit_empty_fields(self):
        tags, reasons, dropped = Q.validate_response(json.dumps(raw_response()), Q.FIELDS, 200, 600)
        self.assertEqual(tags["settings"], ["fantasy", "medieval"])
        self.assertEqual(tags["environments"], ["town", "village", "city"])
        self.assertEqual(tags["features"], ["bridge", "road"])
        self.assertEqual(tags["weather"], [])
        self.assertEqual(tags["season"], None)
        self.assertEqual(tags["rooms_est"], 0)
        self.assertEqual(reasons["weather"], "model found no applicable visible values")
        self.assertEqual(reasons["season"], "model could not determine from image")
        self.assertNotIn("rooms_est", reasons)
        self.assertFalse(dropped)
        self.assertTrue(Q.complete_tags(tags, reasons))
        del reasons["season"]
        self.assertFalse(Q.complete_tags(tags, reasons))

    def test_rejects_token_cap_even_if_json_is_complete(self):
        with self.assertRaisesRegex(Q.QwenTagError, "token cap"):
            Q.validate_response(json.dumps(raw_response()), Q.FIELDS, 600, 600)

    def test_rejects_looping_cutoff_instead_of_salvaging_early_fields(self):
        text = '{"map_type":"town","structures":[' + '"market","street","bridge","gate",' * 16
        with self.assertRaisesRegex(Q.QwenTagError, "repeated output"):
            Q.validate_response(text, Q.FIELDS, 300, 600, repeated=True)
        with self.assertRaisesRegex(Q.QwenTagError, "invalid JSON"):
            Q.validate_response(text, Q.FIELDS, 300, 600)
        self.assertTrue(Q.repeated_suffix([1, 2, 3, 4, 5] * 3))
        self.assertFalse(Q.repeated_suffix([1, 2, 3, 4, 5] * 2))

    def test_rejects_missing_duplicate_and_invalid_fields(self):
        for text in ('{"season":"none","season":"spring"}', '{"style":"painted"}',
                     '{"season":"banana"}', '{"season":[]}'):
            with self.subTest(text=text), self.assertRaises(Q.QwenTagError):
                Q.validate_response(text, ("season",), 20, 100)

    def test_rejects_invalid_count_types(self):
        for value in (True, 1.5, -1, "n/a"):
            with self.subTest(value=value), self.assertRaisesRegex(Q.QwenTagError, "invalid count"):
                Q.validate_response(json.dumps({"levels": value}), ("levels",), 20, 100)

    def test_retries_groups_then_only_failed_group_fields(self):
        calls = [Q.FIELDS, Q.GROUPS[0], *((field,) for field in Q.GROUPS[0]), Q.GROUPS[1]]
        responses = iter(calls)

        def generate(prompt, limit):
            fields = next(responses)
            if fields in (Q.FIELDS, Q.GROUPS[0]):
                return '{"structures":[' + '"bridge","market",' * 50, 600, limit, False
            return json.dumps(raw_response(fields)), 80, 20, False

        tags, evidence = Q.tag_image(generate)
        self.assertTrue(Q.complete_tags(tags, evidence["empty_reasons"]))
        self.assertEqual(evidence["status"], "complete")
        self.assertEqual([a["fields"] for a in evidence["attempts"]], [list(f) for f in calls])
        self.assertIn("error", evidence["attempts"][0])
        self.assertIn("error", evidence["attempts"][1])
        self.assertNotIn("error", evidence["attempts"][-1])

    def test_one_endless_list_is_left_empty_with_its_reason(self):
        """The model never finishes "features" on some busy maps; the map must still be found by everything else."""
        def generate(prompt, limit):
            asked = [f for f in Q.FIELDS if f"\n{f} (" in prompt or f"\n{f}:" in prompt]
            if "features" in asked:
                return '{"features":["altar",', limit, limit, False
            return json.dumps(raw_response(asked)), 80, 20, False

        tags, evidence = Q.tag_image(generate)
        self.assertEqual((evidence["status"], tags["features"]), ("complete", []))
        self.assertEqual(evidence["empty_reasons"]["features"], "model did not finish this list")
        self.assertTrue(tags["map_type"] and tags["description"])
        self.assertTrue(Q.complete_tags(tags, evidence["empty_reasons"]))

    def test_failed_retries_never_return_partial_tags(self):
        tags, evidence = Q.tag_image(lambda prompt, limit: ('{"map_type":"town",', 50, limit, False))
        self.assertEqual(tags, {})
        self.assertEqual(evidence["status"], "failed")
        self.assertEqual(len(evidence["attempts"]), 3)

    def test_generation_runs_inside_the_cpu_precision_mode(self):
        # Outside it, one map costs about an hour of CPU on the NUC and new maps pile up in intake.
        active = []

        @contextmanager
        def float_products():
            active.append(True)
            yield
            active.pop()

        tagger = Q.QwenTagger.__new__(Q.QwenTagger)
        tagger.torch, tagger.ip, tagger.criteria_list = MagicMock(), MagicMock(merge_size=2), MagicMock()
        tagger.tok, tagger.model, tagger.device = MagicMock(), MagicMock(), "cpu"
        tagger.stop_repeating = lambda length: MagicMock(repeated=False)
        tagger.float_products = float_products
        tagger.tok.return_value.to.return_value = {"input_ids": MagicMock(shape=(1, 5))}
        tagger.tok.batch_decode.return_value = [json.dumps(raw_response())]
        seen = []
        tagger.model.generate.side_effect = lambda **kwargs: seen.append(bool(active)) or MagicMock()
        _, evidence = tagger.tag(MagicMock())
        self.assertEqual(evidence["status"], "complete")
        self.assertEqual(seen, [True])

    def test_failed_bakeoff_rerun_writes_only_failure_record(self):
        record = {"id": "test-map"}
        variant = {"id": "day"}
        with tempfile.TemporaryDirectory() as tmp:
            stale = Path(tmp) / "test-map__day.tags.json"
            stale.write_text('{"tags":{"map_type":"town"}}')
            failure = {"status": "failed", "error": "output token cap", "attempts": []}
            arms = {"qwen": (lambda items: iter([({}, failure)]), Q.MODEL, [])}
            args = ["vtt_tag_arms.py", "qwen", "--select", "test-map:day", "--out", tmp]
            with patch.object(A, "ARMS", arms), patch.object(A, "selected", return_value=[(record, variant)]), \
                    patch.object(sys, "argv", args):
                self.assertEqual(A.main(), 1)
            self.assertEqual(list(Path(tmp).glob("*.tags.json")), [])
            self.assertTrue((Path(tmp) / "test-map__day.previous.json").exists())
            self.assertEqual(json.loads((Path(tmp) / "test-map__day.failed.json").read_text()), failure)


if __name__ == "__main__":
    unittest.main()
