"""Synthetic view evidence for the two verified LimeZu Modern collections."""
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import build_collection_cards as bcc  # noqa: E402
from test_build_collection_cards import add_collection, add_pack, png  # noqa: E402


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


if __name__ == '__main__':
    unittest.main()
