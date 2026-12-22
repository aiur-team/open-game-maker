import base64
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from catalogue_preview import complete_png, frame_preview, preview_path  # noqa: E402


class CataloguePreviewTest(unittest.TestCase):
    def test_offset_parts_individually_fill_frame_without_clipping(self):
        # A modular mesh can be small in world units and far from its rig's origin.
        points = [(4.20, 0.97, -0.9), (4.25, 1.07, 0.2), (4.22, 1.02, -0.1)]
        location, scale, far = frame_preview(points)
        self.assertAlmostEqual(location[0], 4.225)
        self.assertAlmostEqual(location[1], 1.02)
        self.assertAlmostEqual(scale, 0.12)
        for point in points:
            self.assertLess(abs(point[0] - location[0]), scale / 2)
            self.assertLess(abs(point[1] - location[1]), scale / 2)
            self.assertTrue(0 < location[2] - point[2] < far)

    def test_missing_or_empty_geometry_cannot_render(self):
        for points in ([], [(0, 1, 2)]):
            with self.assertRaises(ValueError):
                frame_preview(points)

    def test_resume_only_accepts_finished_png_and_safe_name(self):
        with tempfile.TemporaryDirectory() as temp:
            path = preview_path(temp, 'sk_part')
            self.assertFalse(complete_png(path))
            png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a/0cAAAAASUVORK5CYII=')
            path.write_bytes(png[:-12])
            self.assertFalse(complete_png(path))
            path.write_bytes(png)
            self.assertTrue(complete_png(path))
            with self.assertRaises(ValueError):
                preview_path(temp, '../elsewhere')


if __name__ == '__main__':
    unittest.main()
