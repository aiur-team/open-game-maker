"""Exercise the production candidates with synthetic sprites, never licensed pack pixels."""

import hashlib
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import env_variety_production as production  # noqa: E402

try:
    import numpy as np
    from PIL import Image
    import env_variety_validate as validator
except ImportError:  # The standard Python gate need not have the image environment.
    np = None

REVISION = "1206-v1"
RECIPES = production.recipes(REVISION)


class LineupTest(unittest.TestCase):
    def test_revision_changes_every_candidate_identity(self):
        first = {recipe["id"] for recipe in RECIPES}
        second = {recipe["id"] for recipe in production.recipes("1206-v2")}
        self.assertEqual(len(first), 5)
        self.assertTrue(first.isdisjoint(second))
        with self.assertRaises(SystemExit):
            production.main(["lineup", "--revision", "../invalid"])

    def test_plan_pairs_all_facings_with_room_for_full_sprites(self):
        plan = production.lineup(REVISION)
        checked_in = json.loads((HERE / "env-variety" / "graveyard-plan.json").read_text())
        self.assertEqual(checked_in, plan)
        for recipe in RECIPES:
            shot = plan[recipe["id"]]
            extras, camera = shot["extras"], shot["camera"]
            matches = {(item["asset"], item["facing"]) for item in extras}
            for facing in "NESW":
                self.assertIn((f"pack:{recipe['from'][0]}", facing), matches)
                self.assertIn((f"variant:{recipe['id']}", facing), matches)
            for width, height in ((390, 844), (1440, 900)):
                zoom = min(width / camera["width"], height / camera["height"])
                left, right = camera["x"] - width / zoom / 2, camera["x"] + width / zoom / 2
                top, bottom = camera["y"] - height / zoom / 2, camera["y"] + height / zoom / 2
                for item in extras:
                    x = 9 * 64 + (item["x"] - item["y"]) * 64
                    y = 64 + (item["x"] + item["y"]) * 32
                    self.assertTrue(left <= x - 128 and x + 128 <= right, (item, width))
                    self.assertTrue(top <= y - 208 and y + 48 <= bottom, (item, height))


