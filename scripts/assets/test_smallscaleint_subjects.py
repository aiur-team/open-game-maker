"""SmallScaleInt tile subjects: a plain word a worker types finds the vendor-coded tile (core #1665).

Run: python3 -I scripts/assets/test_smallscaleint_subjects.py -v
"""

import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import smallscaleint_subjects as subjects  # noqa: E402

FANTASY = "smallscaleint-fantasy-tileset-2d-isometric"
DESERT = "smallscaleint-2d-desert-fantasy-tileset"
RURAL = "smallscaleint-2d-hd-zombie-rural-tileset"
INTERIOR = "smallscaleint-2d-hd-zombie-interior-tiles"


def tile(pack_id: str, title: str) -> dict:
    return {
        "id": f"t1:{pack_id}/tiles/x/{title.lower().replace(' ', '-')}@1.0",
        "card_type": "asset",
        "title": title,
        "kind": "sprite",
        "subkind": "tile",
        "describe": {"style_family": "isometric-2d", "set": "smallscaleint", "world": "fantasy"},
        "sprite": {"drawn_view": "iso", "tile": {"layer": "decor", "autotile": "none"}},
        "provenance": {"*": {"by": "code", "tool": "smallscaleint-layout@0.1"}},
        "previews": {"thumb": "private/previews/aa/aa-thumb.webp"},
    }


class TitleTest(unittest.TestCase):
    def test_vendor_codes_parse_with_and_without_a_letter(self):
        self.assertEqual(subjects.parse_title("Ground G4"), ("Ground", "G", 4))
        self.assertEqual(subjects.parse_title("WallFlora A12"), ("WallFlora", "A", 12))
        self.assertEqual(subjects.parse_title("Object12"), ("Object", None, 12))
        self.assertEqual(subjects.parse_title("WaterTower"), ("WaterTower", None, None))


class SubjectTest(unittest.TestCase):
    def test_content_is_specific_to_pack_and_source_path(self):
        content = subjects.content_for
        self.assertEqual(content(DESERT, 'Characters/Player/Walk.png'), 'character')
        self.assertEqual(content(DESERT, 'Environment/Sprites/Ground G4_E.png'), 'environment')
        self.assertEqual(content(DESERT, 'Environment/Sprites/Chest A1_E.png'), 'item')
        self.assertEqual(content(DESERT, 'Animations/Equipment/Sword1/0001.png'), 'item')
        self.assertEqual(content(DESERT, 'Characters/Player/Projectiles/0001.png'), 'item')
        self.assertIsNone(content(DESERT, 'Environment/Sprites/Misc B4_E.png'))
        self.assertIsNone(content(DESERT, 'Characters/Equipment/Sword.png'))
        for name in ('WateringCan_E.png', 'Groundhog_E.png', 'DoorHandle_E.png'):
            self.assertIsNone(content(DESERT, f'Environment/Sprites/{name}'))
        self.assertEqual(content(RURAL, 'Isometric Tiles/Object14_E.png'), 'environment')
        self.assertEqual(content(RURAL, 'Isometric Tiles/Object3_E.png'), 'item')
        self.assertEqual(content('smallscaleint-2d-character-pack-1', 'Spritesheets/Shadowless/Knight/Walk.png'), 'character')
        self.assertEqual(content('smallscaleint-2d-character-pack-1', 'Knight/Attack/E/0.png'), 'character')
        self.assertIsNone(content('another-vendor', 'Environment/Sprites/Ground G4_E.png'))

    def test_the_words_the_audit_found_missing_now_name_pieces(self):
        # The 2026-11-29 audit: bush, rock, plant, flower, ivy, pine and cliff returned nothing or the wrong pack.
        self.assertIn("bush", subjects.subject(FANTASY, "Tree B1")["objects"])
        self.assertIn("rock", subjects.subject(FANTASY, "Stone A1")["objects"])
        self.assertIn("flower", subjects.subject(FANTASY, "Ground A22")["objects"])
        self.assertIn("ivy", subjects.subject(RURAL, "Flora D3")["objects"])
        self.assertIn("pine", subjects.subject(RURAL, "Tree A2")["objects"])
        self.assertIn("plant", subjects.subject(DESERT, "Flora C4")["objects"])

    def test_ledges_titled_ground_are_found_as_ledges(self):
        # Fantasy's ramps and cliff faces are titled "Ground G…", which is why no worker found them.
        self.assertIn("ramp", subjects.subject(FANTASY, "Ground G3")["objects"])
        self.assertIn("cliff", subjects.subject(FANTASY, "Ground G15")["objects"])
        self.assertIn("ramp", subjects.subject(RURAL, "Cliff A5")["objects"])
        self.assertNotIn("ramp", subjects.subject(RURAL, "Cliff A1")["objects"])

    def test_piece_ranges_win_over_the_family_default(self):
        self.assertEqual(subjects.subject(FANTASY, "Tree A4")["objects"][0], "stump")
        self.assertEqual(subjects.subject(FANTASY, "Tree A1")["objects"][0], "tree")
        self.assertEqual(subjects.subject(RURAL, "Object14")["objects"], ["rock", "rubble"])
        self.assertEqual(subjects.subject(RURAL, "Object3")["objects"], ["prop"])

    def test_desert_redraws_differ_from_the_fantasy_shapes(self):
        self.assertIn("palm", subjects.subject(DESERT, "Tree A1")["objects"])
        self.assertNotIn("palm", subjects.subject(FANTASY, "Tree A1")["objects"])
        # Families the desert pack did not redraw fall back to the fantasy meaning.
        self.assertIn("ramp", subjects.subject(DESERT, "Ground G2")["objects"])

    def test_the_two_looks_are_told_apart(self):
        self.assertIn("flat-shaded", subjects.subject(FANTASY, "Tree D1")["keywords"])
        self.assertIn("hd-rendered", subjects.subject(RURAL, "Tree A1")["keywords"])

    def test_every_tile_is_an_iso_fit_with_a_real_layer(self):
        found = subjects.subject(INTERIOR, "Wallpaper C2")
        self.assertEqual(found["pov_fit"], ["iso"])
        self.assertEqual(found["layer"], "wall")
        self.assertEqual(subjects.subject(FANTASY, "Ground A1")["layer"], "ground")

    def test_fields_fit_the_card_schema(self):
        for scheme, pack_id in ((s, p) for p, s in subjects.SCHEMES.items()):
            for rule in subjects.RULES[scheme]:
                found = subjects.subject(pack_id, f"{rule[0]}{rule[1] or 1}")
                if found is None:
                    continue
                for field in ("objects", "keywords"):
                    self.assertLessEqual(len(found[field]), 12, (scheme, rule))
                    for word in found[field]:
                        self.assertRegex(word, r"^[a-z][a-z0-9-]*$")
                self.assertIn(found["layer"], {"ground", "wall", "decor", "overlay", "entity"})

    def test_other_packs_and_unknown_titles_are_left_alone(self):
        self.assertIsNone(subjects.subject("kenney-tiny-dungeon", "Tree A1"))
        self.assertIsNone(subjects.subject(FANTASY, "BLACK TILE?"))


