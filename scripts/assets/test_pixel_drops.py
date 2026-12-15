"""Tests for pixel_drops.py: loose 2D packs become one card per sprite, animation or icon (core #1503).

Needs the contracts validator built: pnpm --filter @ogm/contracts build.
Run: python3 -I scripts/assets/test_pixel_drops.py
"""
import json
import sys
import tempfile
import unittest
from unittest import mock
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import pixel_drops  # noqa: E402
import build_collection_cards as builder  # noqa: E402
import test_build_collection_cards as collection_fixtures  # noqa: E402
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
        if pid == pixel_drops.NB3:
            manifest = {'id': pid, 'vendor': 'nb3', 'title': pid, 'license': 'CC0-1.0', 'requires': [],
                        'current': '1.0', 'versions': {'1.0': {'extracted_files': len(files), 'added': '2026-10-30'}}}
            (pack / 'pack.json').write_text(json.dumps(manifest))
            collection = self.nb3_collection(pack)
        (pack / 'collection.card.json').write_text(json.dumps(collection))
        return pack

    def cards(self, pid: str, files: dict) -> dict:
        pack = self.pack(pid, files)
        collection = json.loads((pack / 'collection.card.json').read_text())
        return {card['title']: card for card in pixel_drops.build_cards(pack / '1.0' / 'extracted', collection)}

    def nb3_collection(self, pack: Path) -> dict:
        # Construct the collection as the pre-existing builder did before NB3 support.
        with mock.patch.object(pixel_drops, 'NB3', 'unrelated-pack'):
            return builder.card(pack / 'pack.json', {}, builder.load_table(), None)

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

    def test_nb3_character_refs_use_the_documented_topdown_sheet_layout(self):
        cards = self.cards('nb3-pixel-character-craft', {
            'mannequins/studio_64/topdown4/walk.png': png(512, 256),
            'mannequins/studio_64/topdown4/idle.png': png(512, 256),
            'mannequins_3x2/ref2_walk_S_3x2.png': png(1536, 1024),
            'starters/jp_urban_nb3_card.png': png(512, 512),
        })
        by_path = {card['source']['files'][0]['path']: card for card in cards.values()}
        self.assertEqual(len(by_path), 4)
        for card in by_path.values():
            self.assertEqual((card['kind'], card['subkind']), ('sprite', 'character'))
        self.assertEqual(by_path['starters/jp_urban_nb3_card.png']['sprite']['drawn_view'], 'none')
        self.assertEqual(by_path['mannequins_3x2/ref2_walk_S_3x2.png']['sprite']['drawn_view'], 'topdown')
        for name in ('walk', 'idle'):
            path = f'mannequins/studio_64/topdown4/{name}.png'
            sprite = by_path[path]['sprite']
            self.assertEqual(sprite['drawn_view'], 'topdown')
            self.assertEqual(sprite['directions'], ['S', 'E', 'N', 'W'])
            self.assertEqual(sprite['sheet'], {'frame_w': 64, 'frame_h': 64, 'cols': 8, 'rows': 4})
            animation, = sprite['animations']
            self.assertEqual(animation['frames'], list(range(8)))
            self.assertEqual(animation['directions'], ['S', 'E', 'N', 'W'])
            self.assertEqual(animation['frame_size'], {'width': 64, 'height': 64})
            self.assertEqual(animation['sheets'], [{'path': path, 'frame_w': 64, 'frame_h': 64, 'cols': 8, 'rows': 4}])
        self.assertNotIn('animations', by_path['mannequins_3x2/ref2_walk_S_3x2.png']['sprite'])

    def test_nb3_unknown_sheet_geometry_is_not_guessed(self):
        cards = self.cards('nb3-pixel-character-craft', {
            'mannequins/studio_64/topdown4/walk.png': png(256, 128),
        })
        card, = cards.values()
        self.assertNotIn('animations', card['sprite'])
        self.assertNotIn('directions', card['sprite'])

    def test_nb3_grouped_grid_export_uses_the_known_source_layout(self):
        cards = self.cards('nb3-pixel-character-craft', {
            'mannequins/studio_64/topdown4/walk.png': png(512, 256),
            'mannequins/studio_64/topdown4/grid/walk.png': png(512, 256),
        })
        card, = cards.values()
        self.assertEqual(card['source']['files'][0]['path'], 'mannequins/studio_64/topdown4/walk.png')
        self.assertEqual(card['sprite']['sheet'], {'frame_w': 64, 'frame_h': 64, 'cols': 8, 'rows': 4})

    def test_nb3_collection_tags_produce_a_valid_tagged_card(self):
        pid = 'nb3-pixel-character-craft'
        pack = collection_fixtures.add_pack(self.root, pid, 'nb3', 'CC0-1.0',
                                            {'mannequins/studio_64/topdown4/walk.png': png(512, 256)})
        (pack / 'collection.card.json').write_text(json.dumps(self.nb3_collection(pack)))
        report = builder.run(self.root, only=pid)
        self.assertEqual(report['failures'], {})
        card = json.loads((pack / 'collection.card.json').read_text())
        self.assertEqual(card['status'], 'tagged')
        self.assertEqual(card['describe']['description'], 'Four-direction pixel-art mannequin pose sheets and character starter references.')
        self.assertEqual(card['describe']['style_family'], 'pixel-art')
        self.assertEqual(card['describe']['pov_fit'], ['topdown'])
        item, = (pack / 'cards').rglob('*.card.json')
        sprite = json.loads(item.read_text())['sprite']
        self.assertEqual(sprite['drawn_view'], 'topdown')
        self.assertEqual(sprite['directions'], ['S', 'E', 'N', 'W'])
        self.assertEqual(sprite['sheet']['cols'], 8)

    def test_nb3_tag_merge_preserves_authored_collection_data(self):
        pid = 'nb3-pixel-character-craft'
        pack = collection_fixtures.add_pack(self.root, pid, 'nb3', 'CC0-1.0', {'starter.png': png(16, 16)})
        old = self.nb3_collection(pack)
        old['describe'] = {'description': 'Original description', 'set': 'my-set',
                           'keywords': ['original'], 'hints': ['Keep this context']}
        old['generation'] = {'method': 'ai', 'tool': 'example'}
        old['previews'] = {'thumb': 'packs/nb3-pixel-character-craft/icon.png'}
        old['provenance']['*']['tool'] = 'gm-intake@0.1'
        old['provenance']['generation'] = {'by': 'code', 'tool': 'intake', 'at': builder.NOW}
        old['provenance']['describe.set'] = {'by': 'human', 'locked': True, 'at': builder.NOW}
        (pack / 'collection.card.json').write_text(json.dumps(old))
        self.assertEqual(builder.validate({pid: old}), {})

        self.assertEqual(builder.run(self.root, only=pid)['failures'], {})
        updated = json.loads((pack / 'collection.card.json').read_text())
        for key in ('rights', 'generation', 'previews'):
            self.assertEqual(updated[key], old[key])
        for key, value in old['provenance'].items():
            self.assertEqual(updated['provenance'][key], value)
        for key in ('description', 'set', 'keywords', 'hints'):
            self.assertEqual(updated['describe'][key], old['describe'][key])
        self.assertEqual(updated['describe']['objects'], ['character', 'mannequin'])
        self.assertEqual(updated['status'], 'tagged')
        self.assertEqual(builder.validate({pid: updated}), {})

    def test_nb3_requires_an_existing_collection_before_building_cards(self):
        pid = 'nb3-pixel-character-craft'
        pack = collection_fixtures.add_pack(self.root, pid, 'nb3', 'CC0-1.0', {'starter.png': png(16, 16)})
        manifest = json.loads((pack / 'pack.json').read_text())
        manifest['usage_rights'] = {'uses': ['vision-input'], 'audience': 'private', 'redistribution': 'none',
                                    'attribution': None, 'processing': 'local-only'}
        (pack / 'pack.json').write_text(json.dumps(manifest))
        self.assertIn(pid, builder.run(self.root, only=pid)['failures'])
        self.assertFalse((pack / 'collection.card.json').exists())
        self.assertFalse((pack / 'cards').exists())

    def test_nb3_refuses_broader_rights_than_manifest_or_current_version(self):
        pid = 'nb3-pixel-character-craft'
        pack = collection_fixtures.add_pack(self.root, pid, 'nb3', 'CC0-1.0', {'starter.png': png(16, 16)})
        old = self.nb3_collection(pack)
        path = pack / 'collection.card.json'
        path.write_text(json.dumps(old))
        manifest = json.loads((pack / 'pack.json').read_text())
        restricted = {'uses': ['vision-input'], 'audience': 'private', 'redistribution': 'none',
                      'attribution': None, 'processing': 'local-only'}
        for version_specific in (False, True):
            with self.subTest(version_specific=version_specific):
                manifest['usage_rights'] = old['rights'] if version_specific else restricted
                if version_specific:
                    manifest['versions']['1.0']['usage_rights'] = restricted
                (pack / 'pack.json').write_text(json.dumps(manifest))
                with self.assertRaises(ValueError):
                    builder.card(pack / 'pack.json', {}, builder.load_table(), old)
        self.assertIn(pid, builder.run(self.root, only=pid)['failures'])
        self.assertEqual(json.loads(path.read_text()), old)
        self.assertFalse((pack / 'cards').exists())
        manifest['usage_rights'], manifest['versions']['1.0']['usage_rights'] = restricted, old['rights']
        (pack / 'pack.json').write_text(json.dumps(manifest))
        self.assertEqual(builder.run(self.root, only=pid)['failures'], {})
        self.assertEqual(json.loads(path.read_text())['rights'], old['rights'])

    def test_nb3_refuses_to_lose_a_manifest_ai_marker(self):
        pid = 'nb3-pixel-character-craft'
        pack = collection_fixtures.add_pack(self.root, pid, 'nb3', 'CC0-1.0', {'starter.png': png(16, 16)})
        old = self.nb3_collection(pack)
        path = pack / 'collection.card.json'
        path.write_text(json.dumps(old))
        manifest = json.loads((pack / 'pack.json').read_text())
        manifest['versions']['1.0']['ai_generated'] = True
        (pack / 'pack.json').write_text(json.dumps(manifest))
        self.assertIn(pid, builder.run(self.root, only=pid)['failures'])
        self.assertEqual(json.loads(path.read_text()), old)
        self.assertFalse((pack / 'cards').exists())

    def test_nb3_accepts_the_licence_default_for_optional_processing(self):
        pid = 'nb3-pixel-character-craft'
        pack = collection_fixtures.add_pack(self.root, pid, 'nb3', 'LicenseRef-kevin-owned', {'starter.png': png(16, 16)})
        old = self.nb3_collection(pack)
        old['rights'].pop('processing')
        path = pack / 'collection.card.json'
        path.write_text(json.dumps(old))
        manifest = json.loads((pack / 'pack.json').read_text())
        manifest['usage_rights'] = {**old['rights'], 'processing': 'local-only'}
        (pack / 'pack.json').write_text(json.dumps(manifest))
        self.assertEqual(builder.validate({pid: old}), {})
        self.assertEqual(builder.run(self.root, only=pid)['failures'], {})
        self.assertEqual(json.loads(path.read_text())['rights'], old['rights'])

    def test_nb3_cli_refuses_a_rejected_collection(self):
        pid = 'nb3-pixel-character-craft'
        pack = self.pack(pid, {'starter.png': png(16, 16)})
        path = pack / 'collection.card.json'
        old = json.loads(path.read_text())
        old['status'] = 'rejected'
        path.write_text(json.dumps(old))
        self.assertEqual(builder.validate({pid: old}), {})
        self.assertEqual(pixel_drops.main(['--root', str(self.root), pid]), 1)
        self.assertFalse((pack / 'cards').exists())
        self.assertEqual(builder.run(self.root, only=pid)['failures'], {})
        self.assertEqual(json.loads(path.read_text()), old)

    def test_nb3_cli_validates_existing_collection_before_writing(self):
        pid = 'nb3-pixel-character-craft'
        pack = self.pack(pid, {'starter.png': png(16, 16)})
        path = pack / 'collection.card.json'
        old = json.loads(path.read_text())
        old['rights']['uses'] = ['unknown-use']
        path.write_text(json.dumps(old))
        self.assertEqual(pixel_drops.main(['--root', str(self.root), pid]), 1)
        self.assertFalse((pack / 'cards').exists())

    def test_nb3_wildcard_locked_collection_is_never_changed(self):
        pid = 'nb3-pixel-character-craft'
        pack = collection_fixtures.add_pack(self.root, pid, 'nb3', 'CC0-1.0', {'starter.png': png(16, 16)})
        old = self.nb3_collection(pack)
        old['provenance']['*'] = {'by': 'human', 'locked': True, 'at': builder.NOW}
        (pack / 'collection.card.json').write_text(json.dumps(old))
        self.assertEqual(builder.run(self.root, only=pid)['failures'], {})
        self.assertEqual(json.loads((pack / 'collection.card.json').read_text()), old)

    def test_nb3_builder_rejects_mismatched_collection_version(self):
        pid = 'nb3-pixel-character-craft'
        pack = collection_fixtures.add_pack(self.root, pid, 'nb3', 'CC0-1.0', {'starter.png': png(16, 16)})
        old = self.nb3_collection(pack)
        old['collection_info']['version'] = '0.9'
        stale = pack / '0.9' / 'extracted' / 'starter.png'
        stale.parent.mkdir(parents=True)
        stale.write_bytes(png(16, 16))
        path = pack / 'collection.card.json'
        path.write_text(json.dumps(old))
        self.assertIn(pid, builder.run(self.root, only=pid)['failures'])
        self.assertEqual(json.loads(path.read_text()), old)
        self.assertFalse((pack / 'cards').exists())

    def test_nb3_builder_rejects_manifest_id_from_another_pack(self):
        pid = 'nb3-pixel-character-craft'
        pack = collection_fixtures.add_pack(self.root, pid, 'nb3', 'CC0-1.0', {'starter.png': png(16, 16)})
        old = self.nb3_collection(pack)
        path = pack / 'collection.card.json'
        path.write_text(json.dumps(old))
        manifest = json.loads((pack / 'pack.json').read_text())
        manifest['id'] = 'chierit-boss-minotaur-free'
        (pack / 'pack.json').write_text(json.dumps(manifest))
        self.assertIn(pid, builder.run(self.root, only=pid)['failures'])
        self.assertEqual(json.loads(path.read_text()), old)
        self.assertFalse((pack / 'cards').exists())

    def test_nb3_builder_refuses_symlinked_collection(self):
        pid = 'nb3-pixel-character-craft'
        pack = collection_fixtures.add_pack(self.root, pid, 'nb3', 'CC0-1.0', {'starter.png': png(16, 16)})
        old = self.nb3_collection(pack)
        target = self.root / 'other-collection.json'
        target.write_text(json.dumps(old))
        (pack / 'collection.card.json').symlink_to(target)
        self.assertIn(pid, builder.run(self.root, only=pid)['failures'])
        self.assertEqual(json.loads(target.read_text()), old)
        self.assertFalse((pack / 'cards').exists())

    def test_nb3_cli_before_tagging_keeps_the_same_generated_cards(self):
        pid = 'nb3-pixel-character-craft'
        pack = collection_fixtures.add_pack(self.root, pid, 'nb3', 'CC0-1.0',
                                            {'mannequins/studio_64/topdown4/walk.png': png(512, 256)})
        old = self.nb3_collection(pack)
        (pack / 'collection.card.json').write_text(json.dumps(old))
        self.assertEqual(pixel_drops.main(['--root', str(self.root), pid]), 0)
        item, = (pack / 'cards').rglob('*.card.json')
        self.assertTrue(json.loads(item.read_text())['image']['pixel_art'])
        self.assertEqual(builder.run(self.root, only=pid)['failures'], {})
        self.assertEqual(json.loads((pack / 'collection.card.json').read_text())['status'], 'tagged')

    def test_nb3_cli_preserves_locked_item_fields(self):
        pid = 'nb3-pixel-character-craft'
        pack = self.pack(pid, {'mannequins/studio_64/topdown4/walk.png': png(512, 256)})
        self.assertEqual(pixel_drops.main(['--root', str(self.root), pid]), 0)
        item, = (pack / 'cards').rglob('*.card.json')
        old = json.loads(item.read_text())
        old['title'] = 'Curated title'
        old['provenance']['title'] = {'by': 'human', 'locked': True, 'at': builder.NOW}
        item.write_text(json.dumps(old))
        self.assertEqual(pixel_drops.main(['--root', str(self.root), pid]), 0)
        rebuilt = json.loads(item.read_text())
        self.assertEqual(rebuilt['title'], old['title'])
        self.assertEqual(rebuilt['provenance']['title'], old['provenance']['title'])

    def test_nb3_refuses_to_replace_other_card_data_or_empty_results(self):
        pid = 'nb3-pixel-character-craft'
        pack = self.pack(pid, {'mannequins/studio_64/topdown4/walk.png': png(512, 256)})
        self.assertEqual(pixel_drops.main(['--root', str(self.root), pid]), 0)
        item, = (pack / 'cards').rglob('*.card.json')
        original = item.read_bytes()
        note = pack / 'cards' / 'notes.txt'
        note.write_text('keep me')
        self.assertEqual(pixel_drops.main(['--root', str(self.root), pid]), 1)
        self.assertEqual(note.read_text(), 'keep me')
        self.assertEqual(item.read_bytes(), original)
        note.unlink()
        (pack / '1.0' / 'extracted' / 'mannequins/studio_64/topdown4/walk.png').unlink()
        self.assertEqual(pixel_drops.main(['--root', str(self.root), pid]), 1)
        self.assertEqual(item.read_bytes(), original)

    def test_nb3_refuses_to_overwrite_unlocked_authored_item_data(self):
        pid = 'nb3-pixel-character-craft'
        pack = self.pack(pid, {'mannequins/studio_64/topdown4/walk.png': png(512, 256)})
        self.assertEqual(pixel_drops.main(['--root', str(self.root), pid]), 0)
        item, = (pack / 'cards').rglob('*.card.json')
        old = json.loads(item.read_text())
        old['generation'] = {'method': 'ai', 'tool': 'authored'}
        item.write_text(json.dumps(old))
        self.assertEqual(pixel_drops.main(['--root', str(self.root), pid]), 1)
        self.assertEqual(json.loads(item.read_text()), old)

    def test_nb3_refuses_stale_manifest_and_colliding_sources(self):
        pid = 'nb3-pixel-character-craft'
        pack = self.pack(pid, {'z/shared/a/pose.png': png(16, 16)})
        self.assertEqual(pixel_drops.main(['--root', str(self.root), pid]), 0)
        item, = (pack / 'cards').rglob('*.card.json')
        old = json.loads(item.read_text())
        old['provenance']['*'] = {'by': 'human', 'locked': True, 'at': builder.NOW}
        item.write_text(json.dumps(old))
        manifest = json.loads((pack / 'pack.json').read_text())
        manifest['current'] = '2.0'
        (pack / 'pack.json').write_text(json.dumps(manifest))
        self.assertEqual(pixel_drops.main(['--root', str(self.root), pid]), 1)
        self.assertEqual(json.loads(item.read_text()), old)
        manifest['current'] = '1.0'
        (pack / 'pack.json').write_text(json.dumps(manifest))
        added = pack / '1.0' / 'extracted' / 'a/shared/a/pose.png'
        added.parent.mkdir(parents=True)
        added.write_bytes(png(16, 16))
        self.assertEqual(pixel_drops.main(['--root', str(self.root), pid]), 1)
        self.assertEqual(json.loads(item.read_text()), old)

    def test_nb3_refuses_non_directory_cards_and_symlinked_sources(self):
        pid = 'nb3-pixel-character-craft'
        pack = self.pack(pid, {'walk.png': png(16, 16)})
        card_path = pack / 'cards'
        card_path.write_text('do not replace')
        self.assertEqual(pixel_drops.main(['--root', str(self.root), pid]), 1)
        self.assertEqual(card_path.read_text(), 'do not replace')
        card_path.unlink()
        extracted = pack / '1.0' / 'extracted'
        saved = pack / '1.0' / 'saved'
        extracted.rename(saved)
        extracted.symlink_to(saved, target_is_directory=True)
        self.assertEqual(pixel_drops.main(['--root', str(self.root), pid]), 1)
        self.assertFalse(card_path.exists())

    def test_default_skips_uninstalled_nb3_and_explicit_request_reports_it(self):
        self.pack('chierit-boss-minotaur-free', {'mino/walk_1.png': png(16, 16)})
        profiles = {'chierit-boss-minotaur-free': ('side', 'character'), pixel_drops.NB3: ('none', 'character')}
        with mock.patch.dict(pixel_drops.PACKS, profiles, clear=True):
            self.assertEqual(pixel_drops.main(['--root', str(self.root)]), 0)
            self.assertEqual(pixel_drops.main(['--root', str(self.root), pixel_drops.NB3]), 1)
            self.root = self.root / 'only-nb3'
            self.pack(pixel_drops.NB3, {'starter.png': png(16, 16)})
            self.assertEqual(pixel_drops.main(['--root', str(self.root)]), 0)

    def test_cli_rejects_collection_id_from_a_different_pack(self):
        pid = 'chierit-boss-minotaur-free'
        pack = self.pack(pid, {'starter.png': png(16, 16)})
        path = pack / 'collection.card.json'
        collection = json.loads(path.read_text())
        collection['id'] = f't1:{pixel_drops.NB3}@1.0'
        path.write_text(json.dumps(collection))
        self.assertEqual(pixel_drops.main(['--root', str(self.root), pid]), 1)
        self.assertFalse((pack / 'cards').exists())

    def test_a_pack_with_no_camera_entry_is_refused(self):
        with self.assertRaisesRegex(ValueError, 'no camera and subkind entry'):
            self.cards('kenney-not-a-pack', {'a.png': png(8, 8)})


if __name__ == '__main__':
    unittest.main()
