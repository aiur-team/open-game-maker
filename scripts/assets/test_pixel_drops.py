"""Tests for pixel_drops.py: loose 2D packs become one card per sprite, animation or icon (core #1503).

Needs the contracts validator built: pnpm --filter @ogm/contracts build.
Run: python3 -I scripts/assets/test_pixel_drops.py
"""
import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import pixel_drops  # noqa: E402
import test_smallscaleint  # noqa: E402

png = test_smallscaleint.png


class PixelDrops(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)

    def pack(self, pid: str, files: dict) -> Path:
        pack = self.root / 'packs' / pid
        for name, data in files.items():
            path = pack / '1.0' / 'extracted' / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data if isinstance(data, bytes) else json.dumps(data).encode())
        collection = {'schema': 'ogm.asset-card/1.0', 'vocab': '2026-10-27', 'id': f't1:{pid}@1.0',
                      'card_type': 'collection', 'license': 'CC-BY-4.0', 'title': pid,
                      'describe': {'style_family': 'pixel-art'}, 'collection_info': {'version': '1.0'}}
        (pack / 'collection.card.json').write_text(json.dumps(collection))
        return pack

    def cards(self, pid: str, files: dict) -> dict:
        pack = self.pack(pid, files)
        collection = json.loads((pack / 'collection.card.json').read_text())
        return {card['title']: card for card in pixel_drops.build_cards(pack / '1.0' / 'extracted', collection)}

    def test_frames_and_their_sheet_are_one_animation_card_with_the_sheet_as_primary(self):
        # Chierit ships each attack as numbered frames and again as one sheet; an agent needs one item, not 13.
        cards = self.cards('chierit-boss-demon-slime-free', {
            **{f'boss/individual sprites/03_demon_cleave/demon_cleave_{n}.png': png(288, 160) for n in range(1, 4)},
            'boss/spritesheets/03_demon_cleave/demon_cleave.png': png(864, 160),
        })
        self.assertEqual(list(cards), ['03 demon cleave demon cleave'])
        card, = cards.values()
        self.assertEqual(card['subkind'], 'character')
        self.assertEqual(card['source']['files'][0]['path'], 'boss/spritesheets/03_demon_cleave/demon_cleave.png')
        animation, = card['sprite']['animations']
        self.assertEqual(animation['frames'], [0, 1, 2])
        self.assertEqual(animation['sheets'][0]['cols'], 3)
        self.assertEqual(len(card['source']['files']), 4)

    def test_one_icon_in_three_size_folders_is_one_ui_icon_card(self):
        # Raven Fantasy Icons numbers one icon fa1000 / fb1000 / fc1000 in its 16, 32 and 64 px folders.
        cards = self.cards('clockworkraven-raven-fantasy-icons-free', {
            'Raven/Separated Files/16x16/fa1000.png': png(16, 16),
            'Raven/Separated Files/32x32/fb1000.png': png(32, 32),
            'Raven/Separated Files/64x64/fc1000.png': png(64, 64),
        })
        card, = cards.values()
        self.assertEqual((card['kind'], card['subkind']), ('ui', 'icon'))
        self.assertEqual(card['image']['width_px'], 64)
        self.assertEqual(len(card['source']['files']), 3)

    def test_gothicvania_keeps_the_topdown_tiny_rpg_art_separate(self):
        cards = self.cards('ansimuz-gothicvania-legacy', {
            'Gothicvania/TinyRPG/Objects/chest.png': png(32, 32),
            'Gothicvania/Cemetery/Objects/grave.png': png(32, 32),
        })
        views = {card['source']['files'][0]['path']: card['sprite']['drawn_view'] for card in cards.values()}
        self.assertEqual(views, {
            'Gothicvania/TinyRPG/Objects/chest.png': 'topdown',
            'Gothicvania/Cemetery/Objects/grave.png': 'side',
        })

    def test_numbered_files_that_are_not_animation_frames_stay_separate_items(self):
        # Same-size avatars and full effect sheets share a number pattern with frames but are different items.
        cards = self.cards('bdragon1727-1050-rpg-effects-free', {
            'UI/Human Avatars/Avatars_01.png': png(64, 64),
            'UI/Human Avatars/Avatars_02.png': png(64, 64),
            'Free/Part 17/825.png': png(640, 576),
            'Free/Part 17/826.png': png(640, 576),
        })
        self.assertEqual(len(cards), 4)
        self.assertFalse(any(card.get('sprite', {}).get('animations') for card in cards.values()))

    def test_a_pvfx_manifest_supplies_frame_size_count_and_timing(self):
        frame = {'frame': 0, 'duration': {'numerator_ms': 60, 'denominator': 1}}
        manifest = {'schema': 'pvfx.fx.export-manifest/1', 'program': 'melee/dagger-slash', 'source_size': [48, 40],
                    'frames': [frame, {**frame, 'frame': 1}, {**frame, 'frame': 2}]}
        cards = self.cards('nerijs-pvfx-foundry', {
            'effects/melee/dagger-slash/lit/grid/sprite-sheet.png': png(144, 40),
            'effects/melee/dagger-slash/lit/grid/manifest.json': manifest,
            'effects/melee/dagger-slash/lit/packed/sprite-sheet.png': png(150, 30),
            'legacy/1.0.0/effects/melee/dagger-slash/lit/grid/sprite-sheet.png': png(144, 40),
        })
        card, = cards.values()
        self.assertEqual(card['subkind'], 'fx')
        animation, = card['sprite']['animations']
        self.assertEqual((animation['frame_size'], animation['fps']), ({'width': 48, 'height': 40}, 16.667))
        self.assertEqual(animation['sheets'][0]['cols'], 3)
        self.assertNotIn('legacy', json.dumps(card['source']))

    def test_cli_cards_a_pack_whose_licence_has_no_table_row_and_leaves_its_rights_alone(self):
        # The Black Friday packs' vendor licences have no licences.json row (#2280), so build_collection_cards
        # refuses them; their intake-written collection card (Kevin-confirmed rights) must survive untouched.
        pack = self.pack('chierit-boss-minotaur-free', {'mino/animations/walk/walk_1.png': png(96, 64),
                                                        'mino/animations/walk/walk_2.png': png(96, 64)})
        before = (pack / 'collection.card.json').read_text()
        self.assertEqual(pixel_drops.main(['--root', str(self.root), 'chierit-boss-minotaur-free']), 0)
        self.assertEqual((pack / 'collection.card.json').read_text(), before)
        written = list((pack / 'cards').rglob('*.card.json'))  # main() validates before it writes
        self.assertEqual(len(written), 1)
        self.assertTrue((pack / 'sheets' / 'contact.html').is_file())


    def test_kenney_scale_folders_are_one_item_and_vector_atlas_exports_and_store_shots_are_skipped(self):
        # Kenney ships each sprite at Default and Double scale, again as vector/atlas exports and with a store preview;
        # an agent searching for a button needs one card per button, not four, and never the preview.
        cards = self.cards('kenney-ui-pack-adventure', {
            'PNG/Default/button_brown.png': png(48, 24),
            'PNG/Double/button_brown.png': png(96, 48),
            'Vector/button_brown.png': png(48, 24),
            'Spritesheet/spritesheet-default.png': png(512, 512),
            'Preview.png': png(800, 600),
        })
        self.assertEqual(list(cards), ['button brown'])
        card = cards['button brown']
        self.assertEqual((card['kind'], card['subkind']), ('ui', 'button'))
        self.assertEqual(card['image']['width_px'], 96)
        self.assertEqual(sorted(f['path'] for f in card['source']['files']),
                         ['PNG/Default/button_brown.png', 'PNG/Double/button_brown.png'])

    def test_kenney_numbered_tiles_are_one_tile_set_not_an_animation(self):
        # tile_0000..tile_0179 share one size; under the loose-pack rules they would be one 180-frame animation.
        cards = self.cards('kenney-pixel-platformer', {
            **{f'Tiles/tile_{n:04d}.png': png(18, 18) for n in range(4)},
            'Tilemap/tilemap_packed.png': png(36, 36),
        })
        card, = cards.values()
        self.assertEqual((card['kind'], card['subkind'], card['sprite']['drawn_view']), ('sprite', 'tile', 'side'))
        self.assertNotIn('animations', card['sprite'])
        self.assertEqual(len(card['source']['files']), 4)

    def test_kenney_animation_frames_still_group_as_one_animation(self):
        cards = self.cards('kenney-platformer-characters-1', {
            f'PNG/Adventurer/Poses/adventurer_walk{n}.png': png(80, 110) for n in (1, 2)})
        card, = cards.values()
        self.assertEqual(card['sprite']['animations'][0]['frames'], [0, 1])

    def test_a_pack_with_no_camera_entry_is_refused(self):
        with self.assertRaisesRegex(ValueError, 'no camera and subkind entry'):
            self.cards('kenney-not-a-pack', {'a.png': png(8, 8)})


if __name__ == '__main__':
    unittest.main()
