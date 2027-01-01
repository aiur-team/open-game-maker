"""Checks for living_water.py on made-up art (run with `gm py --`): what makes a reflection wrong is a lost draw order or foot line."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import living_water  # noqa: E402

SIZE = (160, 240)


def made_up_scene(folder, count=60):
    """A river down the middle, and blocks of random size and colour with a soft painted shadow."""
    rng = np.random.default_rng(7)
    ground = np.full((SIZE[1], SIZE[0], 3), (96, 120, 60), 'u1')
    water = np.zeros((SIZE[1], SIZE[0]), 'u1')
    water[:, 50:110] = 255
    ground[water > 0] = (40, 90, 110)
    Image.fromarray(ground).save(folder / 'ground.png')
    Image.fromarray(water).save(folder / 'water.png')
    things = []
    for i, foot in enumerate(sorted(rng.integers(40, 236, count).tolist())):
        w, h = (int(v) for v in rng.integers(8, 30, 2))
        px = np.zeros((h, w + 4, 4), 'u1')
        px[:, :w] = (*rng.integers(80, 250, 3), 255)
        px[-3:, w:] = (0, 0, 0, 140)
        Image.fromarray(px).save(folder / f'thing{i}.png')
        things.append({'image': f'thing{i}.png', 'at': [int(rng.integers(0, SIZE[0] - w - 4)), foot - h]})
    light = {'name': 'lamp', 'at': [80, 150], 'height': 30, 'color': '#ffac54', 'power': 3, 'range': 110, 'glow': 0.7}
    scene = {'size': SIZE, 'ground': 'ground.png', 'water': 'water.png', 'things': things, 'light': light}
    (folder / 'scene.json').write_text(json.dumps(scene))
    return scene


class LivingWater(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.folder = Path(cls.tmp.name)
        cls.scene = made_up_scene(cls.folder)
        living_water.plan(cls.folder / 'scene.json', cls.folder / 'out', 28, 0.15)
        cls.stage = json.loads((cls.folder / 'out/stage.json').read_text())

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_cards_fit_the_shader_and_repaint_the_scene(self):
        self.assertLessEqual(len(self.stage['actors']), 28)
        want, got = (Image.new('RGBA', SIZE) for _ in range(2))
        for thing in self.scene['things']:
            image = Image.fromarray(living_water.hard_sprite(Image.open(self.folder / thing['image'])))
            want.paste(image, tuple(thing['at']), image)
        for card in self.stage['actors']:
            image = Image.open(self.folder / 'out' / card['source'])
            left, top = card['at'][0] - card['pivot'][0], card['at'][1] - card['pivot'][1]
            got.paste(image, (left, top), image)
        self.assertEqual(want.tobytes(), got.tobytes())

    def test_painted_shadow_is_gone(self):
        px = living_water.hard_sprite(Image.open(self.folder / 'thing0.png'))
        self.assertEqual(px[-1, -1, 3], 0)
        self.assertEqual(set(np.unique(px[..., 3])), {0, 255})

    def test_ripples_touch_only_water_and_loop(self):
        water = np.asarray(Image.open(self.folder / 'water.png')) > 127
        first, later, again = (np.asarray(living_water.ripple(water, p, 0.15)) for p in (0, 3, 12))
        self.assertTrue((first[~water][:, 3] == 0).all())
        self.assertFalse((first == later).all())
        self.assertTrue((first == again).all())


if __name__ == '__main__':
    unittest.main()
