"""VTT map drops: one record per place, every variation grouped under it, VTT structure measured by code (core #3493).

Run: python3 -I scripts/py/maps/test_vtt_maps.py -v
"""

from __future__ import annotations

import base64
import json
import sys
import unittest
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

    def test_look_named_after_a_place_adds_that_place(self) -> None:
        """One look is taken per layout, so the desert version of a village must still be found under desert."""
        tags = {"environments": ["village", "grassland", "road"], "light_sources": ["sunlight", "torch"]}
        A.apply_look(tags, ["desert", "night"])
        self.assertEqual(tags["environments"], ["desert", "village", "grassland"])
        self.assertEqual(tags["light_sources"], ["moonlight", "torch"])


if __name__ == "__main__":
    unittest.main()
