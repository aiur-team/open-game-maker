"""Tests the mock broker's rights refusals (core #1599): pack refs need style-reference rights, a pack with no recorded
rights is refused, and an image mock needs 2+ pack/set refs or the game logo. These rules keep paid packs whose licences
ban AI reference use (Leartes/Cosmos, Fab NoAI, Hivemind) out of image generation."""

import contextlib
import hashlib
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(tempfile.mkdtemp(prefix='mock-broker-test-'))
LIB = ROOT / 'assets-local'
WS = ROOT / 'w' / 'owner' / 'repo' / '7'
os.environ.update(
    MOCK_LIBRARY=str(LIB),
    MOCK_WORKSPACES=str(ROOT / 'w' / '*' / '*' / '*'),
    MOCK_EXTRA_WORKSPACES='',
    MOCK_STATE_DIR=str(ROOT / 'state'),
)
sys.path.insert(0, str(Path(__file__).resolve().parent))
import mock_broker as mb  # noqa: E402

PNG = b'\x89PNG\r\n\x1a\n'


def write(p: Path, data) -> Path:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(data) if isinstance(data, bytes) else p.write_text(data if isinstance(data, str) else json.dumps(data))
    return p


def pack(slug, card_uses=None, pack_json=None):
    d = LIB / 'packs' / slug
    write(d / 'tiles' / 'a.png', PNG)
    write(d / 'tiles' / 'b.png', PNG)
    if card_uses is not None:
        write(d / 'collection.card.json', {'rights': {'uses': card_uses}})
    if pack_json is not None:
        write(d / 'pack.json', pack_json)


def setUpModule():
    (ROOT / 'state').mkdir(parents=True, exist_ok=True)
    # The broker reads the image model from a host file; CI has none.
    write(ROOT / 'image-model.json', {'model': 'test-model', 'effort': 'max', 'api_usd_per_mtok': {}})
    mb.IMAGE_MODEL = str(ROOT / 'image-model.json')
    (WS / '.gm-mock' / 'requests').mkdir(parents=True, exist_ok=True)
    (WS / '.gm-mock' / 'done').mkdir(parents=True, exist_ok=True)
    LIB.mkdir(parents=True, exist_ok=True)
    os.symlink(LIB, WS / 'assets-local')  # worker workspaces link the shared library
    pack('ok-card', card_uses=['prototype', 'style-reference'])
    pack('noai-card', card_uses=['prototype', 'ship'])
    # The card wins over pack.json: Kevin's intake decisions live on the card.
    pack('card-overrides', card_uses=['prototype'], pack_json={'usage_rights': {'uses': ['style-reference']}})
    pack('ok-pack-json', pack_json={'current': 'v2', 'versions': {'v2': {'usage_rights': {'uses': ['style-reference']}}}})
    pack('no-rights')
    write(LIB / 'sets' / 'forest' / 'showcase.png', PNG)
    write(LIB / 'review' / 'blobs' / 'blobs-logo.png', PNG)
    write(LIB / 'inspiration' / 'map.png', PNG)
    write(WS / 'notes.txt', 'x')
    # Asset scope (core #2382): one game takes in only the kenney artist's packs.
    pack('kenney-dungeon', card_uses=['style-reference'])
    pack('kenney-town', card_uses=['style-reference'])
    write(LIB / 'catalog.json', {'packs': [
        {'id': 'kenney-dungeon', 'artist': 'kenney', 'styles': ['kenney-lowpoly-3d'], 'subpacks': []},
        {'id': 'kenney-town', 'artist': 'kenney', 'styles': ['kenney-lowpoly-3d'], 'subpacks': []},
        {'id': 'ok-card', 'artist': 'someone', 'styles': [], 'subpacks': []},
        {'id': 'ok-pack-json', 'artist': 'someone', 'styles': [], 'subpacks': []}]})
    write(WS / 'docs' / 'cellar' / 'assets.scope.json', {'version': 1,
          'include': {'artists': ['kenney'], 'styles': [], 'packs': [], 'subpacks': []},
          'exclude': {'artists': [], 'styles': [], 'packs': [], 'subpacks': []}})
    write(WS / 'docs' / 'nomatch' / 'assets.scope.json', {'version': 1,
          'include': {'artists': ['nobody'], 'styles': [], 'packs': [], 'subpacks': []},
          'exclude': {'artists': [], 'styles': [], 'packs': [], 'subpacks': []}})


