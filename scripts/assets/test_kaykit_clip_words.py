"""The KayKit clip words of the card pipeline. A pack adapter that classifies the same clips compares its own table with
the same two files, so the two agree without reading each other."""
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import preprocess_kaykit as kaykit  # noqa: E402


class ClipWords(unittest.TestCase):
    def test_holds_the_shared_table(self):
        shared = json.loads((HERE / "data" / "kaykit-clip-words.json").read_text())
        self.assertEqual(shared["words"], [[clip, list(words)] for clip, words in kaykit.CLIP_WORDS])
        self.assertEqual(shared["loops"], sorted(kaykit.LOOP_CLIPS))

    def test_classes_every_catalog_clip_the_way_its_card_does(self):
        cards = json.loads((HERE / "data" / "kaykit-clip-cards.json").read_text())["cards"]
        recorded = [clip for card in cards for clip in card["anim"]["clips"]]
        self.assertEqual((len(cards), len(recorded)), (36, 374))
        measured = kaykit.clips([{"name": clip["name"], "duration": 1} for clip in recorded])
        words = {clip["name"]: (clip["canonical"], clip["loop"]) for clip in measured}
        self.assertEqual({clip["name"]: (clip["canonical"], clip["loop"]) for clip in recorded}, words)


if __name__ == "__main__":
    unittest.main()
