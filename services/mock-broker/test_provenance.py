"""Broker image receipts (core #3218): every image the broker writes carries an `ogm.asset-provenance/1` receipt with
the actual model, its pack references as cards with pins, the output digest and an opaque prompt reference, and the
Executor broker writes the same receipt through the staged adapter. A local-only reference stays on the approved Codex
route and never reaches the paid bake-off."""

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(tempfile.mkdtemp(prefix='mock-provenance-test-'))
LIB = ROOT / 'assets-local'
WS = ROOT / 'w' / 'owner' / 'repo' / '9'
os.environ.update(MOCK_LIBRARY=str(LIB), MOCK_WORKSPACES=str(ROOT / 'w' / '*' / '*' / '*'), MOCK_EXTRA_WORKSPACES='',
                  MOCK_STATE_DIR=str(ROOT / 'state'))
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import mock_broker as mb  # noqa: E402

PNG = b'\x89PNG\r\n\x1a\nprovenance'
PROMPT = 'a secret prompt about the harbour'


def write(p: Path, data) -> Path:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(data) if isinstance(data, bytes) else p.write_text(json.dumps(data))
    return p


def pack(slug, processing='any', card_id=True):
    d = LIB / 'packs' / slug
    write(d / 'tiles' / 'a.png', PNG + slug.encode())
    write(d / 'tiles' / 'b.png', PNG + slug.encode() + b'b')
    card = {'rights': {'uses': ['style-reference'], 'processing': processing}}
    if card_id: card['id'] = 't1:%s@1.0.0' % slug
    write(d / 'collection.card.json', card)


def ref(slug, f='a.png'):
    return 'assets-local/packs/%s/tiles/%s' % (slug, f)


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def setUpModule():
    (ROOT / 'state').mkdir(parents=True, exist_ok=True)
    mb.IMAGE_MODEL = str(write(ROOT / 'image-model.json', {'model': 'test-model', 'effort': 'max'}))
    for d in ('requests', 'done', 'uploads'):
        (WS / '.gm-mock' / d).mkdir(parents=True, exist_ok=True)
    LIB.mkdir(parents=True, exist_ok=True)
    os.symlink(LIB, WS / 'assets-local')
    pack('harbour-kit')
    pack('harbour-props')
    pack('local-kit', processing='local-only')
    pack('uncarded-kit', card_id=False)
    write(LIB / 'sets' / 'harbour' / 'showcase.png', PNG + b'set')


def tearDownModule():
    shutil.rmtree(ROOT, ignore_errors=True)


def leaks(receipts):
    text = json.dumps(receipts)
    return [s for s in (PROMPT, str(ROOT), str(WS), '/home/', 'assets-local') if s in text]


