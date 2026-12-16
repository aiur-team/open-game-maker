"""Collection card tests for camera metadata and preservation of authored tags."""
import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path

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

    def test_smallscaleint_reader_registration_does_not_assign_a_set(self):
        for pid in ('smallscaleint-2d-dinosaurs-pack-1', 'smallscaleint-2d-hd-zombie-city-tileset'):
            with self.subTest(pack=pid):
                pack = add_pack(self.root, pid, 'smallscaleint', 'smallscaleint-itch', {'tile.png': png(1, 1)})
                card = bcc.card(pack / 'pack.json', {}, bcc.load_table(), None)
                self.assertIn(pid, bcc.smallscaleint.PACKS)
                self.assertNotIn('set', card['describe'])
                self.assertNotIn('diorama', card.get('previews', {}))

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


if __name__ == '__main__':
    unittest.main()
