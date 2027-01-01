"""The still previews and the empty-render check. Needs the image Python: gm py -- -I scripts/assets/test_catalogue_stills.py"""
import json
import struct
import sys
import tempfile
import unittest
from pathlib import Path
from subprocess import CompletedProcess
from unittest import mock

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import catalogue_previews as previews  # noqa: E402
import catalogue_stills as stills  # noqa: E402

FONT = (HERE.parents[1] / "apps/web/design-parity/fonts/Nunito.ttf").read_bytes()


def with_letters(letters):
    """Nunito with glyphs for these letters only, as many display fonts come."""
    first, last = min(map(ord, letters)), max(map(ord, letters))
    glyphs = [40 + code - first if chr(code) in letters else 0 for code in range(first, last + 1)]
    table = struct.pack(f">HHHHIHHHHH{len(glyphs)}H", 0, 1, 3, 1, 12, 6, 10 + 2 * len(glyphs), 0, first, len(glyphs), *glyphs)
    font = FONT + bytes(-len(FONT) % 4)
    entry = font.index(b"cmap", 12)
    return font[:entry + 8] + struct.pack(">II", len(font), len(table)) + font[entry + 16:] + table


def with_em(units):
    """Nunito drawn on another em square: at the same point size its letters come out larger or smaller."""
    at = struct.unpack(">I", FONT[FONT.index(b"head", 12) + 8:][:4])[0] + 18
    return FONT[:at] + struct.pack(">H", units) + FONT[at + 2:]


def ink(image):
    """Rows and columns that are not paper."""
    return np.nonzero(np.abs(np.asarray(image).astype(int) - stills.PAPER).max(axis=2) > 40)


def clip(*curves, sample=60):
    """A .anim file of position curves, each a list of (time, (x, y, z)) or (time, number)."""
    lines = ["AnimationClip:", "  m_PositionCurves:"]
    for keys in curves:
        lines += ["  - serializedVersion: 2", "    curve:", "      serializedVersion: 2", "      m_Curve:"]
        for time, value in keys:
            shown = f"{{x: {value[0]}, y: {value[1]},\n          z: {value[2]}}}" if isinstance(value, tuple) else value
            lines += ["      - serializedVersion: 3", f"        time: {time}", f"        value: {shown}", "        inSlope: 0"]
        lines += ["      m_PreInfinity: 2", "    path: Root"]
    return "\n".join([*lines, f"  m_SampleRate: {sample}"])