def tearDownModule():
    shutil.rmtree(ROOT, ignore_errors=True)


def ref(slug, f='a.png'):
    return 'assets-local/packs/%s/tiles/%s' % (slug, f)


class RefRights(unittest.TestCase):
    def test_pack_with_style_reference_on_its_card_is_allowed(self):
        p, err = mb.ref_ok(str(WS), ref('ok-card'))
        self.assertIsNone(err)
        self.assertEqual(p, os.path.realpath(LIB / 'packs/ok-card/tiles/a.png'))

    def test_pack_without_style_reference_is_refused_by_name(self):
        p, err = mb.ref_ok(str(WS), ref('noai-card'))
        self.assertIsNone(p)
        self.assertIn('pack noai-card does not allow AI reference use', err)

    def test_card_rights_override_pack_json(self):
        _, err = mb.ref_ok(str(WS), ref('card-overrides'))
        self.assertIn('pack card-overrides does not allow AI reference use', err)

    def test_pack_json_current_version_rights_apply_without_a_card(self):
        _, err = mb.ref_ok(str(WS), ref('ok-pack-json'))
        self.assertIsNone(err)

    def test_pack_with_no_recorded_rights_is_refused(self):
        p, err = mb.ref_ok(str(WS), ref('no-rights'))
        self.assertIsNone(p)
        self.assertIn('pack no-rights does not allow AI reference use', err)

    def test_private_library_outside_packs_sets_review_is_refused(self):
        _, err = mb.ref_ok(str(WS), 'assets-local/inspiration/map.png')
        self.assertIn('private library', err)

    def test_reference_outside_the_workspace_is_refused(self):
        _, err = mb.ref_ok(str(WS), '../../../../assets-local/packs/ok-card/tiles/a.png/../../../../../../etc/passwd')
        self.assertIsNotNone(err)

    def test_non_image_reference_is_refused(self):
        _, err = mb.ref_ok(str(WS), 'notes.txt')
        self.assertIn('not an image', err)


class KitRule(unittest.TestCase):
    def real(self, *rels):
        return [mb.ref_ok(str(WS), r)[0] for r in rels]

    def test_one_pack_ref_is_refused(self):
        self.assertIn('found 1', mb.kit_refs_missing(self.real(ref('ok-card'))))

    def test_two_pack_or_set_refs_pass(self):
        self.assertIsNone(mb.kit_refs_missing(self.real(ref('ok-card'), 'assets-local/sets/forest/showcase.png')))

    def test_game_logo_alone_passes(self):
        self.assertIsNone(mb.kit_refs_missing(self.real('assets-local/review/blobs/blobs-logo.png')))


class HandleRequest(unittest.TestCase):
    """The full request path: a refused request writes ok:false and never reaches the generator."""

    def setUp(self):
        self.calls = []
        self.orig = mb.generate, mb.bakeoff
        mb.generate = lambda req, refs: (self.calls.append(refs) or (PNG, 0.0, 'test-model', ''))
        mb.bakeoff = lambda *a: None

    def tearDown(self):
        mb.generate, mb.bakeoff = self.orig

    def run_request(self, rid, refs, **extra):
        f = write(WS / '.gm-mock' / 'requests' / (rid + '.json'),
                  {'id': rid, 'prompt': 'a screen', 'out': 'out', 'refs': refs, 'aspect': '9:16', **extra})
        os.rename(f, str(f) + '.taken')
        mb.handle(os.path.realpath(WS), str(f))
        return json.loads((WS / '.gm-mock' / 'done' / (rid + '.json')).read_text())

    def test_refused_pack_never_reaches_generation(self):
        done = self.run_request('noai', [ref('ok-card'), ref('noai-card')])
        self.assertFalse(done['ok'])
        self.assertIn('noai-card', done['error'])
        self.assertEqual(self.calls, [])

    def test_too_few_kit_refs_never_reach_generation(self):
        done = self.run_request('one', [ref('ok-card')])
        self.assertFalse(done['ok'])
        self.assertIn('attach the real pack assets', done['error'])
        self.assertEqual(self.calls, [])

    def test_allowed_request_generates_and_writes_the_image(self):
        done = self.run_request('good', [ref('ok-card'), ref('ok-pack-json', 'b.png')])
        self.assertTrue(done['ok'], done)
        self.assertEqual(len(self.calls), 1)
        self.assertEqual((WS / 'out' / 'good.png').read_bytes(), PNG)


