"""The fal ledger is the only thing between a bake-off loop and the creator's money: these tests pin the cap."""
import importlib.util
import json
import os
import unittest
from pathlib import Path
from subprocess import CompletedProcess
from tempfile import TemporaryDirectory
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'fal3d.py'


def load():
    spec = importlib.util.spec_from_file_location('fal3d', SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class Fal3dLedgerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.ledger = os.path.join(self.tmp.name, 'ledger.json')
        os.environ['OGM_FAL_LEDGER'] = self.ledger
        self.fal = load()
        self.sent = []
        self.fal.call = lambda url, data=None: self.sent.append(url) or self.fail('network reached')

    def tearDown(self):
        os.environ.pop('OGM_FAL_LEDGER', None)
        self.tmp.cleanup()

    def test_refuses_a_call_that_would_pass_the_cap_before_sending_anything(self):
        json.dump({'calls': [{'endpoint': 'x', 'usd': 8.7}]}, open(self.ledger, 'w'))
        with self.assertRaises(SystemExit) as stop:
            self.fal.run('fal-ai/trellis-2', os.path.join(self.tmp.name, 'out'), ['image_url=@missing.png'], 0.35)
        self.assertIn('would pass 9.0', str(stop.exception))
        self.assertEqual(self.sent, [])

    def test_records_the_enforced_cap_so_the_energy_menu_shows_the_same_one(self):
        json.dump({'stop_usd': 20.0, 'calls': []}, open(self.ledger, 'w'))
        replies = iter([{'request_id': 'r', 'status_url': 's', 'response_url': 'u'}, {'status': 'COMPLETED'}, {}])
        self.fal.call = lambda url, data=None: next(replies)
        self.fal.save = lambda res, out: []
        self.fal.run('fal-ai/trellis-2', os.path.join(self.tmp.name, 'out'), [], 0.25)
        self.assertEqual(json.load(open(self.ledger))['stop_usd'], 9.0)

    def test_counts_spend_already_booked_by_other_arms(self):
        json.dump({'calls': [{'usd': 3.04}, {'usd': 0.5}]}, open(self.ledger, 'w'))
        self.assertEqual(self.fal.total(self.fal.ledger()), 3.54)

    def test_books_the_build_job_from_the_real_run_command(self):
        job_id = 'j_18000000-0000-4000-8000-000000000002'
        replies = iter([{'request_id': 'r', 'status_url': 's', 'response_url': 'u'}, {'status': 'COMPLETED'}, {}])
        self.fal.call = lambda url, data=None: next(replies)
        self.fal.save = lambda res, out: []
        with patch.dict(os.environ, {'GM_JOB': job_id}):
            self.fal.run_command(['fal-ai/trellis-2', os.path.join(self.tmp.name, 'out'), '0.25'])
        self.assertEqual(self.fal.ledger()['calls'][0]['job_id'], job_id)

    def test_refuses_an_invalid_explicit_build_job_before_sending_anything(self):
        with self.assertRaises(SystemExit):
            self.fal.run_command(['--job-id', 'ticket-4', 'fal-ai/trellis-2', 'out', '0.25'])
        self.assertEqual(self.sent, [])

    def test_refuses_an_empty_explicit_build_job_without_falling_back(self):
        job_id = 'j_18000000-0000-4000-8000-000000000002'
        with patch.dict(os.environ, {'GM_JOB': job_id}), self.assertRaises(SystemExit):
            self.fal.run_command(['--job-id', '', 'fal-ai/trellis-2', 'out', '0.25'])
        self.assertEqual(self.sent, [])

    def test_reads_the_workspace_context_when_the_job_environment_is_absent(self):
        job_id = 'j_18000000-0000-4000-8000-000000000002'
        root = Path(self.tmp.name)
        context = root / '.gm' / 'context' / 'job.json'
        context.parent.mkdir(parents=True)
        context.write_text(json.dumps({'job_id': job_id}), encoding='utf-8')
        result = CompletedProcess(['git', 'rev-parse', '--show-toplevel'], 0, stdout=f'{root}\n')
        with patch.dict(os.environ, {'GM_JOB': ''}), patch.object(self.fal.subprocess, 'run', return_value=result), \
             patch.object(self.fal, 'run') as run:
            self.fal.run_command(['fal-ai/trellis-2', 'out', '0.25'])
        run.assert_called_once_with('fal-ai/trellis-2', 'out', [], 0.25, job_id)

    def test_completing_one_request_preserves_bookings_made_while_it_polled(self):
        job_id = 'j_18000000-0000-4000-8000-000000000002'
        self.fal.save = lambda res, out: []

        def call(url, data=None):
            if url.startswith('https://queue.fal.run/'):
                endpoint = url.rsplit('/', 1)[-1]
                return {'request_id': endpoint, 'status_url': f'status/{endpoint}', 'response_url': f'result/{endpoint}'}
            if url == 'status/first':
                self.fal.run('fal-ai/second', 'out', [], 0.25, job_id)
            return {'status': 'COMPLETED'}

        self.fal.call = call
        self.fal.run('fal-ai/first', 'out', [], 0.25)
        calls = self.fal.ledger()['calls']
        self.assertEqual([call['request_id'] for call in calls], ['first', 'second'])
        self.assertEqual(calls[1]['job_id'], job_id)

    def test_bookings_through_a_symlink_share_the_target_and_lock(self):
        ledger = Path(self.ledger)
        ledger.write_text(json.dumps({'calls': []}), encoding='utf-8')
        alias = ledger.with_name('alias.json')
        alias.symlink_to(ledger.name)
        replies = iter([{'request_id': 'r', 'status_url': 's', 'response_url': 'u'}, {'status': 'COMPLETED'}, {}])
        self.fal.call = lambda url, data=None: next(replies)
        self.fal.save = lambda res, out: []

        with patch.dict(os.environ, {'OGM_FAL_LEDGER': str(alias)}):
            self.fal.run('fal-ai/trellis-2', 'out', [], 0.25)

        self.assertTrue(alias.is_symlink())
        self.assertEqual(self.fal.ledger()['calls'][0]['request_id'], 'r')
        self.assertTrue(ledger.with_suffix('.json.lock').exists())
        self.assertFalse(alias.with_suffix('.json.lock').exists())

    def test_defaults_to_the_one_ledger_the_api_reads_so_spend_never_splits_across_files(self):
        os.environ.pop('OGM_FAL_LEDGER')
        self.assertEqual(self.fal.ledger_path(), os.path.expanduser('~/.local/share/ogm/fal-ledger.json'))


class Fal3dUploadTests(unittest.TestCase):
    """A rigging call uploads our own mesh: sent as an image, fal's rigger cannot read it (the Meshy and Hyper3D arms
    of #1282 upload .glb, and .fbx clips), while reference images must still go up as PNG."""

    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.fal = load()
        self.init, self.put = [], []
        self.fal.call = lambda url, data=None: self.init.append(data) or {'upload_url': 'https://upload.invalid/x', 'file_url': 'f'}

        class Resp:
            def read(self):
                return b''

        self.urlopen = self.fal.urllib.request.urlopen  # the real module: put it back for the other tests
        self.fal.urllib.request.urlopen = lambda req, timeout=None: self.put.append(req.get_header('Content-type')) or Resp()

    def tearDown(self):
        self.fal.urllib.request.urlopen = self.urlopen
        self.tmp.cleanup()

    def test_each_file_goes_up_as_its_own_type(self):
        for name, want in (('body.GLB', 'model/gltf-binary'), ('walk.fbx', 'application/octet-stream'),
                           ('ref.png', 'image/png')):
            path = os.path.join(self.tmp.name, name)
            Path(path).write_bytes(b'x')
            self.assertEqual(self.fal.upload(path), 'f')
            self.assertEqual(self.init[-1]['content_type'], want, name)
            self.assertEqual(self.put[-1], want, name)


if __name__ == '__main__':
    unittest.main()
