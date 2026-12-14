"""Pack colours (#1195). The TRELLIS goblin rendered tan and red where the pack's goblin is green and brown; Kevin approved
moving it onto the pack's palette (2026-12-10) because finish C's hard bands survived. So: the colours must move to the
pack's, every band must stay one flat colour, and the silhouette must not change."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import numpy as np
from PIL import Image
from skimage.color import rgb2lab

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from pack_colours import pack_colours  # noqa: E402


def sprite(colours, seed=0):
    """A 32 px figure in hard bands: each material a block of 2 flat shades (light top, dark bottom)."""
    rng = np.random.default_rng(seed)
    a = np.zeros((32, 32, 4), np.uint8)
    rows = np.array_split(np.arange(4, 28), len(colours))
    for band_rows, colour in zip(rows, colours):
        half = len(band_rows) // 2
        a[band_rows[:half], 8:24, :3] = colour
        a[band_rows[half:], 8:24, :3] = (np.array(colour) * 0.6).astype(np.uint8)
    a[4:28, 8:24, 3] = 255
    a[4 + rng.integers(0, 3), 8, 3] = 0  # a notch, so alpha is not a plain box
    return a


REBUILD = [(214, 170, 130), (190, 40, 40), (90, 70, 50)]  # tan skin, red shirt, dark trousers
PACK = [(110, 160, 70), (120, 85, 50), (70, 55, 45)]  # green skin, brown tunic, dark trousers


def mean_ab(images):
    px = np.concatenate([i.reshape(-1, 4) for i in images])
    return rgb2lab(px[px[:, 3] > 128][:, :3][None] / 255)[0][:, 1:].mean(0)


class PackColoursTest(unittest.TestCase):
    def setUp(self):
        self.frames = [sprite(REBUILD, seed) for seed in range(3)]
        self.refs = [sprite(PACK, 9)]
        self.out = pack_colours(self.frames, self.refs, k=3)

    def test_colours_move_to_the_pack(self):
        before = np.linalg.norm(mean_ab(self.frames) - mean_ab(self.refs))
        after = np.linalg.norm(mean_ab(self.out) - mean_ab(self.refs))
        self.assertLess(after, before / 3, (before, after))

    def test_bands_stay_flat(self):
        """Pixels that shared a colour still share one: one shift per material, never a per-pixel gradient."""
        for src, dst in zip(self.frames, self.out):
            opaque = src[..., 3] > 128
            for colour in np.unique(src[opaque][:, :3], axis=0):
                where = (src[..., :3] == colour).all(-1) & opaque
                self.assertEqual(len(np.unique(dst[where][:, :3], axis=0)), 1, colour)

    def test_alpha_untouched(self):
        for src, dst in zip(self.frames, self.out):
            np.testing.assert_array_equal(src[..., 3], dst[..., 3])

    def test_cli_writes_every_frame(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            (tmp / 'in').mkdir()
            for i, frame in enumerate(self.frames):
                Image.fromarray(frame).save(tmp / 'in' / f'goblin_{i}.png')
            Image.fromarray(self.refs[0]).save(tmp / 'ref.png')
            subprocess.run([sys.executable, str(ROOT / 'scripts' / 'pack_colours.py'), str(tmp / 'in'), str(tmp / 'out'),
                            '--refs', str(tmp / 'ref.png'), '--materials', '3'], check=True)
            self.assertEqual(sorted(p.name for p in (tmp / 'out').glob('*.png')), ['goblin_0.png', 'goblin_1.png', 'goblin_2.png'])


if __name__ == '__main__':
    unittest.main()