class ApplyTest(unittest.TestCase):
    def test_legacy_tile_without_a_tile_block_is_enriched(self):
        card = tile(FANTASY, 'Ground G4')
        del card['sprite']['tile']
        self.assertTrue(subjects.describe_tile(card, FANTASY, '2026-12-15'))
        self.assertIn('ramp', card['describe']['objects'])
        self.assertEqual(card['sprite']['tile']['layer'], 'ground')
        item = tile(FANTASY, 'Chest A1')
        item['subkind'] = 'item'
        self.assertTrue(subjects.describe_tile(item, FANTASY, '2026-12-15'))

    def test_apply_adds_fields_in_place_and_keeps_the_rest_of_the_card(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            path = root / "packs" / RURAL / "cards" / "tiles" / "isometric-tiles" / "tree-a2.card.json"
            path.parent.mkdir(parents=True)
            path.write_text(json.dumps(tile(RURAL, "Tree A2")))
            other = root / "packs" / "kenney-x" / "cards" / "tiles" / "a.card.json"
            other.parent.mkdir(parents=True)
            other.write_text(json.dumps(tile("kenney-x", "Tree A2")))

            dry = subjects.apply(root, dry_run=True)
            self.assertEqual(dry[RURAL], {"cards": 1, "changed": 1, "unknown": 0})
            self.assertNotIn("objects", json.loads(path.read_text())["describe"])

            subjects.apply(root)
            card = json.loads(path.read_text())
            self.assertIn("pine", card["describe"]["objects"])
            self.assertEqual(card["describe"]["world"], "fantasy")
            self.assertEqual(card["previews"], {"thumb": "private/previews/aa/aa-thumb.webp"})
            self.assertEqual(card["provenance"]["describe.objects"]["tool"], subjects.TOOL)
            self.assertNotIn("objects", json.loads(other.read_text())["describe"])

            # A second run changes nothing, so re-running after a card rebuild is safe.
            self.assertEqual(subjects.apply(root)[RURAL]["changed"], 0)


if __name__ == "__main__":
    unittest.main()
