"""Tests for build_collection_cards.py and install_itch_pack.py over a temp library (one pack per vendor class).

Needs the contracts validator built: pnpm --filter @ogm/contracts build.
Run: python3 -I scripts/assets/test_build_collection_cards.py
"""
import contextlib
import copy
import io
import json
import subprocess
import sys
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "py" / "audio"))
import build_collection_cards as bcc  # noqa: E402
import import_sidetrax  # noqa: E402
import install_itch_pack  # noqa: E402
import test_smallscaleint  # noqa: E402

KENNEY = "kenney-1-bit-pack"  # ids with rows in data/collection_tags.jsonl
SYNTY = "synty-animation-goblin-locomotion"
png = test_smallscaleint.png


def add_pack(root: Path, pid: str, vendor: str, license: str, files: dict, ver: str = "1.0") -> Path:
    d = root / "packs" / pid
    for name, data in files.items():
        f = d / ver / "extracted" / name
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(data)
    m = {"id": pid, "vendor": vendor, "title": pid.split("-", 1)[1].replace("-", " ").title(), "license": license,
         "requires": [], "current": ver, "versions": {ver: {"extracted_files": len(files), "added": "2026-10-30"}}}
    (d / "pack.json").write_text(json.dumps(m))
    return d


def card_of(root: Path, pid: str) -> dict:
    return json.loads((root / "packs" / pid / "collection.card.json").read_text())


def add_collection(pack: Path):
    card = bcc.card(pack / 'pack.json', {}, bcc.load_table(), None)
    (pack / 'collection.card.json').write_text(json.dumps(card))
    return card


def add_confirmed_cc_intake(root: Path, licence: str, processing: str = 'local-only') -> tuple[Path, dict, dict]:
    pid = 'acme-' + licence.lower().replace('.', '-')
    pack = add_pack(root, pid, 'acme', licence, {'asset.png': png(1, 1)})
    manifest_path = pack / 'pack.json'
    manifest = json.loads(manifest_path.read_text())
    manifest['license_source'] = '1.0/extracted/License.txt'
    manifest_path.write_text(json.dumps(manifest))
    card = add_collection(pack)
    confirmed = card['rights']['basis'][0]
    confirmed.update(confirmed_by='kevin', attribution='Credit the specific artist')
    card['rights'] = {**bcc.effective([confirmed]), 'processing': processing, 'basis': [confirmed]}
    manifest['usage_rights'] = {**card['rights'], 'confirmed_by': 'kevin', 'confirmed': confirmed['date']}
    manifest_path.write_text(json.dumps(manifest))
    (pack / 'collection.card.json').write_text(json.dumps(card))
    return pack, manifest, card


def validator_ok(*files: Path) -> bool:
    r = subprocess.run(["node", str(bcc.VALIDATOR), "--no-fixtures", *map(str, files)], capture_output=True, text=True)
    return r.returncode == 0 and "all checks passed" in r.stdout


