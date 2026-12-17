import json
import subprocess
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from PIL import Image

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'style-check.py'


def wall(*, texture=True, shift=0, blue=False, width=54, rim_tone=45):
    y, x = np.indices((96, 96))
    x = x - shift
    mask = (x >= 20) & (x < 20 + width) & (y >= 22) & (y < 72)
    rim = mask & ((x == 20) | (x == 19 + width) | (y == 22) | (y == 71))
    tone = 75 + 24 * (y > 36) + 24 * (y > 55)
    if texture:
        tone += 16 * ((x // 4 + y // 3) % 2)
    tone[rim] = rim_tone
    image = np.full((96, 96, 4), [255, 0, 255, 0], dtype=np.uint8)
    rgb = np.stack([tone + 15, tone, tone - 10], axis=-1)
    if blue:
        rgb = np.stack([tone - 30, tone + 20, tone + 100], axis=-1)
    image[mask, :3] = rgb[mask]
    image[mask, 3] = 255
    return image


class RenderStyleTests(unittest.TestCase):
    def setUp(self):
        scratch = TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.scratch = Path(scratch.name)

    def check(self, candidate, *references):
        paths = []
        for index, pixels in enumerate((candidate, *references)):
            filename = self.scratch / f'{index}.png'
            Image.fromarray(pixels).save(filename)
            paths.append(str(filename))
        return subprocess.run(
            [sys.executable, '-I', SCRIPT, '--render', '--json', *paths], capture_output=True, text=True,
        )

    def test_matches_one_coherent_reference(self):
        candidate = wall(shift=7)
        candidate[candidate[..., 3] == 0, :3] = 0
        result = self.check(candidate, wall(blue=True), wall())
        self.assertEqual(result.returncode, 0, result.stderr)
        report = json.loads(result.stdout)
        self.assertTrue(report['passed'])
        best = report['comparisons'][report['best_reference']]
        self.assertEqual(Path(best['reference']).name, '2.png')
        self.assertEqual(best['scores'], dict.fromkeys(
            ['palette', 'outline', 'texture_density', 'shading_bands', 'silhouette'], 100,
        ))

    def test_large_untextured_faces_fail_despite_outline_and_light_bands(self):
        result = self.check(wall(texture=False), wall())
        self.assertEqual(result.returncode, 1, result.stderr)
        report = json.loads(result.stdout)
        self.assertFalse(report['passed'])
        failures = report['comparisons'][0]['failures']
        self.assertIn('texture_density', failures)
        self.assertNotIn('outline', failures)
        self.assertNotIn('silhouette', failures)

    def test_shade_seams_do_not_count_as_texture_against_a_sparse_original(self):
        flat = wall(texture=False)
        original = flat.copy()
        for y, x in [(30, 30), (45, 42), (62, 57)]:
            original[y:y + 3, x:x + 4, :3] += 22
        result = self.check(flat, original)
        self.assertEqual(result.returncode, 1, result.stderr)
        comparison = json.loads(result.stdout)['comparisons'][0]
        self.assertTrue(comparison['flat_surface'])
        self.assertIn('texture_density', comparison['failures'])

    def test_wrong_palette_fails_at_identical_shape_and_texture(self):
        result = self.check(wall(blue=True), wall())
        self.assertEqual(result.returncode, 1, result.stderr)
        failures = json.loads(result.stdout)['comparisons'][0]['failures']
        self.assertIn('palette', failures)
        self.assertNotIn('texture_density', failures)

    def test_silhouette_and_outline_flag_a_thin_piece_with_a_bright_rim(self):
        result = self.check(wall(width=10, rim_tone=110), wall())
        self.assertEqual(result.returncode, 1, result.stderr)
        failures = json.loads(result.stdout)['comparisons'][0]['failures']
        self.assertIn('silhouette', failures)
        self.assertIn('outline', failures)
        self.assertNotIn('texture_density', failures)

    def test_opaque_or_mismatched_inputs_are_errors(self):
        opaque = wall()
        opaque[..., 3] = 255
        result = self.check(opaque, wall())
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn('transparent', result.stderr)
        result = self.check(wall(), wall()[:84])
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn('canvas', result.stderr)


if __name__ == '__main__':
    unittest.main()