class BrokerReceipts(unittest.TestCase):
    def setUp(self):
        self.calls = []
        patches = [mock.patch.object(mb, 'generate', lambda req, refs: (PNG, 0.0, 'codex:test-model/max', '')),
                   mock.patch.object(mb, 'generate_openrouter', side_effect=self.paid)]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)

    def paid(self, req, refs):
        self.calls.append(refs)
        return PNG + b'nb3', 0.05, mb.BAKEOFF_MODEL, ''

    def run_request(self, rid, refs, **extra):
        f = write(WS / '.gm-mock' / 'requests' / (rid + '.json'),
                  {'id': rid, 'prompt': PROMPT, 'out': 'out', 'refs': refs, 'aspect': '9:16', 'bakeoff': False, **extra})
        os.rename(f, str(f) + '.taken')
        mb.handle(os.path.realpath(WS), str(f))
        return json.loads((WS / '.gm-mock' / 'done' / (rid + '.json')).read_text())

    def test_style_guided_mock_records_its_references_digest_and_ai_flag(self):
        done = self.run_request('guided', [ref('harbour-kit'), ref('harbour-props', 'b.png')])
        self.assertTrue(done['ok'], done)
        receipt = done['receipts']['guided.png']
        digest = sha(WS / 'out' / 'guided.png')
        self.assertEqual(receipt, {
            'schema': 'ogm.asset-provenance/1', 'kind': 'generated',
            'producer': {'type': 'tool', 'name': 'mock-broker'}, 'ai_generated': True,
            'model': {'provider': 'codex', 'name': 'test-model'},
            'prompt': {'status': 'recorded', 'ref': 'mock-report:guided'},
            'output': {'kind': 'texture', 'blob': 'sha256:' + digest, 'sha256': digest},
            'inputs': [
                {'role': 'reference', 'id': 't1:harbour-kit@1.0.0', 'member': 'tiles/a.png',
                 'pin': sha(LIB / 'packs' / 'harbour-kit' / 'tiles' / 'a.png')},
                {'role': 'reference', 'id': 't1:harbour-props@1.0.0', 'member': 'tiles/b.png',
                 'pin': sha(LIB / 'packs' / 'harbour-props' / 'tiles' / 'b.png')}],
            'lineage': 'complete'})
        self.assertEqual(leaks(done['receipts']), [])

    def test_a_reference_without_a_pack_card_leaves_the_lineage_unresolved(self):
        done = self.run_request('set-ref', [ref('harbour-kit'), 'assets-local/sets/harbour/showcase.png'])
        receipt = done['receipts']['set-ref.png']
        self.assertEqual(receipt['lineage'], 'unresolved')
        self.assertEqual([i['id'] for i in receipt['inputs']], ['t1:harbour-kit@1.0.0'])
        done = self.run_request('uncarded', [ref('harbour-kit'), ref('uncarded-kit')])
        self.assertEqual(done['receipts']['uncarded.png']['lineage'], 'unresolved')

    def test_a_refused_reference_produces_no_receipt(self):
        write(LIB / 'packs' / 'noai' / 'collection.card.json', {'id': 't1:noai@1', 'rights': {'uses': ['ship']}})
        write(LIB / 'packs' / 'noai' / 'tiles' / 'a.png', PNG)
        done = self.run_request('denied', [ref('harbour-kit'), ref('noai')])
        self.assertFalse(done['ok'])
        self.assertNotIn('receipts', done)

    def test_local_only_reference_stays_on_the_codex_route_and_skips_the_bake_off(self):
        with mock.patch.dict(os.environ, {'MOCK_BAKEOFF': '1'}):
            done = self.run_request('local', [ref('local-kit'), ref('harbour-kit')], bakeoff=True)
        self.assertTrue(done['ok'], done)
        self.assertEqual(self.calls, [])
        self.assertIn('local-only reference on the openrouter route', done['bakeoff']['skipped'])
        self.assertEqual(list(done['receipts']), ['local.png'])

    def test_bake_off_image_gets_its_own_receipt_with_its_model(self):
        with mock.patch.dict(os.environ, {'MOCK_BAKEOFF': '1'}):
            done = self.run_request('master', [ref('harbour-kit'), ref('harbour-props')], bakeoff=True)
        self.assertEqual(len(self.calls), 1)
        receipt = done['receipts']['master-nb3.png']
        self.assertEqual(receipt['model'], {'provider': 'openrouter', 'name': mb.BAKEOFF_MODEL})
        self.assertEqual(receipt['output']['sha256'], sha(WS / 'out' / 'master-nb3.png'))
        self.assertNotEqual(receipt['output']['sha256'], done['receipts']['master.png']['output']['sha256'])


class LogoReceipts(unittest.TestCase):
    def render(self, req, refs, timeout, publish):
        publish(0, PNG + b'logo')
        return None, 0.0, 'codex-cli', ''

    def test_each_published_option_has_a_receipt_and_a_creator_upload_is_unresolved(self):
        rid = '0b8f9d2e-6f53-4c3e-9c43-0d7a1f1c2b3a'
        upload = write(WS / '.gm-mock' / 'uploads' / (rid + '.png'), PNG + b'upload')
        card = LIB / 'packs' / 'harbour-kit' / 'collection.card.json'
        refs = [os.path.realpath(LIB / 'packs' / 'harbour-kit' / 'tiles' / 'a.png')]
        req = {'id': rid, 'kind': 'new-game-logo', 'title': 'Lantern Bay', 'out': 'previews', 'refs': refs,
               'referenceCards': [{'path': 'packs/harbour-kit/collection.card.json', 'sha256': sha(card)}],
               'direction': {'messages': [PROMPT]}}
        path = WS / '.gm-mock' / 'requests' / (rid + '.json')
        for attempt in (refs, [str(upload)] + refs):
            write(Path(str(path) + '.taken'), dict(req, refs=attempt))
            with (mock.patch.object(mb, 'LOGO_WORKSPACE', str(WS)), mock.patch.object(mb, 'generate_logos', self.render)):
                mb.handle(str(WS), str(path))
            done = json.loads((WS / '.gm-mock' / 'done' / (rid + '.json')).read_text())
            self.assertTrue(done['ok'], done)
            receipt = done['receipts'][rid + '-0.png']
            self.assertEqual(receipt['output']['kind'], 'ui')
            self.assertEqual(receipt['model'], {'provider': 'codex', 'name': 'test-model'})
            self.assertEqual(receipt['output']['sha256'], sha(WS / 'previews' / (rid + '-0.png')))
            self.assertEqual([i['id'] for i in receipt['inputs']], ['t1:harbour-kit@1.0.0'])
            self.assertEqual(receipt['lineage'], 'complete' if attempt is refs else 'unresolved')
            self.assertEqual(leaks(done['receipts']), [])