class Stills(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def write(self, name, content):
        path = self.root / name
        path.write_bytes(content if isinstance(content, bytes) else content.encode())
        return path

    def test_a_specimen_fills_the_tile_whatever_size_the_font_claims(self):
        for units in (300, 1000, 4000):
            with self.subTest(units=units):
                rows, columns = ink(stills.specimen(self.write("font.ttf", with_em(units))))
                self.assertGreater(rows.max() - rows.min(), 400)
                self.assertGreater(columns.max() - columns.min(), 300)
                self.assertGreaterEqual(min(rows.min(), columns.min()), 16)
                self.assertLessEqual(max(rows.max(), columns.max()), stills.SIZE - 16)

    def test_a_specimen_leaves_out_letters_the_font_lacks(self):
        rows, _ = ink(stills.specimen(self.write("capitals.ttf", with_letters("ABCDEFGHIJKLM"))))
        # The first alphabet row ends above 302; the rows for the missing letters would show boxes below it.
        self.assertLess(rows.max(), 302)

    def test_a_font_without_latin_letters_is_reported(self):
        with self.assertRaisesRegex(ValueError, "no Latin letter"):
            stills.specimen(self.write("symbols.ttf", with_letters("!#%")))

    def axis_heights(self, *curves):
        pixels = np.asarray(stills.curves(self.write("clip.anim", clip(*curves)))).astype(int)
        heights = []
        for colour in (*stills.AXES, stills.INK):
            rows, _ = np.nonzero(np.abs(pixels - colour).max(axis=2) < 30)
            heights.append(int(rows.max() - rows.min()) if rows.size else 0)
        return heights

    def test_a_small_move_looks_small_beside_a_big_one(self):
        x, y, z, _ = self.axis_heights([(0, (0, 0, 0)), (1, (10, 1, 0))])
        self.assertGreater(x, 300)
        self.assertLess(y, x / 5)
        self.assertLess(z, y)

    def test_a_clip_that_mixes_moves_and_plain_numbers_is_drawn(self):
        x, _, _, number = self.axis_heights([(0, (0, 0, 0)), (1, (10, 1, 0))], [(0, 40), (1, 39)])
        self.assertGreater(x, 300)
        self.assertGreater(number, 300)

    def test_a_clip_without_curves_is_reported(self):
        with self.assertRaisesRegex(ValueError, "no curves"):
            stills.curves(self.write("empty.anim", clip()))

    def test_a_sky_brighter_than_white_keeps_its_shapes(self):
        sky = np.linspace(0.5, 40, 100 * 100 * 3).reshape(100, 100, 3)
        shown = stills.tone_map(sky, False)
        self.assertLess((shown > 0.98).mean(), 0.05)
        self.assertGreater(shown.max() - shown.min(), 0.4)

    def test_a_normal_map_keeps_its_stored_numbers(self):
        stored = np.full((2, 2, 3), 0.5)
        np.testing.assert_array_equal(stills.tone_map(stored, True), stored)
        self.assertGreater(stills.tone_map(stored, False).min(), 0.7)
        self.assertTrue(stills.DATA_MAP.search("T_Rock_Normal"))
        self.assertFalse(stills.DATA_MAP.search("T_Rock_BaseColor"))

    def test_a_mask_kept_in_the_alpha_of_a_white_picture_is_shown(self):
        ramp = np.tile(np.arange(256, dtype="uint8"), (256, 1))
        white, noise = np.full_like(ramp, 255), ramp.T
        for name, colour, expected in (("mask", white, ramp), ("photo", noise, noise)):
            path = self.root / f"{name}.tga"
            Image.fromarray(np.dstack([colour, colour, colour, ramp])).save(path)
            np.testing.assert_array_equal(np.asarray(stills.picture(path))[..., 0], expected)

    def test_what_nothing_can_draw_is_reported_not_raised(self):
        self.write("broken.tga", "not a picture")
        for source, reason in ((None, "without a source"), ("rock.blend", "nothing draws .blend"), ("broken.tga", "cannot identify")):
            with self.subTest(source):
                [drawing] = previews.plan([previews.Asset("t1:demo/rock@v1", "model", "demo", source)])
                self.assertIn(reason, previews.draw_still(self.root, drawing))

    def render(self, finished, returncode=0, stdout=None):
        """Run a batch of three models; `finished` maps each one the renderer got to onto whether it drew anything."""
        (self.root / "packs/demo/thumbnails").mkdir(parents=True)
        source = "packs/demo/v1/extracted/{}.fbx"
        assets = [previews.Asset(f"t1:demo/{name}@v1", "model", "demo", source.format(name)) for name in ("rock", "nothing", "tree")]
        drawings = previews.plan(assets)

        def renderer(*_, **__):
            for name, visible in finished.items():
                image = Image.new("RGB", (512, 512), stills.PAPER)
                if visible:
                    image.paste((90, 90, 90), (200, 200, 220, 220))
                image.save(self.root / f"packs/demo/thumbnails/{name}.png")
            lines = "\n".join(json.dumps({"ok": True}) for _ in finished) if stdout is None else stdout
            return CompletedProcess([], returncode, lines, "out of memory")

        with mock.patch.object(previews.subprocess, "run", renderer):
            errors = previews.render_batch(self.root, [(drawing, drawing.assets[0]) for drawing in drawings])
        return {Path(output).stem: error for output, error in errors.items()}, sorted(path.stem for path in self.root.rglob("*.png"))

    def test_an_empty_render_is_reported_and_not_kept(self):
        errors, kept = self.render({"rock": True, "nothing": False, "tree": True})
        self.assertEqual(errors, {"nothing": "the render is empty"})
        self.assertEqual(kept, ["rock", "tree"])

    def test_a_renderer_that_dies_keeps_what_it_finished(self):
        errors, kept = self.render({"rock": True, "nothing": False}, returncode=1, stdout="")
        self.assertEqual(errors, {"nothing": "the render is empty", "tree": "out of memory"})
        self.assertEqual(kept, ["rock"])

    def test_a_very_dark_model_is_drawn_again_in_more_light_and_a_black_one_in_clay(self):
        source = "packs/demo/v1/extracted/{}.glb"
        drawings = previews.plan([previews.Asset(f"t1:demo/{name}@v1", "model", "demo", source.format(name)) for name in ("coal", "dusk", "rock")])
        (self.root / "packs/demo/thumbnails").mkdir(parents=True, exist_ok=True)
        again = []

        def renderer(command, **_):
            jobs = json.loads(Path(command[-1]).read_text(encoding="utf-8"))
            again.extend((Path(job["path"]).stem, job["finish"]) for job in jobs if job["finish"])
            for job in jobs:
                image = Image.new("RGB", (512, 512), stills.PAPER)
                seen = "rock" in job["path"] or job["finish"] == "clay" or (job["finish"] and "dusk" in job["path"])
                image.paste((90, 90, 90) if seen else (5, 5, 5), (200, 200, 220, 220))
                image.save(self.root / job["output"])
            return CompletedProcess([], 0, "\n".join(json.dumps({"ok": True}) for _ in jobs), "")

        with mock.patch.object(previews.subprocess, "run", renderer):
            self.assertEqual(previews.render_batch(self.root, [(drawing, drawing.assets[0]) for drawing in drawings]), {})
        self.assertEqual(again, [("coal", "bright"), ("dusk", "bright"), ("coal", "clay")])


if __name__ == "__main__":
    unittest.main()
