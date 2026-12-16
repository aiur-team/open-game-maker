"""Collection card tests for camera metadata and preservation of authored tags."""
import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import build_collection_cards as bcc  # noqa: E402
from test_build_collection_cards import add_collection, add_pack, png
from merge_collection_tags import merge_cards  # noqa: E402


class LimezuViews(unittest.TestCase):
    def test_source_rebuild_preserves_explicit_side_and_repairs_generated_none(self):
        import json
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            pid = 'limezu-modern-interiors'
            pack = add_pack(root, pid, 'limezu', 'limezu-standard', {'a.png': png(1, 1), 'b.png': png(1, 1), 'c.png': png(1, 1)})
            add_collection(pack)
            self.assertEqual(bcc.run(root, only=pid, source_backfill=True)['failures'], {})
            cards = list((pack / 'cards').rglob('*.card.json'))
            by_source = {json.loads(path.read_text())['source']['files'][0]['path']: path for path in cards}
            side = json.loads(by_source['a.png'].read_text())
            side['sprite']['drawn_view'] = 'side'
            side['provenance'].pop('sprite.drawn_view')
            by_source['a.png'].write_text(json.dumps(side))
            default = json.loads(by_source['b.png'].read_text())
            default['sprite']['drawn_view'] = 'none'
            by_source['b.png'].write_text(json.dumps(default))
            authored = json.loads(by_source['c.png'].read_text())
            authored['sprite']['drawn_view'] = 'none'
            authored['provenance']['*']['by'] = 'filename'
            authored['provenance'].pop('sprite.drawn_view')
            by_source['c.png'].write_text(json.dumps(authored))
            self.assertEqual(bcc.run(root, only=pid, source_backfill=True)['failures'], {})
            self.assertEqual(json.loads(by_source['a.png'].read_text())['sprite']['drawn_view'], 'side')
            self.assertEqual(json.loads(by_source['b.png'].read_text())['sprite']['drawn_view'], 'topdown')
            self.assertEqual(bcc.run(root, only=pid, source_backfill=True)['failures'], {})
            retained = json.loads(by_source['c.png'].read_text())
            self.assertEqual(retained['sprite']['drawn_view'], 'none')
            self.assertEqual(retained['provenance']['sprite.drawn_view']['by'], 'filename')
            collection_path = pack / 'collection.card.json'
            corrected = json.loads(collection_path.read_text())
            corrected['collection_info']['drawn_view'] = 'side'
            collection_path.write_text(json.dumps(corrected))
            self.assertEqual(bcc.run(root, only=pid, source_backfill=True)['failures'], {})
            self.assertEqual(json.loads(by_source['b.png'].read_text())['sprite']['drawn_view'], 'side')
            self.assertEqual(json.loads(by_source['c.png'].read_text())['sprite']['drawn_view'], 'none')
            self.assertEqual(json.loads(by_source['a.png'].read_text())['sprite']['drawn_view'], 'side')

    def test_verified_collections_and_explicit_conflicts(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for pack_id in ('limezu-modern-interiors', 'limezu-modern-exteriors'):
                pack = add_pack(root, pack_id, 'limezu', 'limezu-standard', {'wall.png': png(1, 1)})
                built = bcc.card(pack / 'pack.json', {}, bcc.load_table(), None)
                self.assertEqual(built['collection_info']['drawn_view'], 'topdown')
                for view in ('side', 'none'):
                    prior = dict(built, collection_info={**built['collection_info'], 'drawn_view': view},
                                 provenance={**built['provenance'], 'collection_info.drawn_view':
                                             {'by': 'human', 'locked': True}})
                    rebuilt = bcc.card(pack / 'pack.json', {}, bcc.load_table(), prior)
                    self.assertEqual(rebuilt['collection_info']['drawn_view'], view)
            other = add_pack(root, 'limezu-fantasy-battlers', 'limezu', 'limezu-standard', {'wall.png': png(1, 1)})
            self.assertNotIn('drawn_view', bcc.card(other / 'pack.json', {}, bcc.load_table(), None)['collection_info'])


class MergeCollectionTags(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.pack = add_pack(self.root, 'acme-dungeon', 'acme', 'CC0-1.0', {'tile.png': png(1, 1)})
        self.path = self.pack / 'collection.card.json'
        self.card = add_collection(self.pack)
        self.card['describe'].update(set='acme-dungeon', style_family='pixel-art', keywords=['tiles'])
        self.card['previews'] = {'thumb': 'packs/acme-dungeon/lineup.png'}
        self.path.write_text(json.dumps(self.card))
        self.rows = {'acme-dungeon': {'d': 'Dungeon floor tiles.', 'o': ['tile'], 'r': ['floor'],
                                     'e': ['dungeon'], 's': ['fantasy'], 'sf': 'any', 'pov': ['topdown'],
                                     'merge_only': True}}

    def test_dry_run_apply_and_retry_keep_intake_metadata(self):
        result = merge_cards(self.root, self.rows)
        self.assertEqual(result, (['acme-dungeon'], {}))
        self.assertEqual(json.loads(self.path.read_text()), self.card)

        self.assertEqual(merge_cards(self.root, self.rows, write=True), result)
        updated = json.loads(self.path.read_text())
        self.assertEqual(updated['status'], 'tagged')
        self.assertEqual(updated['describe'], {**self.card['describe'], 'description': 'Dungeon floor tiles.',
                                              'objects': ['tile'], 'roles': ['floor'], 'environments': ['dungeon'],
                                              'settings': ['fantasy'], 'pov_fit': ['topdown']})
        for field in self.card.keys() - {'status', 'describe', 'provenance'}:
            self.assertEqual(updated[field], self.card[field], field)
        self.assertEqual(updated['provenance']['rights'], self.card['provenance']['rights'])
        (self.pack / '1.0' / 'extracted' / 'wall.png').write_bytes(png(1, 1))
        rebuilt = bcc.card(self.pack / 'pack.json', self.rows, bcc.load_table(), updated)
        self.assertEqual(rebuilt['describe'], updated['describe'])
        self.assertEqual(rebuilt['status'], 'tagged')
        self.assertEqual(rebuilt['collection_info']['counts']['sprite'], 2)
        self.assertEqual(merge_cards(self.root, self.rows, write=True), ([], {}))
        self.assertEqual(json.loads(self.path.read_text()), updated)

    def test_keeps_locked_field_and_rejects_invalid_edit(self):
        self.card['describe']['description'] = 'Confirmed description.'
        lock = {'by': 'human', 'locked': True, 'at': '2026-12-15T00:00:00Z'}
        self.card['provenance']['describe.description'] = lock
        self.path.write_text(json.dumps(self.card))
        invalid = copy.deepcopy(self.rows)
        invalid['acme-dungeon']['r'] = ['unknown-role']
        updated, failures = merge_cards(self.root, invalid, write=True)
        self.assertEqual(updated, [])
        self.assertIn('acme-dungeon', failures)
        self.assertEqual(json.loads(self.path.read_text()), self.card)

        self.assertEqual(merge_cards(self.root, self.rows, write=True), (['acme-dungeon'], {}))
        updated = json.loads(self.path.read_text())
        self.assertEqual(updated['describe']['description'], 'Confirmed description.')
        self.assertEqual(updated['provenance']['describe.description'], lock)

    def test_smallscaleint_companions_join_their_worlds_without_unrendered_specimens(self):
        companions = {'smallscaleint-2d-dinosaurs-pack-1': 'creatures',
                      'smallscaleint-2d-hd-zombie-city-tileset': 'modern-zombie'}
        for pid, world in companions.items():
            with self.subTest(pack=pid):
                pack = add_pack(self.root, pid, 'smallscaleint', 'smallscaleint-itch', {'tile.png': png(1, 1)})
                card = bcc.card(pack / 'pack.json', {}, bcc.load_table(), None)
                self.assertIn(pid, bcc.smallscaleint.PACKS)
                self.assertEqual(card['describe']['set'], 'smallscaleint')
                self.assertEqual(card['describe']['world'], world)
                self.assertNotIn('style_family', card['describe'])
                self.assertEqual(card['collection_info']['drawn_view'], 'iso')
                self.assertNotIn('specimen', card.get('previews', {}))

    def test_normal_builder_ignores_merge_only_rows(self):
        manifest = self.pack / 'pack.json'
        table = bcc.load_table()
        self.assertEqual(bcc.card(manifest, self.rows, table, self.card), bcc.card(manifest, {}, table, self.card))

    def test_vendor_rebuild_preserves_corroborated_intake_metadata(self):
        licence = 'LicenseRef-leohpaz-minifantasy'
        pack = add_pack(self.root, 'acme-audio', 'acme', licence, {'hit.wav': b'RIFF'})
        card = add_collection(pack)
        confirmation = card['rights']['basis'][0]
        confirmation.update(confirmed_by='kevin', date='2026-11-28', note='Approved fixture pack')
        rights = {**bcc.effective([confirmation]), 'processing': 'local-only', 'basis': [confirmation]}
        card.update(
            title='Approved Dungeon Effects', status='tagged', rights=rights,
            describe={'description': 'Dungeon effects', 'objects': ['doors'], 'roles': ['effect']},
            previews={'clip': 'packs/acme-audio/demo.ogg'},
        )
        card['collection_info']['search_summary'] = 'Dungeon sound effects'
        manifest_path = pack / 'pack.json'
        manifest = json.loads(manifest_path.read_text())
        manifest['usage_rights'] = {**rights, 'processing': 'any'}
        manifest_path.write_text(json.dumps(manifest))
        path = pack / 'collection.card.json'
        path.write_text(json.dumps(card))

        self.assertEqual(bcc.run(self.root, only=pack.name)['failures'], {})
        rebuilt = json.loads(path.read_text())
        for field in ('title', 'rights', 'status', 'describe', 'previews'):
            self.assertEqual(rebuilt[field], card[field])
        self.assertEqual(rebuilt['collection_info']['search_summary'], card['collection_info']['search_summary'])

    def test_refuses_a_card_for_a_different_pack_version(self):
        self.card['id'] = 't1:acme-dungeon@0.9'
        self.path.write_text(json.dumps(self.card))
        updated, failures = merge_cards(self.root, self.rows, write=True)
        self.assertEqual(updated, [])
        self.assertIn('acme-dungeon', failures)
        self.assertEqual(json.loads(self.path.read_text()), self.card)


class KenneyCompatibility(unittest.TestCase):
    def test_curated_isometric_collection_keeps_compatibility_family(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            pid = 'kenney-isometric-miniature-dungeon'
            pack = add_pack(root, pid, 'kenney', 'CC0-1.0', {'tile.png': png(1, 1)})
            table = bcc.load_table()
            built = bcc.card(pack / 'pack.json', {}, table, None)
            self.assertEqual(built['describe']['set'], 'kenney-isometric-miniature')
            self.assertEqual(built['describe']['style_family'], 'isometric-2d')
            self.assertEqual(built['collection_info']['drawn_view'], 'iso')
            self.assertEqual(built['provenance']['describe.style_family']['by'], 'code')

            legacy_pack = add_pack(root, 'kenney-legacy-isometric', 'kenney', 'CC0-1.0', {'tile.png': png(1, 1)})
            legacy_tags = {'kenney-legacy-isometric': {'d': 'Isometric tile.', 'o': ['tile'], 'e': [], 's': [],
                                                      'r': ['floor'], 'sf': 'isometric-2d', 'pov': ['iso']}}
            legacy = bcc.card(legacy_pack / 'pack.json', legacy_tags, table, None)
            self.assertNotIn('style_family', legacy['describe'])
            self.assertEqual(legacy['collection_info']['drawn_view'], 'iso')


class Nb3Compatibility(unittest.TestCase):
    def test_existing_collection_gains_registry_membership_and_keeps_locks(self):
        with tempfile.TemporaryDirectory() as tmp:
            pid = 'nb3-pixel-character-craft'
            pack = add_pack(Path(tmp), pid, 'nb3', 'CC0-1.0', {'starter.png': png(16, 16)})
            manifest = pack / 'pack.json'
            table = bcc.load_table()
            with patch.object(bcc.pixel_drops, 'NB3', 'unrelated-pack'):
                old = bcc.card(manifest, {}, table, None)
            for field in ('style_family', 'set'):
                old['describe'].pop(field, None)
                old['provenance'].pop(f'describe.{field}', None)

            rebuilt = bcc.card(manifest, {}, table, old)
            self.assertEqual(rebuilt['describe'].get('set'), pid)
            self.assertEqual(rebuilt['describe'].get('style_family'), 'pixel-art')
            self.assertEqual(rebuilt['provenance']['describe.set']['input'], 'packages/asset-cards/data/style-families.json')
            self.assertEqual(rebuilt['rights'], old['rights'])
            with patch.object(bcc, 'NOW', '2026-12-01T00:00:00Z'):
                self.assertEqual(bcc.card(manifest, {}, table, rebuilt), rebuilt)

            lock = {'by': 'human', 'locked': True, 'at': bcc.NOW}
            for path in ('describe', 'describe.set', '*'):
                with self.subTest(lock=path):
                    locked = copy.deepcopy(old)
                    locked['describe']['set'] = 'reviewed-pose-references'
                    locked['provenance'][path] = lock
                    rebuilt = bcc.card(manifest, {}, table, locked)
                    self.assertEqual(rebuilt['describe']['set'], 'reviewed-pose-references')
                    self.assertEqual(rebuilt['provenance'][path], lock)


if __name__ == '__main__':
    unittest.main()