class AssetScope(unittest.TestCase):
    """A game's asset scope is enforced, not a verbal directive (Kevin 2026-12-10, core #2382): a mock for a game
    may only attach packs its docs/<slug>/assets.scope.json takes in, so mocks match what the game can be built from."""

    setUp, tearDown, run_request = HandleRequest.setUp, HandleRequest.tearDown, HandleRequest.run_request

    def test_pack_outside_the_game_scope_never_reaches_generation(self):
        done = self.run_request('out-of-scope', [ref('kenney-dungeon'), ref('ok-card')], game='cellar')
        self.assertFalse(done['ok'])
        self.assertIn('pack ok-card is outside cellar', done['error'])
        self.assertEqual(self.calls, [])

    def test_packs_inside_the_game_scope_generate(self):
        done = self.run_request('in-scope', [ref('kenney-dungeon'), ref('kenney-town')], game='cellar')
        self.assertTrue(done['ok'], done)

    def test_sets_and_review_files_are_not_scoped(self):
        done = self.run_request('set-ref', [ref('kenney-dungeon'), 'assets-local/sets/forest/showcase.png'], game='cellar')
        self.assertTrue(done['ok'], done)

    def test_any_scope_with_a_reason_leaves_the_scope(self):
        done = self.run_request('leave', [ref('kenney-dungeon'), ref('ok-card')], game='cellar', any_scope='palette study')
        self.assertTrue(done['ok'], done)

    def test_no_game_or_no_scope_file_keeps_the_old_rules(self):
        self.assertTrue(self.run_request('no-game', [ref('ok-card'), ref('ok-pack-json')])['ok'])
        self.assertTrue(self.run_request('no-file', [ref('ok-card'), ref('ok-pack-json')], game='blobs')['ok'])

    def test_a_scope_that_takes_in_nothing_does_not_block_every_mock(self):
        # An untagged catalog empties every scope (2026-12-11); the audit alerts, mocks keep working.
        self.assertTrue(self.run_request('empty', [ref('ok-card'), ref('ok-pack-json')], game='nomatch')['ok'])


class RequeueOrphans(unittest.TestCase):
    """A deploy restart stops the broker mid-request: recent unanswered requests go back in the queue."""

    def test_only_recent_unanswered_requests_are_requeued(self):
        req = WS / '.gm-mock' / 'requests'
        orphan = write(req / 'orphan.json.taken', '{}')
        answered = write(req / 'answered.json.taken', '{}')
        write(WS / '.gm-mock' / 'done' / 'answered.json', '{}')
        stale = write(req / 'stale.json.taken', '{}')
        old = time.time() - 7200
        os.utime(stale, (old, old))
        mb.requeue_orphans()
        self.assertTrue((req / 'orphan.json').exists())
        self.assertFalse(orphan.exists())
        self.assertTrue(answered.exists())
        self.assertTrue(stale.exists())


