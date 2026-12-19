"""VTT map drops: one record per place, every variation grouped under it, VTT structure measured by code (core #3493).

Run: python3 -I scripts/py/maps/test_vtt_maps.py -v
"""

from __future__ import annotations

import base64
import json
import os
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import vtt_maps as V  # noqa: E402
import vtt_tag_arms as A  # noqa: E402

WEBP = b"RIFF\x10\x00\x00\x00WEBPVP8 " + b"\x00" * 8


def uvtt(**over):
    data = {
        "format": 0.3,
        "resolution": {"map_origin": {"x": 0, "y": 0}, "map_size": {"x": 28, "y": 45}, "pixels_per_grid": 140},
        "line_of_sight": [[{"x": 0, "y": 0}, {"x": 3, "y": 4}, {"x": 3, "y": 10}]],
        "objects_line_of_sight": [],
        "portals": [{"position": {"x": 1, "y": 1}, "closed": True, "freestanding": False},
                    {"position": {"x": 2, "y": 2}, "closed": False, "freestanding": True}],
        "environment": {"baked_lighting": False, "ambient_light": "ff101010"},
        "lights": [{"position": {"x": 1, "y": 1}, "range": 2, "color": "ff591d03", "shadows": True},
                   {"position": {"x": 2, "y": 1}, "range": 4, "color": "ff591d03", "shadows": False}],
        "image": base64.b64encode(WEBP).decode(),
    }
    data.update(over)
    return data


class NamesTest(unittest.TestCase):
    def test_zip_name_gives_grid_cells_and_drawn_grid(self) -> None:
        """The zip name is the only place the grid size and the gridded/gridless split are written."""
        self.assertEqual(V.parse_zip_name("Viaduct Exchange [60x20] (Gridded)"),
                         {"map": "Viaduct Exchange", "cells": [60, 20], "gridded": True})
        self.assertIsNone(V.parse_zip_name("Viaduct Exchange"))

    def test_vtt_name_splits_on_the_last_dash(self) -> None:
        """Map titles contain ' - ' themselves (Dragon Ship - Engine Room); the variant is the last part."""
        self.assertEqual(V.parse_vtt_name("Dragon Ship - Engine Room - Background Day [Roll20]"),
                         {"map": "Dragon Ship - Engine Room", "variant": "Background Day", "platform": "Roll20"})

    def test_second_area_is_not_a_look(self) -> None:
        """`Lower City Winter` beside `Winter` is the Lower City area in winter, so it gets its own record; a
        one-off look such as `Empty Bridge` stays a look of the main area."""
        out = V.split_areas(["Winter", "Rain", "Empty Bridge", "Lower City Winter", "Lower City Rain", "Lower City Bridge Day"])
        self.assertEqual(out["Lower City Winter"], ("Lower City", "Winter"))
        self.assertEqual(out["Lower City Bridge Day"], ("Lower City", "Bridge Day"))
        self.assertEqual(out["Empty Bridge"], (None, "Empty Bridge"))
        self.assertEqual(out["Winter"], (None, "Winter"))


class VttTest(unittest.TestCase):
    def test_structure_is_measured(self) -> None:
        """Walls, doors and lights are what a level designer filters on; they come from the VTT, never a model."""
        f = V.parse_vtt(uvtt())
        self.assertEqual(f["grid"], {"type": "square", "cols": 28, "rows": 45, "cell_px": 140})
        self.assertEqual(f["walls"]["segments"], 2)
        self.assertEqual(f["walls"]["length_cells"], 11.0)
        self.assertEqual(f["doors"], {"count": 2, "closed": 1, "freestanding": 1})
        self.assertEqual(f["lights"]["count"], 2)
        self.assertEqual(f["lights"]["colours"], ["#591d03"])
        self.assertEqual(f["lights"]["mean_range_cells"], 3.0)

    def test_no_lights_is_none_not_zero_range(self) -> None:
        self.assertIsNone(V.parse_vtt(uvtt(lights=[]))["lights"]["mean_range_cells"])

    def test_embedded_image_type(self) -> None:
        self.assertEqual(V.vtt_image(uvtt())[1], ".webp")
        self.assertIsNone(V.vtt_image(uvtt(image="")))