class Library(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        add_pack(self.root, KENNEY, "kenney", "CC0-1.0", {"Tiles/a.png": png(16, 16), "License.txt": b"cc0"})
        add_pack(self.root, SYNTY, "synty", "synty-personal", {"Anim/run.fbx": b"f"}, ver="v1")
        add_pack(self.root, "limezu-test-pack", "limezu", "LimeZu-commercial", {"a.png": b"p"}, ver="2026-10-30")
        add_pack(self.root, "smallscaleint-2d-character-knight", "smallscaleint", "smallscaleint-itch", {
            **{f"Knight/Attack/{direction}/{frame}.png": png(64, 64) for direction in ("E", "N", "NE", "NW", "S", "SE", "SW", "W") for frame in range(2)},
            "Spritesheets/Shadowless/Knight/Attack.png": png(128, 512),
            "Spritesheets/With shadow/Knight/Attack.png": png(128, 512),
        })
        add_pack(self.root, "kaykit-adventurers", "kaykit", "kaykit", {"Models/gltf/Barrel.gltf": b"{}", "License.txt": b"cc0"}, ver="1.0")
        side = add_pack(self.root, "sidetrax-pack-60-battle", "sidetrax", "sidetrax-royalty-free", {"Charge.wav": b"RIFF"}, ver="v1")
        (side / "collection.card.json").write_text(json.dumps(import_sidetrax.draft_card("sidetrax-pack-60-battle", "Pack 60: Battle", 1, True)))

    def tearDown(self):
        self.tmp.cleanup()

    def test_unconfirmed_drop_licenses_keep_strict_rights(self):
        for vendor, licence in [('caseportman', 'caseportman-royalty-free'), ('tinyrpg', 'unknown-itch-free')]:
            pid = vendor + '-test'
            add_pack(self.root, pid, vendor, licence, {'sample.png': png(1, 1)})
            self.assertEqual(bcc.run(self.root, only=pid)['failures'], {})
            rights = card_of(self.root, pid)['rights']
            self.assertEqual(rights['uses'], ['vision-input'])
            self.assertEqual(rights['audience'], 'private')
            self.assertEqual(rights['redistribution'], 'none')
            self.assertEqual(rights['processing'], 'local-only')

    def test_creative_commons_packs_rebuild_and_keep_matching_confirmed_rights(self):
        # The Black Friday CC packs were refused here (#2280); a Kevin-confirmed card equal to the row survives a rebuild.
        for licence in ('CC-BY-4.0', 'CC-BY-ND-4.0', 'CC-BY-SA-4.0'):
            pid = 'acme-' + licence.lower().replace('.', '-')
            pack = add_pack(self.root, pid, 'acme', licence, {'sample.png': png(1, 1)})
            self.assertEqual(bcc.run(self.root, only=pid)['failures'], {})
            card = card_of(self.root, pid)
            licence_basis = card['rights']['basis'][0]
            licence_basis['confirmed_by'] = 'kevin'
            card['rights'] = {**{k: licence_basis[k] for k in ('uses', 'audience', 'redistribution', 'attribution')},
                              'processing': card['rights']['processing'], 'basis': [licence_basis]}
            (pack / 'collection.card.json').write_text(json.dumps(card))
            self.assertEqual(bcc.run(self.root, only=pid)['failures'], {})
            self.assertEqual(card_of(self.root, pid)['rights'], card['rights'])
        nd = card_of(self.root, 'acme-cc-by-nd-4-0')['rights']['uses']
        self.assertNotIn('derive-layout', nd)
        self.assertNotIn('style-reference', nd)

    def test_creative_commons_rebuild_keeps_credit_confirmed_at_intake(self):
        for licence in ('CC-BY-4.0', 'CC-BY-ND-4.0', 'CC-BY-SA-4.0'):
            with self.subTest(licence=licence):
                pack, manifest, card = add_confirmed_cc_intake(self.root, licence, processing='any')
                pid = pack.name
                path = pack / 'collection.card.json'
                card['status'] = 'tagged'
                card['describe'] = {'description': 'A dungeon monster', 'objects': ['slime'], 'roles': ['enemy']}
                card['provenance']['*']['tool'] = 'build_collection_cards@0.1'
                card['provenance']['describe'].update(by='model', model='claude-opus-5-5', tool='gm-tag-collection@0.1',
                                                      confidence=0.7)
                card['collection_info']['counts'].update({'audio': 3, 'audio/music/stinger': 3})
                card['collection_info']['search_summary'] = '3 stingers for a dungeon encounter'
                card['collection_info']['family_coverage'] = {'characters': True}
                (pack / '1.0' / 'extracted' / 'new.png').write_bytes(png(1, 1))
                path.write_text(json.dumps(card))

                report = bcc.run(self.root, only=pid)

                self.assertEqual(report['failures'], {})
                rebuilt = card_of(self.root, pid)
                self.assertEqual(rebuilt['rights'], card['rights'])
                self.assertEqual(rebuilt['describe'], card['describe'])
                self.assertEqual(rebuilt['provenance']['describe'], card['provenance']['describe'])
                self.assertEqual(rebuilt['status'], 'tagged')
                self.assertEqual(rebuilt['collection_info']['counts'], {'sprite': 2, 'audio': 3, 'audio/music/stinger': 3})
                self.assertEqual(rebuilt['collection_info']['search_summary'], card['collection_info']['search_summary'])
                self.assertEqual(rebuilt['collection_info']['family_coverage'], {'characters': True})
                self.assertTrue(validator_ok(path))

                original = path.read_bytes()
                self.assertEqual(bcc.run(self.root, only=pid)['vendors']['acme']['unchanged'], 1)
                self.assertEqual(path.read_bytes(), original)
                manifest['usage_rights']['basis'][0]['note'] = 'Different intake record'
                (pack / 'pack.json').write_text(json.dumps(manifest))
                report = bcc.run(self.root, only=pid)
                self.assertIn('rebuild would change confirmed rights', report['failures'][pid][0])
                self.assertEqual(path.read_bytes(), original)

    def test_creative_commons_rebuild_keeps_equivalent_intake_rights(self):
        pack, manifest, card = add_confirmed_cc_intake(self.root, 'CC-BY-ND-4.0')
        path = pack / 'collection.card.json'
        rights = card['rights']
        rights['basis'][0]['uses'].reverse()
        rights['basis'][0]['forbids'] = []
        rights['uses'] = rights['uses'][1:] + rights['uses'][:1]
        manifest['usage_rights'].update(rights)
        (pack / 'pack.json').write_text(json.dumps(manifest))
        path.write_text(json.dumps(card))
        self.assertTrue(validator_ok(path))

        report = bcc.run(self.root, only=pack.name)

        self.assertEqual(report['failures'], {})
        self.assertEqual(card_of(self.root, pack.name)['rights'], rights)

    def test_creative_commons_rebuild_keeps_intake_basis_order(self):
        pack, manifest, card = add_confirmed_cc_intake(self.root, 'CC-BY-4.0')
        basis = card['rights']['basis']
        basis.insert(0, {'type': 'decision', 'uses': ['vision-input'], 'audience': 'private', 'redistribution': 'none',
                         'set_by': {'role': 'admin', 'name': 'kevin'}, 'date': '2026-11-28', 'note': 'Local review only'})
        card['rights'].update(bcc.effective(basis))
        manifest['usage_rights'].update(card['rights'])
        (pack / 'pack.json').write_text(json.dumps(manifest))
        path = pack / 'collection.card.json'
        path.write_text(json.dumps(card))
        self.assertTrue(validator_ok(path))

        report = bcc.run(self.root, only=pack.name)

        self.assertEqual(report['failures'], {})
        self.assertEqual(card_of(self.root, pack.name)['rights'], card['rights'])

    def test_creative_commons_rebuild_keeps_collection_previews(self):
        pack, _, card = add_confirmed_cc_intake(self.root, 'CC-BY-SA-4.0')
        card['previews'] = {'sheet': 'private/previews/aa/audio-sheet.webp', 'clip': 'private/previews/ab/medley.ogg'}
        card['provenance']['previews.clip'] = {**card['provenance']['*'], 'input': 'Audio medley'}
        card.pop('flags')
        (pack / 'icon.png').write_bytes(png(1, 1))
        path = pack / 'collection.card.json'
        path.write_text(json.dumps(card))
        self.assertTrue(validator_ok(path))

        report = bcc.run(self.root, only=pack.name)

        self.assertEqual(report['failures'], {})
        rebuilt = card_of(self.root, pack.name)
        self.assertEqual(rebuilt['previews'], {**card['previews'], 'thumb': f'packs/{pack.name}/icon.png'})
        self.assertEqual(rebuilt['provenance']['previews.clip'], card['provenance']['previews.clip'])

    def test_creative_commons_rebuild_keeps_migrated_drawn_view(self):
        pack, _, card = add_confirmed_cc_intake(self.root, 'CC-BY-ND-4.0')
        path = pack / 'collection.card.json'
        card['describe'].update(style_family='isometric-2d', pov_fit=['iso'])
        path.write_text(json.dumps(card))

        self.assertEqual(bcc.run(self.root, only=pack.name)['failures'], {})
        migrated = card_of(self.root, pack.name)
        self.assertNotIn('style_family', migrated['describe'])
        self.assertEqual(migrated['collection_info']['drawn_view'], 'iso')
        self.assertEqual(migrated['rights'], card['rights'])

        report = bcc.run(self.root, only=pack.name)
        self.assertEqual(report['failures'], {})
        self.assertEqual(report['vendors']['acme']['unchanged'], 1)
        self.assertEqual(card_of(self.root, pack.name), migrated)

    def test_creative_commons_rebuild_keeps_review_status_for_unchanged_tags(self):
        pack, _, card = add_confirmed_cc_intake(self.root, 'CC-BY-4.0')
        card['status'] = 'reviewed'
        card['describe'].update(objects=['slime'], roles=['enemy'])
        path = pack / 'collection.card.json'
        path.write_text(json.dumps(card))
        self.assertTrue(validator_ok(path))

        self.assertEqual(bcc.run(self.root, only=pack.name)['failures'], {})
        self.assertEqual(card_of(self.root, pack.name)['status'], 'reviewed')

        tags = self.root / 'tags.jsonl'
        tags.write_text(json.dumps({'id': pack.name, 'd': 'A new description', 'o': ['slime'], 'e': [], 's': [],
                                    'r': ['enemy'], 'sf': 'pixel-art', 'pov': []}) + '\n')
        with mock.patch.object(bcc, 'TAGS', tags):
            self.assertEqual(bcc.run(self.root, only=pack.name)['failures'], {})
        self.assertEqual(card_of(self.root, pack.name)['status'], 'tagged')

    def test_creative_commons_rebuild_keeps_rejected_status(self):
        pack, _, card = add_confirmed_cc_intake(self.root, 'CC-BY-4.0')
        path = pack / 'collection.card.json'
        card['status'] = 'rejected'
        card['describe'].update(objects=['slime'], roles=['enemy'])
        path.write_text(json.dumps(card))
        self.assertTrue(validator_ok(path))

        builder = mock.Mock(return_value=[])
        with mock.patch.dict(bcc.ITEM_BUILDERS, {'acme': {pack.name: builder}}):
            report = bcc.run(self.root, only=pack.name)

        builder.assert_not_called()
        self.assertEqual(report['failures'], {})
        rebuilt = card_of(self.root, pack.name)
        self.assertEqual(rebuilt['status'], 'rejected')
        self.assertEqual(rebuilt['rights'], card['rights'])

    def test_creative_commons_rebuild_keeps_quarantined_status(self):
        pack, manifest, card = add_confirmed_cc_intake(self.root, 'CC-BY-4.0')
        path = pack / 'collection.card.json'
        card['status'] = 'quarantined'
        card['describe'].update(objects=['slime'], roles=['enemy'])
        basis = card['rights']['basis']
        basis.append({'type': 'decision', 'uses': ['vision-input'], 'audience': 'private', 'redistribution': 'none',
                      'set_by': {'role': 'admin', 'name': 'kevin'}, 'date': '2026-11-28', 'note': 'Quarantine this pack'})
        card['rights'].update(bcc.effective(basis))
        manifest['usage_rights'].update(card['rights'])
        (pack / 'pack.json').write_text(json.dumps(manifest))
        path.write_text(json.dumps(card))
        self.assertTrue(validator_ok(path))

        report = bcc.run(self.root, only=pack.name)

        self.assertEqual(report['failures'], {})
        rebuilt = card_of(self.root, pack.name)
        self.assertEqual(rebuilt['status'], 'quarantined')
        self.assertEqual(rebuilt['rights'], card['rights'])

    def test_creative_commons_intake_with_malformed_uses_fails_per_pack(self):
        pack, manifest, card = add_confirmed_cc_intake(self.root, 'CC-BY-4.0')
        self.assertEqual(bcc.run(self.root, only=pack.name)['failures'], {})
        path = pack / 'collection.card.json'
        card['rights']['uses'] = manifest['usage_rights']['uses'] = None
        (pack / 'pack.json').write_text(json.dumps(manifest))
        path.write_text(json.dumps(card))
        original = path.read_bytes()
        add_pack(self.root, 'acme-other', 'acme', 'CC-BY-4.0', {'asset.png': png(1, 1)})

        report = bcc.run(self.root, only='acme-*')

        self.assertEqual(list(report['failures']), [pack.name])
        self.assertIn('rebuild would change confirmed rights', report['failures'][pack.name][0])
        self.assertEqual(path.read_bytes(), original)
        self.assertEqual(report['vendors']['acme']['written'], 1)

    def test_creative_commons_intake_credit_cannot_preserve_grants_beyond_ceiling(self):
        pack, manifest, card = add_confirmed_cc_intake(self.root, 'CC-BY-ND-4.0')
        self.assertEqual(bcc.run(self.root, only=pack.name)['failures'], {})
        path = pack / 'collection.card.json'
        basis = card['rights']['basis']
        basis.append({'type': 'interpretation', 'uses': ['style-reference'], 'audience': 'public', 'redistribution': 'free',
                      'set_by': {'role': 'admin', 'name': 'kevin'}, 'date': '2026-11-28',
                      'note': 'Treat style-reference as a permitted use'})
        card['rights'].update(bcc.effective(basis))
        manifest['usage_rights'].update(card['rights'])
        (pack / 'pack.json').write_text(json.dumps(manifest))
        path.write_text(json.dumps(card))
        original = path.read_bytes()
        self.assertTrue(validator_ok(path))

        report = bcc.run(self.root, only=pack.name)

        self.assertIn('rebuild would change confirmed rights', report['failures'][pack.name][0])
        self.assertEqual(path.read_bytes(), original)

    def test_creative_commons_mismatch_does_not_replace_confirmed_rights(self):
        for licence in ('CC-BY-4.0', 'CC-BY-ND-4.0', 'CC-BY-SA-4.0'):
            for mismatch in ('attribution', 'processing', 'multiple-confirmations', 'declared-credit'):
                with self.subTest(licence=licence, mismatch=mismatch):
                    pid = 'acme-' + licence.lower().replace('.', '-') + '-' + mismatch
                    pack = add_pack(self.root, pid, 'acme', licence, {'sample.png': png(1, 1)})
                    self.assertEqual(bcc.run(self.root, only=pid)['failures'], {})
                    card = card_of(self.root, pid)
                    unconfirmed = copy.deepcopy(card)
                    confirmed = card['rights']['basis'][0]
                    confirmed['confirmed_by'] = 'kevin'
                    matching = dict(confirmed)
                    if mismatch in ('attribution', 'multiple-confirmations'):
                        confirmed['attribution'] = 'Credit the specific artist'
                    if mismatch == 'multiple-confirmations':
                        confirmed['uses'] = ['vision-input']
                    card['rights'] = {**{k: confirmed[k] for k in ('uses', 'audience', 'redistribution', 'attribution')},
                                      'processing': 'any' if mismatch == 'processing' else 'local-only',
                                      'basis': [confirmed, matching] if mismatch == 'multiple-confirmations' else [confirmed]}
                    if mismatch == 'declared-credit':
                        card['rights']['attribution'] = 'Credit the specific artist'
                    path = pack / 'collection.card.json'
                    path.write_text(json.dumps(card))
                    self.assertTrue(validator_ok(path))
                    original = path.read_bytes()

                    report = bcc.run(self.root, only=pid)

                    self.assertIn('rebuild would change confirmed rights', report['failures'][pid][0])
                    self.assertEqual(path.read_bytes(), original)
                    if licence == 'CC-BY-4.0' and mismatch == 'attribution':
                        stderr = io.StringIO()
                        with contextlib.redirect_stderr(stderr):
                            self.assertEqual(bcc.main(['--root', str(self.root), '--only', pid]), 1)
                        self.assertIn(pid, stderr.getvalue())
                        self.assertIn('rebuild would change confirmed rights', stderr.getvalue())
                        self.assertEqual(path.read_bytes(), original)
                        stderr = io.StringIO()
                        unsafe_report = {'vendors': {}, 'failures': {'pack\x1b\x7f\u202e': ['bad\nname']}}
                        with mock.patch.object(bcc, 'run', return_value=unsafe_report), contextlib.redirect_stderr(stderr):
                            self.assertEqual(bcc.main(['--root', str(self.root)]), 1)
                        self.assertNotIn('\x1b', stderr.getvalue())
                        self.assertNotIn('\x7f', stderr.getvalue())
                        self.assertNotIn('\u202e', stderr.getvalue())
                        self.assertIn(r'\u001b\u007f\u202e', stderr.getvalue())
                        self.assertEqual(len(stderr.getvalue().splitlines()), 2)
                        manifest_path = pack / 'pack.json'
                        manifest = json.loads(manifest_path.read_text())
                        manifest['versions']['2.0'] = manifest['versions']['1.0']
                        manifest['current'] = '2.0'
                        manifest_path.write_text(json.dumps(manifest))
                        self.assertEqual(bcc.run(self.root, only=pid)['failures'], {})
                        self.assertEqual(card_of(self.root, pid)['rights']['uses'], ['vision-input'])
                        path.write_bytes(original)
                        manifest['current'] = '1.0'
                        manifest['license'] = 'CC-BY-SA-4.0'
                        manifest_path.write_text(json.dumps(manifest))
                        self.assertEqual(bcc.run(self.root, only=pid)['failures'], {})
                        self.assertEqual(card_of(self.root, pid)['rights']['uses'], ['vision-input'])
                        manifest['license'] = licence
                        manifest_path.write_text(json.dumps(manifest))
                        unconfirmed['rights']['basis'][0]['attribution'] = 'Previous unconfirmed credit'
                        path.write_text(json.dumps(unconfirmed))
                        self.assertEqual(bcc.run(self.root, only=pid)['failures'], {})
                        self.assertEqual(card_of(self.root, pid)['rights']['uses'], ['vision-input'])
                        path.write_bytes(original)
                    table = bcc.load_table()
                    table[licence.lower()]['confirmed'] = {'by': 'kevin', 'on': '2026-11-28'}
                    self.assertEqual(bcc.run(self.root, only=pid, table=table)['failures'], {})

    def test_fresh_tiny_swords_enemy_card_keeps_standing_private_rights(self):
        pid = 'pixelfrog-tiny-swords-enemy'
        add_pack(self.root, pid, 'pixelfrog', 'LicenseRef-pixelfrog-enemy', {'sample.png': png(1, 1)})
        self.assertEqual(bcc.run(self.root, only=pid)['failures'], {})
        rights = card_of(self.root, pid)['rights']
        self.assertEqual(rights['audience'], 'private')
        self.assertEqual(rights['redistribution'], 'none')
        self.assertEqual(rights['processing'], 'local-only')

    def test_rebuild_keeps_only_matching_licence_confirmation(self):
        pid = 'caseportman-test'
        pack = add_pack(self.root, pid, 'caseportman', 'caseportman-royalty-free', {'sample.png': png(1, 1)})
        self.assertEqual(bcc.run(self.root, only=pid)['failures'], {})
        card = card_of(self.root, pid)
        licence = card['rights']['basis'][0]
        licence['confirmed_by'] = 'kevin'
        card['rights']['basis'] = [licence]
        (pack / 'collection.card.json').write_text(json.dumps(card))
        self.assertEqual(bcc.run(self.root, only=pid)['failures'], {})
        self.assertEqual(card_of(self.root, pid)['rights']['audience'], 'public')
        self.assertIn('confirmed 2026-10-30 (prior collection)', card_of(self.root, pid)['provenance']['rights']['input'])
        manifest = json.loads((pack / 'pack.json').read_text())
        manifest['current'] = '2.0'
        manifest['versions']['2.0'] = manifest['versions']['1.0']
        (pack / 'pack.json').write_text(json.dumps(manifest))
        self.assertEqual(bcc.run(self.root, only=pid)['failures'], {})
        self.assertEqual(card_of(self.root, pid)['rights']['audience'], 'private')
        manifest['current'] = '1.0'
        (pack / 'pack.json').write_text(json.dumps(manifest))
        # Restore the confirmed old version to check changed evidence separately.
        (pack / 'collection.card.json').write_text(json.dumps(card))
        card = card_of(self.root, pid)
        card['rights']['basis'][0]['ref'] = 'different-evidence.txt'
        (pack / 'collection.card.json').write_text(json.dumps(card))
        self.assertEqual(bcc.run(self.root, only=pid)['failures'], {})
        self.assertEqual(card_of(self.root, pid)['rights']['audience'], 'private')

    def test_tinyrpg_reader_measures_animation_strips(self):
        paths = {f'Characters(100x100 split)/Orc/Orc/Orc_{action}.png': png(frames * 100, 100)
                 for action, frames in [('Idle', 6), ('Walk', 8), ('Attack01', 6),
                                        ('Attack02', 6), ('Hurt', 4), ('Death', 4)]}
        paths['Characters(100x100 split)/Orc/Orc with shadows/Orc_Idle.png'] = png(600, 100)
        pack = add_pack(self.root, 'tinyrpg-characters-01-soldier-orc', 'tinyrpg', 'unknown-itch-free', paths)
        self.assertEqual(bcc.run(self.root, only=pack.name)['failures'], {})
        item, = (pack / 'cards').rglob('*.card.json')
        card = json.loads(item.read_text())
        self.assertTrue(validator_ok(item, pack / 'collection.card.json'))
        self.assertEqual(len(card['sprite']['animations'][1]['frames']), 8)
        self.assertEqual(len(card['sprite']['animations'][0]['sheets']), 2)

    def test_limezu_reader_writes_valid_item_cards_from_canonical_size(self):
        pack = add_pack(self.root, 'limezu-modern-farm', 'limezu', 'limezu-standard', {
            '32x32/Animated_32x32/Animated_sheets_32x32/Cow_32x32.png': png(32, 32),
            '16x16/Animated_16x16/Animated_sheets_16x16/Cow_16x16.png': png(16, 16),
        })
        report = bcc.run(self.root, only='limezu-modern-farm')
        self.assertEqual(report['failures'], {})
        cards = list((pack / 'cards').rglob('*.card.json'))
        self.assertEqual(len(cards), 1)
        self.assertTrue(validator_ok(cards[0], pack / 'collection.card.json'))
        self.assertEqual(len(json.loads(cards[0].read_text())['source']['files']), 2)

    def test_limezu_collection_only_pack_gets_searchable_source_cards(self):
        import hashlib
        pid = 'limezu-modern-interiors'
        rel = 'Rooms/Kitchen.png'
        data = png(32, 16)
        pack = add_pack(self.root, pid, 'limezu', 'limezu-standard', {rel: data})
        collection = add_collection(pack)
        collection['describe'].pop('style_family', None)
        collection['describe'].pop('set', None)
        (pack / 'collection.card.json').write_text(json.dumps(collection))
        report = bcc.run(self.root, only=pid, source_backfill=True)
        self.assertEqual(report['failures'], {})
        item, = (pack / 'cards').rglob('*.card.json')
        card = json.loads(item.read_text())
        self.assertTrue(validator_ok(item, pack / 'collection.card.json'))
        self.assertEqual(card['id'], f"t1:{pid}/file-{hashlib.sha256(rel.encode()).hexdigest()[:24]}@1.0")
        self.assertEqual(card['source']['files'][0]['path'], rel)
        self.assertEqual(card['source']['content_hash'], 'sha256:' + hashlib.sha256(data).hexdigest())
        self.assertEqual(card['collection'], f't1:{pid}@1.0')
        self.assertEqual(card['describe']['style_family'], 'pixel-art')
        self.assertEqual(card['describe']['pov_fit'], ['topdown'])
        # Re-running upgrades cards already written without classification.
        card.pop('describe')
        item.write_text(json.dumps(card))
        self.assertEqual(bcc.run(self.root, only=pid, source_backfill=True)['failures'], {})
        self.assertEqual(json.loads(item.read_text())['describe']['style_family'], 'pixel-art')

    def test_source_reader_prefers_collection_classification(self):
        pid = 'limezu-modern-interiors'
        pack = add_pack(self.root, pid, 'limezu', 'limezu-standard', {'wall.png': png(1, 1)})
        collection = add_collection(pack)
        collection['describe'].update(style_family='chunky-low-poly', pov_fit=['side'])
        (pack / 'collection.card.json').write_text(json.dumps(collection))
        self.assertEqual(bcc.run(self.root, only=pid, source_backfill=True)['failures'], {})
        item, = (pack / 'cards').rglob('*.card.json')
        self.assertNotIn('pov_fit', json.loads(item.read_text()).get('describe', {}))
        self.assertNotIn('style_family', json.loads(item.read_text()).get('describe', {}))

    def test_source_reader_keeps_locked_classification_per_card(self):
        pid = 'limezu-modern-interiors'
        pack = add_pack(self.root, pid, 'limezu', 'limezu-standard', {'a.png': png(1, 1), 'b.png': png(1, 1)})
        add_collection(pack)
        self.assertEqual(bcc.run(self.root, only=pid, source_backfill=True)['failures'], {})
        items = sorted((pack / 'cards').rglob('*.card.json'))
        locked = json.loads(items[0].read_text())
        locked['describe']['pov_fit'] = ['side']
        locked['provenance']['describe.pov_fit'] = {'by': 'human', 'at': '2026-10-31T00:00:00-07:00', 'locked': True}
        items[0].write_text(json.dumps(locked))
        self.assertEqual(bcc.run(self.root, only=pid, source_backfill=True)['failures'], {})
        self.assertEqual(json.loads(items[0].read_text())['describe']['pov_fit'], ['side'])
        self.assertEqual(json.loads(items[1].read_text())['describe']['pov_fit'], ['topdown'])

    def test_source_reader_refuses_to_replace_curated_cards(self):
        pid = 'limezu-modern-exteriors'
        pack = add_pack(self.root, pid, 'limezu', 'limezu-standard', {'wall.png': png(1, 1)})
        add_collection(pack)
        existing = pack / 'cards' / 'curated.card.json'
        existing.parent.mkdir()
        existing.write_text(json.dumps({'provenance': {'*': {'tool': 'human'}}}))
        report = bcc.run(self.root, only=pid, source_backfill=True)
        self.assertIn('refusing to replace curated item card', report['failures'][pid][0])
        self.assertEqual(json.loads(existing.read_text())['provenance']['*']['tool'], 'human')

    def test_source_reader_preserves_authoritative_collection_rights(self):
        pid = 'limezu-modern-exteriors'
        pack = add_pack(self.root, pid, 'limezu', 'limezu-standard', {'wall.png': png(1, 1)})
        collection = add_collection(pack)
        manifest = json.loads((pack / 'pack.json').read_text())
        manifest['usage_rights'] = {'uses': [], 'audience': 'private', 'redistribution': 'not-allowed'}
        (pack / 'pack.json').write_text(json.dumps(manifest))
        report = bcc.run(self.root, only=pid, source_backfill=True)
        self.assertEqual(report['failures'], {})
        self.assertEqual(json.loads((pack / 'collection.card.json').read_text()), collection)
        item, = (pack / 'cards').rglob('*.card.json')
        self.assertEqual(json.loads(item.read_text())['collection'], collection['id'])
        self.assertEqual(json.loads((pack / 'pack.json').read_text()), manifest)

    def test_source_reader_preserves_other_card_data(self):
        pid = 'limezu-modern-exteriors'
        pack = add_pack(self.root, pid, 'limezu', 'limezu-standard', {'wall.png': png(1, 1)})
        add_collection(pack)
        other = pack / 'cards' / '.indexignore'
        other.parent.mkdir()
        other.write_text('keep')
        report = bcc.run(self.root, only=pid, source_backfill=True)
        self.assertIn('refusing to replace other card data', report['failures'][pid][0])
        self.assertEqual(other.read_text(), 'keep')

    def test_new_limezu_pack_can_create_its_collection_first(self):
        pid = 'limezu-modern-exteriors'
        pack = add_pack(self.root, pid, 'limezu', 'limezu-standard', {'wall.png': png(1, 1)})
        self.assertEqual(bcc.run(self.root, only=pid)['failures'], {})
        self.assertTrue((pack / 'collection.card.json').exists())
        self.assertEqual(bcc.run(self.root, only=pid, source_backfill=True)['failures'], {})
        self.assertEqual(len(list((pack / 'cards').rglob('*.card.json'))), 1)

    def test_limezu_collection_refreshes_after_pack_upgrade(self):
        pid = 'limezu-modern-exteriors'
        pack = add_pack(self.root, pid, 'limezu', 'limezu-standard', {'wall.png': png(1, 1)})
        add_collection(pack)
        self.assertEqual(bcc.run(self.root, only=pid, source_backfill=True)['failures'], {})
        manifest = json.loads((pack / 'pack.json').read_text())
        manifest['current'] = '2.0'
        manifest['versions']['2.0'] = {'extracted_files': 1, 'added': '2026-10-30'}
        (pack / 'pack.json').write_text(json.dumps(manifest))
        extracted = pack / '2.0' / 'extracted'
        extracted.mkdir(parents=True)
        (extracted / 'wall.png').write_bytes(png(1, 1))
        self.assertEqual(bcc.run(self.root, only=pid)['failures'], {})
        self.assertEqual(card_of(self.root, pid)['id'], f't1:{pid}@2.0')
        self.assertEqual(bcc.run(self.root, only=pid, source_backfill=True)['failures'], {})
        item, = (pack / 'cards').rglob('*.card.json')
        self.assertTrue(json.loads(item.read_text())['id'].endswith('@2.0'))

    def test_source_reader_rejects_mismatched_collection_version(self):
        pid = 'limezu-modern-exteriors'
        pack = add_pack(self.root, pid, 'limezu', 'limezu-standard', {'wall.png': png(1, 1)})
        collection = add_collection(pack)
        collection['collection_info']['version'] = '../other'
        (pack / 'collection.card.json').write_text(json.dumps(collection))
        self.assertIn(pid, bcc.run(self.root, only=pid, source_backfill=True)['failures'])
        self.assertFalse((pack / 'cards').exists())

    def test_source_reader_checks_version_before_skipping_rejected_collection(self):
        pid = 'limezu-modern-exteriors'
        pack = add_pack(self.root, pid, 'limezu', 'limezu-standard', {'wall.png': png(1, 1)})
        path = pack / 'collection.card.json'
        collection = add_collection(pack)
        collection['status'] = 'rejected'
        path.write_text(json.dumps(collection))
        self.assertEqual(bcc.run(self.root, only=pid, source_backfill=True)['failures'], {})
        self.assertFalse((pack / 'cards').exists())

        add_pack(self.root, pid, 'limezu', 'limezu-standard', {'wall.png': png(1, 1)}, ver='2.0')
        report = bcc.run(self.root, only=pid, source_backfill=True)

        self.assertEqual(report['failures'][pid], ['collection card does not match current pack version'])
        self.assertEqual(card_of(self.root, pid), collection)
        self.assertFalse((pack / 'cards').exists())

    def test_source_reader_rejects_symlinked_cards_or_source_root(self):
        for target in ('cards', '1.0/extracted'):
            with self.subTest(target=target), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                pid = 'limezu-modern-exteriors'
                pack = add_pack(root, pid, 'limezu', 'limezu-standard', {'wall.png': png(1, 1)})
                add_collection(pack)
                outside = root / 'outside'
                outside.mkdir()
                link = pack / target
                if link.exists():
                    import shutil
                    shutil.rmtree(link)
                link.symlink_to(outside, target_is_directory=True)
                self.assertIn(pid, bcc.run(root, only=pid, source_backfill=True)['failures'])
                self.assertTrue(link.is_symlink())
                self.assertEqual(list(outside.iterdir()), [])

    def test_source_reader_preserves_interrupted_backup(self):
        pid = 'limezu-modern-exteriors'
        pack = add_pack(self.root, pid, 'limezu', 'limezu-standard', {'wall.png': png(1, 1)})
        add_collection(pack)
        backup = pack / '.smallscaleint-cards-backup'
        backup.mkdir()
        (backup / 'old.card.json').write_text('previous data')
        self.assertIn(pid, bcc.run(self.root, only=pid, source_backfill=True)['failures'])
        self.assertEqual((backup / 'old.card.json').read_text(), 'previous data')

    def test_source_reader_rejects_symlinked_pack_root(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            outside = root / 'outside'
            pid = 'limezu-modern-exteriors'
            pack = add_pack(outside, pid, 'limezu', 'limezu-standard', {'wall.png': png(1, 1)})
            add_collection(pack)
            (root / 'packs').mkdir()
            (root / 'packs' / pid).symlink_to(pack, target_is_directory=True)
            self.assertIn(pid, bcc.run(root, only=pid, source_backfill=True)['failures'])
            self.assertFalse((pack / 'cards').exists())

    def test_unrecognized_pack_contents_fail_without_replacing_existing_cards(self):
        pack = add_pack(self.root, 'limezu-modern-farm', 'limezu', 'limezu-standard', {
            'unexpected.png': png(32, 32),
        })
        report = bcc.run(self.root, only='limezu-modern-farm')
        self.assertIn('limezu-modern-farm', report['failures'])
        self.assertFalse((pack / 'collection.card.json').exists())

    def test_limezu_collection_records_compatible_collections(self):
        for peer in ('limezu-modern-interiors', 'limezu-modern-exteriors', 'limezu-modern-user-interface'):
            add_pack(self.root, peer, 'limezu', 'LimeZu-commercial', {'image.png': png(1, 1)})
        add_pack(self.root, 'limezu-modern-farm', 'limezu', 'limezu-standard', {
            '32x32/Animals_32x32/Cow_32x32.png': png(32, 32),
        })
        self.assertEqual(bcc.run(self.root, only='limezu-modern-farm')['failures'], {})
        card = card_of(self.root, 'limezu-modern-farm')
        self.assertEqual(card['describe']['set'], 'limezu-modern')
        self.assertEqual({r['id'] for r in card['related']}, {
            't1:limezu-modern-interiors@1.0', 't1:limezu-modern-exteriors@1.0',
            't1:limezu-modern-user-interface@1.0',
        })

    def test_limezu_item_preserves_a_locked_human_title(self):
        pack = add_pack(self.root, 'limezu-modern-farm', 'limezu', 'limezu-standard', {
            '32x32/Animated_32x32/Animated_sheets_32x32/Cow_32x32.png': png(32, 32),
        })
        self.assertEqual(bcc.run(self.root, only='limezu-modern-farm')['failures'], {})
        path = next((pack / 'cards').rglob('*.card.json'))
        card = json.loads(path.read_text())
        card['title'] = 'Curated cow'
        card['provenance']['title'] = {'by': 'human', 'locked': True, 'at': '2026-11-01T00:00:00Z'}
        path.write_text(json.dumps(card))
        self.assertEqual(bcc.run(self.root, only='limezu-modern-farm')['failures'], {})
        self.assertEqual(json.loads(path.read_text())['title'], 'Curated cow')

    def test_reader_refuses_to_delete_an_obsolete_locked_item(self):
        pack = add_pack(self.root, 'limezu-modern-farm', 'limezu', 'limezu-standard', {
            '32x32/Animated_32x32/Animated_sheets_32x32/Cow_32x32.png': png(32, 32),
        })
        self.assertEqual(bcc.run(self.root, only='limezu-modern-farm')['failures'], {})
        path = next((pack / 'cards').rglob('*.card.json'))
        card = json.loads(path.read_text())
        card['provenance']['title'] = {'by': 'human', 'locked': True, 'at': '2026-11-01T00:00:00Z'}
        obsolete = path.with_name('obsolete.card.json')
        obsolete.write_text(json.dumps(card))
        report = bcc.run(self.root, only='limezu-modern-farm')
        self.assertIn('limezu-modern-farm', report['failures'])
        self.assertTrue(obsolete.exists())

    def test_every_vendor_gets_a_valid_card_with_the_processing_default(self):
        """Packs the old script skipped (LimeZu) were invisible to search; vendor-licensed bytes must stay local."""
        rep = bcc.run(self.root)
        self.assertEqual(rep["failures"], {})
        pids = [KENNEY, SYNTY, "limezu-test-pack", "kaykit-adventurers", "sidetrax-pack-60-battle"]
        self.assertTrue(validator_ok(*(self.root / "packs" / p / "collection.card.json" for p in pids)))
        processing = {p: card_of(self.root, p)["rights"]["processing"] for p in pids}
        self.assertEqual(processing, {KENNEY: "any", SYNTY: "local-only", "limezu-test-pack": "local-only", "kaykit-adventurers": "any",
                                      "sidetrax-pack-60-battle": "local-only"})
        self.assertEqual(card_of(self.root, SYNTY)["license"], "LicenseRef-synty-personal")
        self.assertEqual(card_of(self.root, "kaykit-adventurers")["license"], "CC0-1.0")
        self.assertEqual(card_of(self.root, "kaykit-adventurers")["collection_info"]["counts"], {"model": 1})
        self.assertEqual(card_of(self.root, "kaykit-adventurers")["describe"]["style_family"], "chunky-low-poly")
        self.assertEqual(card_of(self.root, "kaykit-adventurers")["describe"]["set"], "kaykit")
        self.assertEqual(card_of(self.root, "kaykit-adventurers")["provenance"]["describe.style_family"]["by"], "code")
        self.assertEqual(card_of(self.root, KENNEY)["status"], "tagged")
        self.assertEqual(card_of(self.root, KENNEY)["describe"]["set"], "kenney-1-bit")
        set_provenance = card_of(self.root, KENNEY)["provenance"]["describe.set"]
        self.assertEqual(set_provenance["by"], "code")
        self.assertEqual(set_provenance["input"], "packages/asset-cards/data/style-families.json")

    def test_owner_confirmed_audio_licence_builds_a_private_local_collection_card(self):
        pack = add_pack(
            self.root,
            "drive-barbarian-chiptune",
            "kevin",
            "unknown-owned",
            {"01.wav": b"RIFF"},
            ver="v1",
        )

        report = bcc.run(self.root, only="drive-barbarian-chiptune")

        self.assertEqual(report["failures"], {})
        self.assertTrue(validator_ok(pack / "collection.card.json"))
        card = card_of(self.root, "drive-barbarian-chiptune")
        self.assertEqual(card["license"], "LicenseRef-kevin-owned")
        self.assertEqual(card["rights"]["audience"], "private")
        self.assertEqual(card["rights"]["redistribution"], "in-build")
        self.assertEqual(card["rights"]["processing"], "local-only")

    def test_untagged_pack_is_a_draft_seeded_from_its_title(self):
        """No describe tags are invented for packs the tags file does not cover."""
        bcc.run(self.root)
        c = card_of(self.root, "limezu-test-pack")
        self.assertEqual(c["status"], "draft")
        self.assertEqual(c["describe"], {"description": "Test Pack (Limezu)"})
        self.assertEqual(c["provenance"]["describe"]["by"], "filename")
        self.assertEqual(c["rights"]["attribution"], "LimeZu")

    def test_smallscaleint_pack_gets_world_and_one_semantic_character_card(self):
        rep = bcc.run(self.root)
        self.assertEqual(rep["failures"], {})
        pack = "smallscaleint-2d-character-knight"
        c = card_of(self.root, pack)
        self.assertEqual((c["describe"]["set"], c["describe"]["world"]), ("smallscaleint", "fantasy"))
        self.assertNotIn("style_family", c["describe"])
        cards = list((self.root / "packs" / pack / "cards").rglob("*.card.json"))
        self.assertEqual(len(cards), 1)
        item = json.loads(cards[0].read_text())
        self.assertEqual(item["sprite"]["drawn_view"], "iso")
        self.assertEqual((item["subkind"], [a["name"] for a in item["sprite"]["animations"]]),
                         ("character", ["attack"]))
        self.assertRegex(item["previews"]["thumb"], r"^private/previews/[0-9a-f]{2}/[0-9a-f]{16}-thumb\.webp$")
        self.assertTrue((self.root / item["previews"]["thumb"]).is_file())
        self.assertTrue(validator_ok(self.root / "packs" / pack / "collection.card.json", cards[0]))

    def test_unambiguous_isometric_tag_becomes_a_drawn_view(self):
        pack = "kenney-isometric-nature"
        add_pack(self.root, pack, "kenney", "CC0-1.0", {"Tiles/tree.png": png(16, 16)})
        self.assertEqual(bcc.run(self.root, only=pack)["failures"], {})
        card = card_of(self.root, pack)
        self.assertNotIn("style_family", card["describe"])
        self.assertEqual(card["collection_info"]["drawn_view"], "iso")
        self.assertTrue(validator_ok(self.root / "packs" / pack / "collection.card.json"))

    def test_locked_collection_view_survives_isometric_migration(self):
        pack = add_pack(self.root, "kenney-view-lock", "kenney", "CC0-1.0", {"Tiles/tree.png": png(16, 16)})
        table = bcc.load_table()
        old = bcc.card(pack / "pack.json", {}, table, None)
        old["describe"]["style_family"] = "isometric-2d"
        old["collection_info"]["drawn_view"] = "topdown"
        old["provenance"]["*"]["tool"] = "gm-intake@0.1"
        old["provenance"]["collection_info.drawn_view"] = {
            "by": "human", "at": "2026-11-01T00:00:00Z", "locked": True,
        }

        rebuilt = bcc.card(pack / "pack.json", {}, table, old)

        self.assertNotIn("style_family", rebuilt["describe"])
        self.assertEqual(rebuilt["collection_info"]["drawn_view"], "topdown")
        self.assertEqual(old["collection_info"]["drawn_view"], "topdown")

    def test_smallscaleint_sheet_thumbnail_crops_the_measured_south_row(self):
        pack = "smallscaleint-2d-character-knight"
        pack_dir = self.root / "packs" / pack
        collection = bcc.card(pack_dir / "pack.json", {}, bcc.load_table(), None)
        cards = bcc.smallscaleint.build_cards(pack_dir, collection)
        jobs = bcc.smallscaleint_thumbnails.thumbnail_jobs(self.root, {pack: cards})
        self.assertEqual(jobs[0]["extract"], {"left": 0, "top": 128, "width": 64, "height": 64})

    def test_thumbnail_failure_writes_neither_collection_nor_item_cards(self):
        pack = "smallscaleint-2d-character-knight"
        with mock.patch.object(
            bcc.smallscaleint_thumbnails,
            "render_thumbnails",
            side_effect=ValueError("thumbnail renderer failed"),
        ):
            rep = bcc.run(self.root, only=pack)
        self.assertIn("thumbnail renderer failed", " ".join(rep["failures"][pack]))
        self.assertFalse((self.root / "packs" / pack / "collection.card.json").exists())
        self.assertFalse((self.root / "packs" / pack / "cards").exists())

    def test_thumbnail_renderer_rejects_escapes_and_cleans_failed_output(self):
        source = "packs/smallscaleint-2d-character-knight/1.0/extracted/Spritesheets/With shadow/Knight/Attack.png"
        with tempfile.TemporaryDirectory() as outside_tmp:
            outside = Path(outside_tmp)
            outside_image = outside / "outside.png"
            outside_image.write_bytes(png(64, 64))

            with self.subTest("input traversal"):
                relative_outside = f"../{outside.name}/outside.png"
                with self.assertRaisesRegex(ValueError, "thumbnail input escapes asset root"):
                    bcc.smallscaleint_thumbnails.render_thumbnails(
                        self.root,
                        [{"input": relative_outside, "output": "private/previews/input-escape.webp"}],
                    )

            with self.subTest("output traversal"):
                escaped_output = outside / "escaped.webp"
                with self.assertRaisesRegex(ValueError, "thumbnail output escapes asset root"):
                    bcc.smallscaleint_thumbnails.render_thumbnails(
                        self.root,
                        [{"input": source, "output": f"../{outside.name}/escaped.webp"}],
                    )
                self.assertFalse(escaped_output.exists())

            with self.subTest("existing output symlink"):
                output = self.root / "private" / "previews" / "linked.webp"
                output.parent.mkdir(parents=True, exist_ok=True)
                target = outside / "target.webp"
                target.write_bytes(b"outside")
                output.symlink_to(target)
                with self.assertRaisesRegex(ValueError, "thumbnail output is a symlink"):
                    bcc.smallscaleint_thumbnails.render_thumbnails(
                        self.root,
                        [{"input": source, "output": "private/previews/linked.webp"}],
                    )

            with self.subTest("failed crop cleanup"):
                failed = self.root / "private" / "previews" / "failed.webp"
                with self.assertRaisesRegex(ValueError, "thumbnail renderer failed"):
                    bcc.smallscaleint_thumbnails.render_thumbnails(
                        self.root,
                        [{
                            "input": source,
                            "output": "private/previews/failed.webp",
                            "extract": {"left": 10_000, "top": 0, "width": 64, "height": 64},
                        }],
                    )
                self.assertFalse(failed.exists())
                self.assertEqual(list(failed.parent.glob("failed.webp.*.tmp.webp")), [])

    def test_smallscaleint_layout_failure_replaces_neither_collection_nor_item_cards(self):
        pack = "smallscaleint-2d-character-knight"
        sheet = self.root / "packs" / pack / "1.0" / "extracted" / "Spritesheets" / "Shadowless" / "Knight" / "Attack.png"
        sheet.write_bytes(png(130, 512))
        rep = bcc.run(self.root, only=pack)
        self.assertIn(pack, rep["failures"])
        self.assertFalse((self.root / "packs" / pack / "collection.card.json").exists())
        self.assertFalse((self.root / "packs" / pack / "cards").exists())

    def test_filtered_smallscaleint_run_preserves_the_complete_sheet_tree(self):
        second = "smallscaleint-2d-character-pack-1"
        add_pack(self.root, second, "smallscaleint", "smallscaleint-itch", {
            "Character/Idle/0.png": png(64, 64),
            "Character/Idle/1.png": png(64, 64),
        })
        self.assertEqual(bcc.run(self.root)["failures"], {})
        sheets = self.root / "sets" / "smallscaleint" / "sheets"
        marker = sheets / "complete-run.marker"
        marker.write_text("preserve until every installed pack is rebuilt")

        self.assertEqual(bcc.run(self.root, only="smallscaleint-2d-character-knight")["failures"], {})
        self.assertTrue(marker.exists())

    def test_sidetrax_gets_the_confirmed_licence_and_keeps_kevins_interpretation(self):
        """Kevin confirmed the Sidetrax licence: in-game opens, vision-input stays through his interpretation."""
        bcc.run(self.root)
        c = card_of(self.root, "sidetrax-pack-60-battle")
        self.assertEqual(sorted(c["rights"]["uses"]), ["in-game", "vision-input"])
        self.assertEqual(c["rights"]["redistribution"], "in-build")
        interp = [b for b in c["rights"]["basis"] if b["type"] == "interpretation"]
        self.assertEqual(interp[0]["note"], import_sidetrax.INTERPRETATION_NOTE)
        self.assertEqual(c["status"], "draft")

    def test_sidetrax_with_description_objects_and_roles_is_tagged(self):
        """The C3 rule: tagged only once the descriptive core exists."""
        cc = self.root / "packs" / "sidetrax-pack-60-battle" / "collection.card.json"
        old = json.loads(cc.read_text())
        old["describe"].update(description="Battle music", objects=["drum"], roles=["music-bed"])
        cc.write_text(json.dumps(old))
        bcc.run(self.root)
        self.assertEqual(card_of(self.root, "sidetrax-pack-60-battle")["status"], "tagged")

    def test_second_run_is_byte_identical(self):
        """Re-running the migration must not churn timestamps on cards whose content did not change."""
        bcc.run(self.root)
        files = sorted((self.root / "packs").glob("*/collection.card.json"))
        before = {f: (f.read_bytes(), f.stat().st_mtime_ns) for f in files}
        time.sleep(1.1)  # NOW has one-second resolution; a rebuilt card would differ
        import importlib
        importlib.reload(bcc)
        rep = bcc.run(self.root)
        self.assertEqual(sum(v["written"] for v in rep["vendors"].values()), 0)
        self.assertEqual({f: (f.read_bytes(), f.stat().st_mtime_ns) for f in files}, before)

    def test_locked_describe_field_survives(self):
        """A field Kevin locked is never overwritten by the tags file."""
        bcc.run(self.root)
        cc = self.root / "packs" / KENNEY / "collection.card.json"
        c = json.loads(cc.read_text())
        c["describe"]["pov_fit"] = ["iso"]
        c["provenance"]["describe.pov_fit"] = {"by": "human", "at": "2026-10-31T00:00:00-07:00", "locked": True}
        cc.write_text(json.dumps(c))
        bcc.run(self.root)
        after = card_of(self.root, KENNEY)
        self.assertEqual(after["describe"]["pov_fit"], ["iso"])
        self.assertTrue(after["provenance"]["describe.pov_fit"]["locked"])

    def test_locked_describe_drives_status(self):
        """Status is derived from what is written, so a locked full describe on an untagged pack makes it tagged."""
        bcc.run(self.root)
        cc = self.root / "packs" / "limezu-test-pack" / "collection.card.json"
        c = json.loads(cc.read_text())
        c["describe"] = {"description": "Modern rooms", "objects": ["sofa"], "roles": ["furniture"]}
        c["provenance"]["describe"] = {"by": "human", "at": "2026-10-31T00:00:00-07:00", "locked": True}
        cc.write_text(json.dumps(c))
        bcc.run(self.root)
        self.assertEqual(card_of(self.root, "limezu-test-pack")["status"], "tagged")

    def test_interpretation_is_dropped_when_the_licence_changes(self):
        """Kevin's reading of one licence must not widen a different licence's rights."""
        cc = self.root / "packs" / "sidetrax-pack-60-battle" / "collection.card.json"
        old = json.loads(cc.read_text())
        old["license"] = "LicenseRef-itch-custom"
        old["rights"]["basis"][2]["uses"] = ["vision-input", "derive-layout"]
        cc.write_text(json.dumps(old))
        bcc.run(self.root)
        c = card_of(self.root, "sidetrax-pack-60-battle")
        self.assertEqual([b["type"] for b in c["rights"]["basis"]], ["license"])
        self.assertNotIn("derive-layout", c["rights"]["uses"])

    def test_admin_decision_survives_and_narrows(self):
        """A decision Kevin recorded on a card is kept across rebuilds and still narrows the rights."""
        bcc.run(self.root)
        cc = self.root / "packs" / KENNEY / "collection.card.json"
        c = json.loads(cc.read_text())
        c["rights"]["basis"].append({"type": "decision", "uses": ["in-game"], "audience": "private", "redistribution": "none",
                                     "set_by": {"role": "admin", "name": "kevin"}, "date": "2026-10-31"})
        cc.write_text(json.dumps(c))
        self.assertEqual(bcc.run(self.root)["failures"], {})
        r = card_of(self.root, KENNEY)["rights"]
        self.assertEqual((r["uses"], r["audience"], r["redistribution"]), (["in-game"], "private", "none"))

    def test_audio_counts_from_the_audio_tagger_survive(self):
        """build_audio_cards.py owns the audio counts; rebuilding the collection card must not reset them."""
        bcc.run(self.root)
        cc = self.root / "packs" / KENNEY / "collection.card.json"
        c = json.loads(cc.read_text())
        c["collection_info"]["counts"].update({"audio": 3, "audio/music/stinger": 3})
        cc.write_text(json.dumps(c))
        bcc.run(self.root)
        counts = card_of(self.root, KENNEY)["collection_info"]["counts"]
        self.assertEqual((counts["audio"], counts["audio/music/stinger"], counts["sprite"]), (3, 3, 1))

    def test_measured_ref_height_survives_a_rebuild(self):
        """The pack's ref_height is measured at intake and sets every render's pixel scale (#2337)."""
        bcc.run(self.root)
        cc = self.root / "packs" / KENNEY / "collection.card.json"
        c = json.loads(cc.read_text())
        c["collection_info"]["ref_height"] = 0.78
        cc.write_text(json.dumps(c))
        bcc.run(self.root)
        self.assertEqual(card_of(self.root, KENNEY)["collection_info"]["ref_height"], 0.78)

    def test_unknown_licence_fails_loudly_and_writes_nothing(self):
        """An unmapped licence must not silently get someone else's ceiling."""
        add_pack(self.root, "acme-mystery", "acme", "made-up", {"a.png": b"p"})
        self.assertEqual(bcc.main(["--root", str(self.root)]), 1)
        self.assertIn("acme-mystery", bcc.run(self.root)["failures"])
        self.assertFalse((self.root / "packs" / "acme-mystery" / "collection.card.json").exists())

    def test_dry_run_writes_nothing(self):
        bcc.run(self.root, dry_run=True)
        self.assertFalse((self.root / "packs" / KENNEY / "collection.card.json").exists())


class ItchInstaller(unittest.TestCase):
    def test_installer_writes_rights_the_schema_accepts(self):
        """The old installer wrote redistribution 'not-allowed' and a string basis, which the schema rejects."""
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "dl"
            src.mkdir()
            (src / "sources.json").write_text(json.dumps({"page": "https://example.itch.io/ufo"}))
            with zipfile.ZipFile(src / "ufo.zip", "w") as z:
                z.writestr("ufo/ship.png", b"p")
            root = tmp / "lib"
            install_itch_pack.main([str(src), "acme-ufo", "UFO pack", "Store page: commercial use ok.", "--extract", "ufo",
                                    "--root", str(root)])
            pj = json.loads((root / "packs" / "acme-ufo" / "pack.json").read_text())
            self.assertEqual(pj["license"], "LicenseRef-itch-custom")
            rights = pj["usage_rights"]
            self.assertEqual(rights["redistribution"], "none")  # unconfirmed row: strict default until Kevin confirms
            self.assertEqual(rights["basis"][0]["type"], "license")
            rep = bcc.run(root)
            self.assertEqual(rep["failures"], {})
            self.assertEqual(card_of(root, "acme-ufo")["rights"], rights)

    def test_smallscaleint_default_licence_and_unknown_override_fail_before_install(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src = tmp / "dl"
            src.mkdir()
            (src / "sources.json").write_text(json.dumps({"page": "https://smallscaleint.itch.io/example"}))
            with zipfile.ZipFile(src / "pack.zip", "w") as archive:
                archive.writestr("pack/Walk.png", png(64, 512))
            root = tmp / "library"
            install_itch_pack.main([
                str(src), "smallscaleint-example", "Example", "SmallScaleInt licence", "--extract", "pack",
                "--root", str(root),
            ])
            manifest = json.loads((root / "packs" / "smallscaleint-example" / "pack.json").read_text())
            self.assertEqual(manifest["license"], "LicenseRef-smallscaleint-itch")

            rejected_root = tmp / "rejected-library"
            with self.assertRaises(KeyError):
                install_itch_pack.main([
                    str(src), "smallscaleint-rejected", "Rejected", "Unknown", "--extract", "pack",
                    "--license-id", "LicenseRef-not-real", "--root", str(rejected_root),
                ])
            self.assertFalse(rejected_root.exists())


def load_tests(loader, tests, pattern):
    """The asset-card package's existing Python entrypoint also owns the SmallScaleInt reader suite."""
    tests.addTests(loader.loadTestsFromModule(test_smallscaleint))
    return tests


if __name__ == "__main__":
    unittest.main()
