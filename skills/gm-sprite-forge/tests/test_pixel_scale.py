"""One pixel-scale contract for every 3D-to-sprite path (#2337): the formula and the refusal."""
import math
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from pixel_scale import UNIT_PX, pack_scale  # noqa: E402


class PixelScale(unittest.TestCase):
    def test_a_character_of_the_pack_ref_height_stands_hero_px_tall(self):
        for hero_px, ref_height in ((43, 2.40), (62, 2.40), (43, 0.78), (43, 2.71)):
            on_screen = ref_height * pack_scale(hero_px, ref_height) * UNIT_PX * math.sin(math.radians(60))
            self.assertAlmostEqual(on_screen, hero_px)

    def test_one_scale_per_pack_whatever_the_model(self):
        # KayKit: a 2.40 character and a prop share the pack scale, so a Large character stays larger.
        scale = pack_scale(43, 2.40)
        self.assertAlmostEqual(3.12 / 2.40 * 43, 3.12 * scale * UNIT_PX * math.sin(math.radians(60)))

    def test_a_missing_pack_ref_height_is_an_error_naming_the_field(self):
        for missing in (0, 0.0, None, -1):
            with self.assertRaises(ValueError) as caught:
                pack_scale(43, missing)
            self.assertIn('collection_info.ref_height', str(caught.exception))


if __name__ == '__main__':
    unittest.main()
