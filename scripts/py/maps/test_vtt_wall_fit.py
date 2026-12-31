import importlib.util
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from vtt_wall_fit import walls_fit

ROOMS = [[(2, 2), (12, 2), (12, 9), (2, 9), (2, 2)], [(7, 2), (7, 9)], [(12, 5), (17, 5), (17, 13), (9, 13), (9, 9)]]


@unittest.skipUnless(importlib.util.find_spec("PIL") and importlib.util.find_spec("numpy"), "image worker dependencies")
class WallFit(unittest.TestCase):
    def picture(self):
        import random
        from PIL import Image, ImageDraw
        random.seed(3)
        im = Image.new("RGB", (20 * 40, 15 * 40), "#665544")
        pen = ImageDraw.Draw(im)
        for _ in range(60):  # furniture, so that the walls are not the only edges
            x, y = random.randrange(760), random.randrange(560)
            pen.rectangle((x, y, x + 25, y + 18), fill=random.choice(["#887766", "#554433", "#776655"]))
        for line in ROOMS:
            pen.line([(x * 40, y * 40) for x, y in line], fill="#111111", width=6)
        return im

    def test_walls_on_the_drawing_fit(self):
        self.assertTrue(walls_fit(self.picture(), ROOMS, 40))

    def test_shifted_walls_do_not_fit_even_inside_the_picture(self):
        """A game would block its players in the middle of a room."""
        moved = [[(x + 1.5, y + 1.6) for x, y in line] for line in ROOMS]
        self.assertFalse(walls_fit(self.picture(), moved, 40))

    def test_walls_far_outside_do_not_fit(self):
        self.assertFalse(walls_fit(self.picture(), [[(x + 9, y) for x, y in line] for line in ROOMS], 40))

    def test_a_cut_out_needs_its_walls_at_the_best_place(self):
        """Shifted walls can still catch the outline of a ship: a good score alone is not enough there."""
        cut_out = self.picture().convert("RGBA")
        cut_out.paste((0, 0, 0, 0), (0, 0, 60, 600))
        self.assertTrue(walls_fit(cut_out, ROOMS, 40))
        with mock.patch("vtt_wall_fit.wall_score", return_value=(8.0, 3.0)):
            self.assertFalse(walls_fit(cut_out, ROOMS, 40))
            self.assertTrue(walls_fit(self.picture(), ROOMS, 40))

    def test_a_map_without_walls_is_fine(self):
        self.assertTrue(walls_fit(self.picture(), [], 40))


if __name__ == "__main__":
    unittest.main()