@unittest.skipIf(np is None, "needs NumPy, SciPy and Pillow (run with the managed image Python)")
class ProductionTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.env = self.root / "packs" / "synthetic" / "1" / "extracted" / "Environment"
        self.env.mkdir(parents=True)
        self.out = self.root / "sets" / "env-variety" / "1206"
        for name in {"Ground A2", *(recipe["from"][0] for recipe in RECIPES)}:
            for index, facing in enumerate("NESW"):
                rgba = np.zeros((256, 256, 4), dtype=np.uint8)
                colour = (30, 100 + index, 40, 255) if name == "Ground A2" else (90 + index, 90, 90, 255)
                rgba[130:208, 105:151] = colour
                Image.fromarray(rgba).save(self.env / f"{name}_{facing}.png")

    def build(self, *ids, revision=REVISION):
        args = ["build", str(self.env), str(self.out), "--revision", revision]
        if ids:
            args.extend(["--only", *ids])
        return production.main(args)

    def validate(self, root=None, revision=REVISION):
        return production.main(["validate", str(self.env), str(root or self.out), "--revision", revision])

    def test_build_records_sources_and_preserves_originals(self):
        recipe = RECIPES[0]
        originals = {path: hashlib.sha256(path.read_bytes()).hexdigest() for path in self.env.iterdir()}
        self.assertEqual(self.build(recipe["id"]), 0)
        variant = self.out / recipe["id"]
        metadata = json.loads((variant / "recipe.json").read_text())
        self.assertEqual(metadata["generator"], "scripts/assets/env_variety_production.py")
        self.assertIsNone(metadata["model"])
        self.assertFalse(metadata["ai_generated"])
        self.assertEqual(metadata["cost_usd"], 0)
        self.assertIn("synthetic/Environment/Stone A4_<N|E|S|W>.png", metadata["derived_from"])
        self.assertIn("synthetic/Environment/Ground A2_<N|E|S|W>.png", metadata["derived_from"])
        for facing in "NESW":
            source = np.asarray(Image.open(self.env / f"Stone A4_{facing}.png"))
            result = np.asarray(Image.open(variant / f"{facing}.png"))
            self.assertTrue(np.array_equal(source[:, :, 3], result[:, :, 3]))
            self.assertFalse(np.array_equal(source, result), facing)
        self.assertEqual(originals, {path: hashlib.sha256(path.read_bytes()).hexdigest() for path in self.env.iterdir()})

    def test_existing_candidate_is_never_overwritten(self):
        variant = self.out / RECIPES[0]["id"]
        variant.mkdir(parents=True)
        marker = variant / "N.png"
        marker.write_bytes(b"existing variant")
        with self.assertRaises(SystemExit):
            self.build(RECIPES[0]["id"])
        self.assertEqual(marker.read_bytes(), b"existing variant")

    def test_missing_source_refuses_the_whole_batch_before_writing(self):
        first, second = RECIPES[:2]
        (self.env / f"{second['from'][0]}_W.png").unlink()
        with self.assertRaises(SystemExit):
            self.build(first["id"], second["id"])
        self.assertFalse(self.out.exists())

    def test_validator_never_writes_to_a_source_pack(self):
        originals = {path.name: path.read_bytes() for path in self.env.iterdir()}
        self.assertEqual(self.validate(self.env), 2)
        self.assertEqual(originals, {path.name: path.read_bytes() for path in self.env.iterdir()})

    def test_validator_refuses_symlinks_into_the_source_pack(self):
        first, second = RECIPES[:2]
        self.assertEqual(self.build(first["id"], second["id"]), 0)
        target = self.env / "candidate"
        shutil.move(self.out / second["id"], target)
        (self.out / second["id"]).symlink_to(target, target_is_directory=True)
        with patch.object(validator, "score", return_value={}):
            self.assertEqual(self.validate(), 1)
        self.assertFalse((target / "validation.json").exists())
        marker = self.env / "sentinel"
        marker.write_text("unchanged")
        report = self.out / f"VALIDATION-{REVISION}.md"
        report.unlink()
        report.symlink_to(marker)
        self.assertEqual(self.validate(), 2)
        self.assertEqual(marker.read_text(), "unchanged")

    def test_validation_checks_the_batch_and_detects_corruption(self):
        self.assertEqual(self.build(), 0)
        other = production.recipes("1206-v2")[0]["id"]
        self.assertEqual(self.build(other, revision="1206-v2"), 0)
        with patch.object(validator, "score", return_value={"palette_distance": 1, "lum_hist_l1": 0.1}):
            self.assertEqual(self.validate(), 0)
            report = self.out / f"VALIDATION-{REVISION}.md"
            first_report = report.read_bytes()
            self.assertEqual(self.validate(revision="1206-v2"), 1)
            self.assertEqual(report.read_bytes(), first_report)
            bad = self.out / RECIPES[-1]["id"] / "W.png"
            rgba = np.asarray(Image.open(bad)).copy()
            rgba[150, 120] = (250, 1, 2, 255)
            Image.fromarray(rgba).save(bad)
            self.assertEqual(self.validate(), 1)

    def test_validation_rejects_an_unchanged_moss_candidate(self):
        self.assertEqual(self.build(), 0)
        unchanged = self.out / RECIPES[1]["id"] / "W.png"
        shutil.copyfile(self.env / "Stone A5_W.png", unchanged)
        with patch.object(validator, "score", return_value={}):
            self.assertEqual(self.validate(), 1)

    def test_validation_refuses_copied_recipe_and_sources(self):
        self.assertEqual(self.build(), 0)
        original, wrong = (self.out / recipe["id"] for recipe in RECIPES[:2])
        for name in ("recipe.json", "N.png", "E.png", "S.png", "W.png"):
            shutil.copyfile(original / name, wrong / name)
        with patch.object(validator, "score", return_value={}):
            self.assertEqual(self.validate(), 1)

    def test_validation_refuses_missing_or_false_provenance(self):
        self.assertEqual(self.build(), 0)
        metadata_path = self.out / RECIPES[0]["id"] / "recipe.json"
        metadata = json.loads(metadata_path.read_text())
        del metadata["model"]
        metadata["ai_generated"] = True
        metadata_path.write_text(json.dumps(metadata))
        with patch.object(validator, "score", return_value={}):
            self.assertEqual(self.validate(), 1)

    def test_validation_refuses_an_incomplete_batch_or_failed_scorer(self):
        self.assertEqual(self.build(RECIPES[0]["id"]), 0)
        with patch.object(validator, "score", return_value={}):
            self.assertEqual(self.validate(), 1)
        self.assertEqual(self.build(*(recipe["id"] for recipe in RECIPES[1:])), 0)
        with patch.object(validator, "score", return_value={"error": "scorer failed"}):
            self.assertEqual(self.validate(), 1)

    def test_real_scorer_returns_diagnostics_for_a_candidate(self):
        self.assertEqual(self.build(RECIPES[0]["id"]), 0)
        score = validator.score(self.env / "Stone A4_S.png", self.out / RECIPES[0]["id"] / "S.png")
        self.assertNotIn("error", score)
        self.assertIsInstance(score["palette_distance"], (float, int))


if __name__ == "__main__":
    unittest.main()