class RecordsTest(unittest.TestCase):
    def test_drop_becomes_grouped_records(self) -> None:
        """A drop's zips and VTT files end as one record per place with all its variations, and a byte-identical
        VTT exported for two platforms is kept once."""
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            q = tmp / "q"
            files = q / "files" / "Maps"
            files.mkdir(parents=True)
            (q / "manifest.json").write_text(json.dumps({"integrity_ok": True, "drop_id": "x", "revision": 0, "license_files": []}))
            with zipfile.ZipFile(files / "Viaduct Exchange [60x20] (Gridless).zip", "w") as z:
                for n in ["Original_Day", "Winter", "Rain", "Lower_City_Winter", "Lower_City_Rain"]:
                    z.writestr(f"GL_ViaductExchange_{n}.jpeg", b"jpg")
                z.writestr("../evil.jpeg", b"x")
            for plat in ("OBR", "Roll20"):
                (files / f"Barrow Throne - Original Day [{plat}].uvtt").write_text(json.dumps(uvtt()))
            old = V.COLL
            V.COLL = tmp / "lib" / "vtt-maps" / "v1"
            try:
                V.intake([q])
                V.records()
                recs = V.load_records()
            finally:
                V.COLL = old
            self.assertEqual(sorted(recs), ["barrow-throne", "viaduct-exchange", "viaduct-exchange-lower-city"])
            self.assertEqual(sorted(v["look"] for v in recs["viaduct-exchange"]["variations"]), ["Original Day", "Rain", "Winter"])
            self.assertEqual(recs["viaduct-exchange-lower-city"]["cells"], [60, 20])
            self.assertEqual(len(recs["barrow-throne"]["vtt"]), 1)
            self.assertEqual(recs["barrow-throne"]["variations"][0]["from"], "vtt")
            self.assertFalse((tmp / "lib" / "evil.jpeg").exists())
            pack = json.loads((tmp / "lib" / "vtt-maps" / "v1" / "pack.json").read_text())
            self.assertEqual(pack["usage_rights"]["processing"], "local-only")
            self.assertIn("awaiting-license", pack["flags"])


class CoerceTest(unittest.TestCase):
    def test_only_vocabulary_survives(self) -> None:
        """A model's free words must not reach a card: unknown values are dropped and reported, synonyms folded."""
        tags, dropped = A.coerce({"map_type": "Ship", "features": ["Barrels", "spaceship"], "moods": "cozy",
                                  "levels": "2", "description": "x" * 400})
        self.assertEqual(tags["map_type"], "ship")
        self.assertEqual(tags["features"], ["barrel"])
        self.assertEqual(tags["moods"], ["cozy"])
        self.assertEqual(tags["levels"], 2)
        self.assertEqual(len(tags["description"]), 300)
        self.assertIn("features:spaceship", dropped)

    def test_valid_value_is_not_folded(self) -> None:
        """`building` is a valid scale; the caption synonym building->house must not rename it."""
        self.assertEqual(A.coerce({"scale": "building"})[0]["scale"], "building")

    def test_file_name_look_overrides_the_model(self) -> None:
        """A variation named Winter is winter whatever a model guessed; Night sets the time of day."""
        tags = {"time_of_day": "day", "season": "summer", "weather": ["clear"]}
        self.assertEqual(sorted(A.apply_look(tags, ["original", "night"])), ["time_of_day"])
        self.assertEqual(tags["time_of_day"], "night")
        A.apply_look(tags, ["winter"])
        self.assertEqual(tags["season"], "winter")
        A.apply_look(tags, ["flood"])
        self.assertEqual(tags["weather"], ["flood"])

    def test_truncated_json_keeps_complete_fields(self) -> None:
        """Qwen3-VL-2B looped on a structures list until the 600-token cap on 2 of 6 bake-off images; the fields
        before the loop are still good tags and must not be thrown away."""
        raw = A.salvage_json('{\n "map_type": "town",\n "settings": "fantasy, medieval",\n "structures": ["market", "street", "wa')
        self.assertEqual(raw["map_type"], "town")
        self.assertEqual(raw["structures"], ["market", "street"])
        tags, _ = A.coerce(raw)
        self.assertEqual(tags["settings"], ["fantasy", "medieval"])
        self.assertEqual(A.salvage_json('noise {"a": 1} tail'), {"a": 1})
        self.assertEqual(A.salvage_json("no json"), {})


if __name__ == "__main__":
    unittest.main()