class ExecutorScopeCutover(unittest.TestCase):
    """The Executor process retains its configuration but takes the core scope path."""

    def setUp(self):
        self.scratch = Path(tempfile.mkdtemp(prefix='scope-cutover-', dir=ROOT))
        self.addCleanup(shutil.rmtree, self.scratch, ignore_errors=True)
        self.repo = Path(__file__).resolve().parents[2]
        self.stager = self.repo / 'ops/patches/stage-mock-broker-scope.py'
        self.probe = self.repo / 'ops/patches/probe-mock-broker-scope.py'
        self.original = self.scratch / 'mock-broker.py'
        shutil.copy(self.repo / 'services/mock-broker/fixtures/executor_broker.py', self.original)
        self.staged = self.scratch / 'staged.py'
        self.marker = self.scratch / 'generator-called'
        fake_codex = write(self.scratch / 'fake-codex', '#!/bin/sh\nprintf called > "$TEST_GENERATOR_MARKER"\nexit 1\n')
        fake_codex.chmod(0o755)
        self.env = dict(os.environ, MOCK_LIBRARY=str(LIB), MOCK_WORKSPACES=str(self.scratch / 'no-matches' / '*'),
                        MOCK_EXTRA_WORKSPACES=str(WS), MOCK_STATE_DIR=str(self.scratch / 'state'),
                        MOCK_LOG=str(self.scratch / 'state' / 'original.log'), MOCK_CODEX_BIN=str(fake_codex),
                        MOCK_BAKEOFF='0', TEST_GENERATOR_MARKER=str(self.marker))

    def stage(self, source=None, output=None, core=None):
        return subprocess.run([sys.executable, '-I', str(self.stager), '--broker', str(source or self.original),
                               '--core', str(core or self.repo), '--output', str(output or self.staged)],
                              text=True, capture_output=True, timeout=10)

    def run_broker(self, path):
        return subprocess.run([sys.executable, '-I', str(path), '--once'], env=self.env, text=True,
                              capture_output=True, timeout=10)

    def submit(self, broker, rid, **extra):
        request = {'id': rid, 'prompt': 'test', 'out': 'out', 'refs': [ref('kenney-dungeon'), ref('ok-card')],
                   'game': 'cellar', **extra}
        write(WS / '.gm-mock/requests' / (rid + '.json'), request)
        process = self.run_broker(broker)
        self.assertEqual(process.returncode, 0, process.stderr)
        return json.loads((WS / '.gm-mock/done' / (rid + '.json')).read_text())

    def test_staged_executor_enforces_scope_and_preserves_existing_queue_and_log(self):
        before = self.original.read_bytes()
        result = self.stage()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.original.read_bytes(), before)
        done = self.submit(self.staged, 'cutover-refusal')
        self.assertFalse(done['ok'])
        self.assertIn('pack ok-card is outside cellar', done['error'])
        self.assertFalse(self.marker.exists())
        self.assertIn('cutover-refusal', Path(self.env['MOCK_LOG']).read_text())

    def test_intentional_scope_override_keeps_original_generation_path(self):
        result = self.stage()
        self.assertEqual(result.returncode, 0, result.stderr)
        done = self.submit(self.staged, 'cutover-override', any_scope='palette study')
        self.assertFalse(done['ok'])  # The fake CLI, not a paid provider, returns an error.
        self.assertIn('codex image failed', done['error'])
        self.assertTrue(self.marker.exists())
        self.assertIn('scope-skip', Path(self.env['MOCK_LOG']).read_text())

    def test_unknown_broker_and_existing_output_are_never_overwritten(self):
        original = self.original.read_text()
        self.original.write_text(self.original.read_text().replace('err = kit_refs_missing(refs)', 'err = None'))
        result = self.stage()
        self.assertEqual(result.returncode, 1)
        self.assertIn('expected exactly one reference/kit/generation sequence', result.stderr)
        self.assertFalse(self.staged.exists())
        self.original.write_text(original)
        self.staged.write_text('keep')
        result = self.stage(output=self.staged)
        self.assertEqual(result.returncode, 1)
        self.assertIn('output already exists', result.stderr)
        self.assertEqual(self.staged.read_text(), 'keep')

    def test_stager_rejects_a_broker_that_discards_the_refusal(self):
        source = self.original.read_text()
        gate = 'err = kit_refs_missing(refs)\n        if err: raise RuntimeError(err)'
        self.assertEqual(source.count(gate), 1)
        self.original.write_text(source.replace(gate, 'err = kit_refs_missing(refs)\n        err = None\n'
                                                       '        if err: raise RuntimeError(err)'))
        result = self.stage()
        self.assertEqual(result.returncode, 1)
        self.assertIn('expected exactly one reference/kit/generation sequence', result.stderr)
        self.assertFalse(self.staged.exists())

    def test_failed_stage_write_removes_incomplete_output(self):
        spec = importlib.util.spec_from_file_location('stage_scope_test', self.stager)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        arguments = [str(self.stager), '--broker', str(self.original), '--core', str(self.repo),
                     '--output', str(self.staged)]
        with mock.patch.object(sys, 'argv', arguments), mock.patch.object(module.os, 'chmod', side_effect=OSError('disk failure')):
            with contextlib.redirect_stderr(io.StringIO()) as stderr, self.assertRaises(SystemExit) as result:
                module.main()
        self.assertEqual(result.exception.code, 1)
        self.assertIn('disk failure', stderr.getvalue())
        self.assertFalse(self.staged.exists())

    def test_relative_references_are_checked_against_the_scope(self):
        source = self.original.read_text()
        before, handle = source.split('def handle(ws, f):', 1)
        self.assertEqual(handle.count('refs.append(p)'), 1)
        self.original.write_text(before + 'def handle(ws, f):' + handle.replace('refs.append(p)', 'refs.append(rel)'))
        result = self.stage()
        self.assertEqual(result.returncode, 0, result.stderr)
        done = self.submit(self.staged, 'cutover-relative')
        self.assertIn('pack ok-card is outside cellar', done['error'])
        self.assertFalse(self.marker.exists())

    def copy_core(self):
        core = self.scratch / 'core'
        for path in ('services/mock-broker/mock_broker.py', 'scripts/assets/audit.py'):
            destination = core / path
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(self.repo / path, destination)
        return core

    def test_missing_scope_audit_prevents_broker_startup(self):
        core = self.copy_core()
        result = self.stage(core=core)
        self.assertEqual(result.returncode, 0, result.stderr)
        (core / 'scripts/assets/audit.py').unlink()
        process = self.run_broker(self.staged)
        self.assertNotEqual(process.returncode, 0)
        self.assertIn('audit.py', process.stderr)
        self.assertFalse(self.marker.exists())

    def test_broker_startup_does_not_write_bytecode_to_the_core_checkout(self):
        core = self.copy_core()
        result = self.stage(core=core)
        self.assertEqual(result.returncode, 0, result.stderr)
        process = self.run_broker(self.staged)
        self.assertEqual(process.returncode, 0, process.stderr)
        self.assertEqual(list(core.rglob('__pycache__')), [])

    def test_probe_does_not_write_bytecode_to_the_core_checkout(self):
        core = self.copy_core()
        probe = core / 'ops/patches/probe-mock-broker-scope.py'
        probe.parent.mkdir(parents=True)
        shutil.copy(self.probe, probe)
        process = subprocess.run([sys.executable, '-I', str(probe), '--workspace', str(WS), '--library', str(LIB),
                                  '--game', 'cellar', '--ref', str(LIB / 'packs/kenney-dungeon/tiles/a.png'),
                                  '--ref', str(LIB / 'packs/ok-card/tiles/a.png'), '--timeout', '0.2'],
                                 env=self.env, text=True, capture_output=True, timeout=10)
        self.assertEqual(process.returncode, 1)
        self.assertIn('Timed out waiting', process.stderr)
        self.assertEqual(list(core.rglob('__pycache__')), [])

    def test_scope_resolver_survives_an_audit_file_disappearing_after_startup(self):
        core = self.copy_core()
        result = self.stage(core=core)
        self.assertEqual(result.returncode, 0, result.stderr)
        code = '''import os, runpy, sys
broker = runpy.run_path(sys.argv[1])
os.unlink(sys.argv[2])
refs = [os.path.realpath(os.path.join(sys.argv[3], rel)) for rel in sys.argv[4:]]
error = broker['_scope_core_2475'].scope_refused(sys.argv[3], {'id': 'test', 'game': 'cellar'}, refs)
assert error and 'pack ok-card is outside cellar' in error, error
'''
        process = subprocess.run([sys.executable, '-I', '-c', code, str(self.staged),
                                  str(core / 'scripts/assets/audit.py'), str(WS),
                                  ref('kenney-dungeon'), ref('ok-card')],
                                 env=self.env, text=True, capture_output=True, timeout=10)
        self.assertEqual(process.returncode, 0, process.stderr)

    def run_probe(self, broker):
        command = [sys.executable, '-I', str(self.probe), '--workspace', str(WS), '--library', str(LIB),
                   '--game', 'cellar', '--ref', str(LIB / 'packs/kenney-dungeon/tiles/a.png'),
                   '--ref', str(LIB / 'packs/ok-card/tiles/a.png'), '--timeout', '5']
        probe = subprocess.Popen(command, env=self.env, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            deadline = time.monotonic() + 4
            while time.monotonic() < deadline and not list((WS / '.gm-mock/requests').glob('scope-probe-*.json')):
                if probe.poll() is not None:
                    break
                time.sleep(0.05)
            queued = list((WS / '.gm-mock/requests').glob('scope-probe-*.json'))
            self.assertEqual(len(queued), 1)
            self.assertTrue(all(not os.path.isabs(ref) for ref in json.loads(queued[0].read_text())['refs']))
            process = self.run_broker(broker)
            self.assertEqual(process.returncode, 0, process.stderr)
            stdout, stderr = probe.communicate(timeout=7)
            return probe.returncode, stdout, stderr
        finally:
            if probe.poll() is None:
                probe.kill()
                probe.wait()

    def test_probe_distinguishes_live_scoped_and_old_brokers_without_generation(self):
        result = self.stage()
        self.assertEqual(result.returncode, 0, result.stderr)
        status, stdout, stderr = self.run_probe(self.staged)
        self.assertEqual(status, 0, stderr)
        self.assertIn('live broker refused', stdout)
        status, _stdout, stderr = self.run_probe(self.original)
        self.assertNotEqual(status, 0)
        self.assertIn('output outside the workspace', stderr)
        self.assertFalse(self.marker.exists())

    def test_probe_never_generates_when_scope_cannot_be_read(self):
        result = self.stage()
        self.assertEqual(result.returncode, 0, result.stderr)
        # The scope was valid during preflight but can change before the broker reads it.
        # The dedicated probe guard still refuses before generate().
        request = {'id': 'cutover-probe-guard', 'prompt': 'test', 'out': 'out',
                   'refs': [ref('kenney-dungeon'), ref('ok-card')], 'game': 'missing', '_scope_probe_2475': True}
        write(WS / '.gm-mock/requests/cutover-probe-guard.json', request)
        process = self.run_broker(self.staged)
        self.assertEqual(process.returncode, 0, process.stderr)
        done = json.loads((WS / '.gm-mock/done/cutover-probe-guard.json').read_text())
        self.assertEqual(done['error'], 'scope probe was not refused')
        self.assertFalse(self.marker.exists())


class NewGameLogo(unittest.TestCase):
    def snapshot(self, *files):
        return [{'path': str(file.relative_to(LIB)), 'sha256': hashlib.sha256(file.read_bytes()).hexdigest()}
                for file in files]

    def test_preserves_title_joiners_and_passes_only_visual_chat_direction_to_image_generation(self):
        title = 'نیم\u200cفاصله 👩\u200d🚀'
        thread_id = '4477c442-767c-4506-846b-c6692b7cb11d'
        direction = {'look': 'Pixel art', 'messages': ['Warm colors', 'Use gold instead'],
                     'fonts': {'like': {'family': 'Rounded'}, 'dislike': {'family': 'Thin'}}}

        def render(command, *, input, cwd, **kwargs):
            self.assertEqual(command[command.index('--enable') + 1], 'image_generation')
            disabled = {command[i + 1] for i, argument in enumerate(command) if argument == '--disable'}
            self.assertTrue({'apps', 'plugins', 'hooks', 'computer_use', 'browser_use', 'browser_use_external',
                             'in_app_browser', 'multi_agent', 'multi_agent_v2', 'shell_tool', 'unified_exec',
                             'view_image'} <= disabled)
            self.assertIn('transparent_background=true', input)
            self.assertIn('exactly two distinct', input)
            self.assertIn(json.dumps(direction, ensure_ascii=False), input)
            self.assertTrue(input.endswith(json.dumps(title, ensure_ascii=False)))
            write(Path(cwd) / 'generated_images' / thread_id / 'logo.png', PNG)
            return subprocess.CompletedProcess(command, 0, stdout=json.dumps({'thread_id': thread_id}, separators=(',', ':')))

        with tempfile.TemporaryDirectory(dir=ROOT) as codex_home:
            write(Path(codex_home) / 'auth.json', {'tokens': {'example': 'test'}})
            with (mock.patch.object(mb, 'CODEX_HOME', codex_home),
                  mock.patch.object(mb.os.path, 'expanduser', return_value=str(ROOT)),
                  mock.patch.object(mb.subprocess, 'run', side_effect=render)):
                self.assertEqual(mb.generate_logo_sheet({'title': title, 'direction': direction}, [], 30)[0], PNG)
                with self.assertRaisesRegex(RuntimeError, 'invalid logo title'):
                    mb.generate_logo_sheet({'title': '\u200c \u200d'}, [], 30)

    def test_refuses_logo_when_a_queued_card_has_since_changed(self):
        request_id = 'c1019cc5-db21-4491-84c1-7e8fa7e867de'
        pack('logo-card', card_uses=['style-reference'])
        directory = LIB / 'packs' / 'logo-card'
        card = write(directory / 'cards' / 'tile.card.json', {'rights': {'processing': 'any'}})
        collection = directory / 'collection.card.json'
        cards = self.snapshot(card, collection)
        base = WS / '.gm-mock'
        path = base / 'requests' / (request_id + '.json')
        write(Path(str(path) + '.taken'), {
            'id': request_id, 'kind': 'new-game-logo', 'title': 'Lantern Bay', 'out': 'previews',
            'refs': [str(directory / 'tiles' / name) for name in ('a.png', 'b.png')], 'referenceCards': cards,
        })
        write(card, {'rights': {'processing': 'local-only'}})
        with (mock.patch.object(mb, 'LOGO_WORKSPACE', str(WS)),
              mock.patch.object(mb, 'generate_logo_sheet', return_value=(PNG, 0, 'codex-cli', '')) as logo):
            mb.handle(str(WS), str(path))
            logo.assert_not_called()
        receipt = json.loads((base / 'done' / (request_id + '.json')).read_text())
        self.assertFalse(receipt['ok'])

    def test_private_logo_queue_uses_only_the_free_renderer_for_rights_checked_pack_refs(self):
        request_id = '4cc67cc1-4a49-4fbc-af20-82755a408c69'
        base = WS / '.gm-mock'
        path = base / 'requests' / (request_id + '.json')
        receipt = base / 'done' / (request_id + '.json')
        req = {'id': request_id, 'kind': 'new-game-logo', 'title': 'Lantern Bay', 'aspect': '1:1',
               'refs': [os.path.realpath(WS / ref('ok-card', name)) for name in ('a.png', 'b.png')], 'out': 'previews',
               'referenceCards': self.snapshot(LIB / 'packs' / 'ok-card' / 'collection.card.json')}
        write(Path(str(path) + '.taken'), req)
        with (mock.patch.object(mb, 'LOGO_WORKSPACE', str(WS)),
              mock.patch.object(mb, 'generate_logo_sheet', return_value=(PNG, 0, 'codex-cli', '')) as logo,
              mock.patch.object(mb, 'bakeoff') as paid):
            mb.handle(str(WS), str(path))
            self.assertEqual(json.loads(receipt.read_text())['model'], 'codex-cli')
            logo.assert_called_once()
            paid.assert_not_called()
            req['expiresAt'] = int((time.time() - 1) * 1000)
            write(Path(str(path) + '.taken'), req)
            mb.handle(str(WS), str(path))
            self.assertEqual(json.loads(receipt.read_text())['error'], 'queued logo request expired')
            logo.assert_called_once()
            req.pop('expiresAt')
            req.pop('referenceCards')
            write(Path(str(path) + '.taken'), req)
            mb.handle(str(WS), str(path))
            self.assertEqual(json.loads(receipt.read_text())['error'], 'missing logo reference cards')
            logo.assert_called_once()
            req['refs'][0] = ref('noai-card')
            write(Path(str(path) + '.taken'), req)
            mb.handle(str(WS), str(path))
            self.assertIn('does not allow AI reference use', json.loads(receipt.read_text())['error'])
            logo.assert_called_once()
            expired = time.time() - mb.LOGO_MAX_AGE_SECONDS - 1
            write(Path(str(path) + '.taken'), req)
            os.utime(str(path) + '.taken', (expired, expired))
            mb.handle(str(WS), str(path))
            self.assertEqual(json.loads(receipt.read_text())['error'], 'queued logo request expired')
            logo.assert_called_once()

    def test_logo_queue_generates_from_text_when_no_pack_reference_is_available(self):
        request_id = '916227df-54a9-4524-8961-4c5eb5062342'
        base = WS / '.gm-mock'
        path = base / 'requests' / (request_id + '.json')
        req = {'id': request_id, 'kind': 'new-game-logo', 'title': 'Lantern Bay', 'out': 'previews',
               'direction': {'messages': ['Make it look like warm copper']}, 'refs': [], 'referenceCards': []}
        claim = write(Path(str(path) + '.taken'), req)
        with (mock.patch.object(mb, 'LOGO_WORKSPACE', str(WS)),
              mock.patch.object(mb, 'generate_logo_sheet', return_value=(PNG, 0, 'codex-cli', '')) as logo,
              mock.patch.object(mb, 'bakeoff') as paid):
            mb.handle(str(WS), str(path))
            self.assertTrue(json.loads((base / 'done' / (request_id + '.json')).read_text())['ok'])
            self.assertEqual(logo.call_args.args[:2], (req, []))
            paid.assert_not_called()
            self.assertFalse(claim.exists())
            write(claim, req)
            logo.side_effect = RuntimeError('render failed')
            mb.handle(str(WS), str(path))
            self.assertFalse(json.loads((base / 'done' / (request_id + '.json')).read_text())['ok'])
            self.assertFalse(claim.exists())

    def test_logo_queue_recovery_removes_terminal_and_expired_claims(self):
        base = WS / '.gm-mock'
        terminal = write(base / 'requests' / 'logo-terminal.json.taken', {'direction': {'messages': ['private']}})
        abandoned = write(base / 'requests' / 'logo-abandoned.json.taken', {'direction': {'messages': ['private']}})
        pending = write(base / 'requests' / 'logo-pending.json.taken', {'direction': {'messages': ['private']}})
        write(base / 'done' / 'logo-terminal.json', {'ok': True})
        expired = time.time() - 3601
        os.utime(abandoned, (expired, expired))
        with mock.patch.object(mb, 'LOGO_WORKSPACE', str(WS)):
            mb.requeue_orphans()
        self.assertFalse(terminal.exists())
        self.assertFalse(abandoned.exists())
        self.assertFalse(pending.exists())
        self.assertTrue((base / 'requests' / 'logo-pending.json').exists())


class ImageCost(unittest.TestCase):
    """Kevin 2026-12-14: every bake-off arm shows a US dollar cost, and Codex arms also the weekly window used.
    The broker reads both from the Codex rollout, priced at the pinned model's public API rates."""

    def test_codex_arm_gets_api_equivalent_dollars_and_weekly_window(self):
        with tempfile.TemporaryDirectory() as home:
            day = Path(home, 'sessions', '2026', '12', '14'); day.mkdir(parents=True)
            usage = {'input_tokens': 1_000_000, 'cached_input_tokens': 500_000, 'output_tokens': 10_000}
            lines = [{'payload': {'type': 'token_count', 'info': {'total_token_usage': usage},
                                  'rate_limits': {'primary': {'used_percent': pct}}}} for pct in (90.0, 91.0)]
            (day / 'rollout-x-thread1.jsonl').write_text(''.join('{"type":"token_count",' + json.dumps(l)[1:] + '\n' for l in lines))
            im = {'model': 'm', 'effort': 'max', 'api_usd_per_mtok': {'m': [8.0, 0.4, 40.0]}}
            with mock.patch.object(mb, 'CODEX_HOME', home):
                use = mb.codex_usage('thread1', im)
        self.assertEqual(use['cost_usd_est'], 4.6)  # 0.5M fresh x 8 + 0.5M cached x 0.4 + 10k out x 40
        self.assertEqual(use['codex_week_pct'], [90.0, 91.0])


if __name__ == '__main__':
    unittest.main()
