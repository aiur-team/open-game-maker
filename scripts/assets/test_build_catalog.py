import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("build_catalog", Path(__file__).with_name("build_catalog.py"))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def pack(root: Path, pid: str, vendor: str, category: str, card_folders=()):
    d = root / "packs" / pid
    (d / "1.0" / "extracted").mkdir(parents=True)
    (d / "pack.json").write_text(json.dumps({
        "id": pid, "vendor": vendor, "title": pid, "category": category, "license": "CC0-1.0", "current": "1.0",
        "versions": {"1.0": {"extracted_files": 0, "file_types": {}}}}))
    for folder in card_folders:
        (d / "cards" / folder).mkdir(parents=True)
        (d / "cards" / folder / "a.card.json").write_text("{}")


class ScopeTagsTest(unittest.TestCase):
    """Game asset scopes (core #2382) filter on these tags: Goblin Cellar is Kenney low-poly 3D only (Kevin 12-10),
    so a Kenney 2D pack must not carry the 3D style, and a Synty 3D pack must not carry Kenney's."""

    def test_artist_styles_and_subpacks(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            pack(root, "kenney-mini-dungeon", "kenney", "3d")
            pack(root, "kenney-tiny-dungeon", "Kenney", "2d", card_folders=["tiles"])
            pack(root, "synty-polygon-shops", "synty", "3d", card_folders=["props", "buildings", "empty"])
            (root / "packs" / "synty-polygon-shops" / "cards" / "empty" / "a.card.json").unlink()
            families = root / "families.json"
            families.write_text(json.dumps([
                {"id": "chunky-low-poly", "packs": {"primary": ["kenney-mini-dungeon"], "extras": []}, "sets": []},
                {"id": "pixel-art", "packs": {"primary": [], "extras": []},
                 "sets": [{"packs": [{"id": "kenney-tiny-dungeon"}]}]},
            ]))
            styles = root / "styles.json"
            styles.write_text(json.dumps({"version": 1, "styles": [
                {"id": "kenney-lowpoly-3d", "vendor": "kenney", "category": "3d"}]}))
            rows = {p["id"]: p for p in mod.build(root, families, styles)["packs"]}
            self.assertEqual(rows["kenney-mini-dungeon"]["artist"], "kenney")
            self.assertEqual(rows["kenney-mini-dungeon"]["styles"], ["chunky-low-poly", "kenney-lowpoly-3d"])
            self.assertEqual(rows["kenney-tiny-dungeon"]["artist"], "kenney")
            self.assertEqual(rows["kenney-tiny-dungeon"]["styles"], ["pixel-art"])
            self.assertEqual(rows["kenney-tiny-dungeon"]["subpacks"], ["kenney-tiny-dungeon/tiles"])
            self.assertEqual(rows["synty-polygon-shops"]["styles"], [])
            self.assertEqual(rows["synty-polygon-shops"]["subpacks"],
                             ["synty-polygon-shops/buildings", "synty-polygon-shops/props"])


if __name__ == "__main__":
    unittest.main()
