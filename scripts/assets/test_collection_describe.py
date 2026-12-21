"""Collection style backfills preserve previously reviewed tags."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from collection_describe import merge_describe


class CollectionDescribe(unittest.TestCase):
    def test_tagged_motion_collection_can_gain_a_missing_neutral_style(self):
        card = {"status": "tagged", "describe": {"description": "Reviewed description"}, "provenance": {}}
        row = {"d": "Imported description", "o": ["animation"], "r": ["hero"], "e": [], "s": [],
               "sf": "any", "merge_only": True}
        updated = merge_describe(card, row, "2026-12-16T00:00:00Z")
        self.assertEqual(updated["describe"], {"description": "Reviewed description", "style_family": "any"})
        self.assertEqual(updated["status"], "tagged")
        self.assertEqual(updated["provenance"]["describe.style_family"]["tool"], "merge_collection_tags@0.1")

        updated["describe"]["style_family"] = "pixel-art"
        self.assertEqual(merge_describe(updated, row, ""), updated)
        card["provenance"]["describe.style_family"] = {"locked": True}
        self.assertEqual(merge_describe(card, row, ""), card)


if __name__ == "__main__":
    unittest.main()