class ExecutorAdapter(unittest.TestCase):
    def setUp(self):
        self.scratch = Path(tempfile.mkdtemp(prefix='receipts-', dir=ROOT))
        self.repo = HERE.parents[1]
        self.broker = self.scratch / 'mock-broker.py'
        shutil.copy(HERE / 'fixtures' / 'executor_broker.py', self.broker)
        codex = write(self.scratch / 'fake-codex', '')
        codex.write_text('#!/bin/sh\nexit 0\n')
        codex.chmod(0o755)
        self.env = dict(os.environ, MOCK_LIBRARY=str(LIB), MOCK_WORKSPACES=str(self.scratch / 'none' / '*'),
                        MOCK_EXTRA_WORKSPACES=str(WS), MOCK_LOG=str(self.scratch / 'broker.log'),
                        MOCK_CODEX_BIN=str(codex))

    def stage(self, source, output):
        return subprocess.run([sys.executable, '-I', str(self.repo / 'ops/patches/stage-mock-broker-receipts.py'),
                               '--broker', str(source), '--core', str(self.repo), '--output', str(output)],
                              text=True, capture_output=True, timeout=10)

    def test_staged_executor_broker_writes_the_core_receipt(self):
        staged = self.scratch / 'staged.py'
        result = self.stage(self.broker, staged)
        self.assertEqual(result.returncode, 0, result.stderr)
        write(WS / '.gm-mock' / 'requests' / 'exec-1.json',
              {'id': 'exec-1', 'prompt': PROMPT, 'out': 'exec-out', 'refs': [ref('harbour-kit'), ref('harbour-props')]})
        run = subprocess.run([sys.executable, '-I', str(staged), '--once'], env=self.env, text=True,
                             capture_output=True, timeout=10)
        self.assertEqual(run.returncode, 0, run.stderr)
        done = json.loads((WS / '.gm-mock' / 'done' / 'exec-1.json').read_text())
        receipt = done['receipts']['exec-1.png']
        self.assertEqual(receipt['output']['sha256'], sha(WS / 'exec-out' / 'exec-1.png'))
        self.assertEqual(receipt['model'], {'provider': 'codex', 'name': 'test-model'})
        self.assertEqual(receipt['lineage'], 'complete')
        self.assertEqual(len(receipt['inputs']), 2)
        self.assertEqual(leaks(done['receipts']), [])

    def test_stager_refuses_a_broker_that_already_writes_receipts_or_an_unknown_one(self):
        staged = self.scratch / 'staged.py'
        self.assertEqual(self.stage(self.broker, staged).returncode, 0)
        again = self.stage(staged, self.scratch / 'twice.py')
        self.assertEqual(again.returncode, 1)
        self.assertIn('already writes receipts', again.stderr)
        self.broker.write_text(self.broker.read_text().replace('def handle(ws, f):', 'def handle(ws, f, extra=None):'))
        odd = self.stage(self.broker, self.scratch / 'odd.py')
        self.assertEqual(odd.returncode, 1)
        self.assertIn('unrecognized handle signature', odd.stderr)


class RequesterSavesTheReceipt(unittest.TestCase):
    def test_request_mock_writes_the_primary_receipt_for_gm_assets_register(self):
        root = Path(tempfile.mkdtemp(prefix='requester-', dir=ROOT))
        (root / '.git').mkdir()
        write(root / 'out' / 'hero.png', PNG)
        write(root / 'prompt.md', PROMPT)
        receipt = {'schema': 'ogm.asset-provenance/1', 'output': {'sha256': sha(root / 'out' / 'hero.png')}}
        write(root / '.gm-mock' / 'done' / 'hero.json',
              {'ok': True, 'file': 'hero.png', 'model': 'codex:test-model/max', 'receipts': {'hero.png': receipt}})
        run = subprocess.run([sys.executable, '-I', str(HERE.parents[1] / 'skills/gm-image-mock/scripts/request-mock.py'),
                              '--name', 'hero', '--out', 'out', '--prompt-file', 'prompt.md', '--wait', '10'],
                             cwd=root, text=True, capture_output=True, timeout=30)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertEqual(json.loads((root / 'out' / 'hero.receipt.json').read_text()), receipt)
        self.assertNotIn(PROMPT, (root / 'out' / 'hero.receipt.json').read_text())


if __name__ == '__main__':
    unittest.main()
