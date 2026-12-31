"""The fal ledger is the only thing between a bake-off loop and the creator's money: these tests pin the cap."""
import importlib.util
import json
import os
import threading
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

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
        self.stops = os.path.join(self.tmp.name, 'cost-stops.json')
        os.environ['OGM_COST_STOPS_FILE'] = self.stops
        self.fal = load()
        self.sent = []
        self.fal.call = lambda url, data=None: self.sent.append(url) or self.fail('network reached')

    def tearDown(self):
        os.environ.pop('OGM_FAL_LEDGER', None)
        os.environ.pop('OGM_COST_STOPS_FILE', None)
        self.tmp.cleanup()

    def test_refuses_a_call_that_would_pass_the_cap_before_sending_anything(self):
        json.dump({'calls': [{'endpoint': 'x', 'usd': 8.7}]}, open(self.ledger, 'w'))
        with self.assertRaises(SystemExit) as stop:
            self.fal.run('fal-ai/trellis-2', os.path.join(self.tmp.name, 'out'), ['image_url=@missing.png'], 0.35)
        self.assertIn('would pass 9.0', str(stop.exception))
        self.assertEqual(self.sent, [])

    def test_sends_nothing_while_an_admin_has_stopped_images(self):
        for written in ('{"stopped": ["images"]}', 'half a fi'):
            with open(self.stops, 'w') as f:
                f.write(written)
            with self.assertRaises(SystemExit) as stop:
                self.fal.run('fal-ai/trellis-2', os.path.join(self.tmp.name, 'out'), [], 0.35)
            self.assertIn('paused by an admin', str(stop.exception))
        self.assertEqual(self.sent, [])

    def test_records_the_enforced_cap_so_the_energy_menu_shows_the_same_one(self):
        json.dump({'stop_usd': 20.0, 'calls': []}, open(self.ledger, 'w'))
        replies = iter([{'request_id': 'r', 'status_url': 's', 'response_url': 'u'}, {'status': 'COMPLETED'}, {}])
        self.fal.call = lambda url, data=None: next(replies)
        self.fal.save = lambda res, out: []
        self.fal.run('fal-ai/trellis-2', os.path.join(self.tmp.name, 'out'), [], 0.25)
        self.assertEqual(json.load(open(self.ledger))['stop_usd'], 9.0)

    def test_books_each_call_to_its_build_job_so_resources_can_show_gas_per_game(self):
        replies = iter([{'request_id': 'r', 'status_url': 's', 'response_url': 'u'}, {'status': 'COMPLETED'}, {}])
        self.fal.call = lambda url, data=None: next(replies)
        self.fal.save = lambda res, out: []
        job = 'j_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f'
        os.makedirs(os.path.join(self.tmp.name, 'ws', '.gm', 'context'))
        json.dump({'job_id': job}, open(os.path.join(self.tmp.name, 'ws', '.gm', 'context', 'job.json'), 'w'))
        os.makedirs(os.path.join(self.tmp.name, 'ws', 'art'))
        here, gm_job = os.getcwd(), os.environ.pop('GM_JOB', None)
        try:
            os.chdir(os.path.join(self.tmp.name, 'ws', 'art'))
            self.fal.run('fal-ai/trellis-2', 'out', [], 0.25)
        finally:
            os.chdir(here)
            if gm_job is not None:
                os.environ['GM_JOB'] = gm_job
        self.assertEqual(json.load(open(self.ledger))['calls'][0]['job_id'], job)

    def test_books_no_job_outside_a_build(self):
        replies = iter([{'request_id': 'r', 'status_url': 's', 'response_url': 'u'}, {'status': 'COMPLETED'}, {}])
        self.fal.call = lambda url, data=None: next(replies)
        self.fal.save = lambda res, out: []
        here, gm_job = os.getcwd(), os.environ.pop('GM_JOB', None)
        try:
            os.chdir(self.tmp.name)
            self.fal.run('fal-ai/trellis-2', 'out', [], 0.25)
        finally:
            os.chdir(here)
            if gm_job is not None:
                os.environ['GM_JOB'] = gm_job
        self.assertNotIn('job_id', json.load(open(self.ledger))['calls'][0])

    def test_refuses_a_call_that_would_pass_the_bake_off_budget_before_sending_anything(self):
        # Kevin 2026-12-19: "open to spending $2 total across all options"; the budget holds across every arm's calls.
        bake = os.path.join(self.tmp.name, 'bake')
        os.makedirs(bake)
        json.dump({'title': 'boss', 'budget_usd': 0.3}, open(os.path.join(bake, 'bakeoff.json'), 'w'))
        json.dump({'calls': [{'usd': 0.25, 'bakeoff': os.path.realpath(bake)}, {'usd': 5.0}]}, open(self.ledger, 'w'))
        os.environ['OGM_BAKEOFF'] = bake
        try:
            with self.assertRaises(SystemExit) as stop:
                self.fal.run('fal-ai/trellis/multi', os.path.join(self.tmp.name, 'out'), [], 0.1)
        finally:
            os.environ.pop('OGM_BAKEOFF')
        self.assertIn('would pass its budget 0.3', str(stop.exception))
        self.assertEqual(self.sent, [])

    def test_a_bake_off_without_a_declared_budget_spends_nothing(self):
        bake = os.path.join(self.tmp.name, 'bake')
        os.makedirs(bake)
        json.dump({'title': 'boss'}, open(os.path.join(bake, 'bakeoff.json'), 'w'))
        os.environ['OGM_BAKEOFF'] = bake
        try:
            with self.assertRaises(SystemExit) as stop:
                self.fal.run('fal-ai/trellis/multi', os.path.join(self.tmp.name, 'out'), [], 0.02)
        finally:
            os.environ.pop('OGM_BAKEOFF')
        self.assertIn('budget 0.0', str(stop.exception))
        self.assertEqual(self.sent, [])

    def test_books_a_bake_off_call_to_its_bake_off(self):
        bake = os.path.join(self.tmp.name, 'bake')
        os.makedirs(bake)
        json.dump({'title': 'boss', 'budget_usd': 2}, open(os.path.join(bake, 'bakeoff.json'), 'w'))
        replies = iter([{'request_id': 'r', 'status_url': 's', 'response_url': 'u'}, {'status': 'COMPLETED'}, {}])
        self.fal.call = lambda url, data=None: next(replies)
        self.fal.save = lambda res, out: []
        os.environ['OGM_BAKEOFF'] = bake
        try:
            self.fal.run('fal-ai/trellis/multi', os.path.join(self.tmp.name, 'out'), [], 0.02)
        finally:
            os.environ.pop('OGM_BAKEOFF')
        self.assertEqual(json.load(open(self.ledger))['calls'][0]['bakeoff'], os.path.realpath(bake))

    def test_parallel_arms_cannot_both_pass_the_budget_or_erase_each_others_calls(self):
        bake = os.path.join(self.tmp.name, 'bake')
        os.makedirs(bake)
        json.dump({'title': 'boss', 'budget_usd': 2}, open(os.path.join(bake, 'bakeoff.json'), 'w'))
        os.environ['OGM_BAKEOFF'] = bake
        second = {}

        def other_arm():
            try:
                self.fal.run('fal-ai/trellis-2', os.path.join(self.tmp.name, 'b'), [], 1.5)
            except SystemExit as stop:
                second['stop'] = str(stop)

        arm = threading.Thread(target=other_arm)

        def fake_call(url, data=None):
            if url.endswith('trellis-2') and not arm.is_alive() and 'stop' not in second:
                arm.start()  # the other arm starts while this one is between its check and its booking
                arm.join(0.3)
                return {'request_id': 'r1', 'status_url': 's', 'response_url': 'u'}
            if url == 's':
                arm.join()
                lg = json.load(open(self.ledger))  # a third call booked while this one polls
                lg['calls'].append({'endpoint': 'x', 'usd': 0.1, 'request_id': 'r3'})
                json.dump(lg, open(self.ledger, 'w'))
                return {'status': 'COMPLETED'}
            if url == 'u':
                return {}
            self.fail(f'unexpected call {url}')

        self.fal.call = fake_call
        self.fal.save = lambda res, out: []
        try:
            self.fal.run('fal-ai/trellis-2', os.path.join(self.tmp.name, 'a'), [], 1.5)
        finally:
            os.environ.pop('OGM_BAKEOFF')
        self.assertIn('would pass its budget 2.0', second.get('stop', ''))
        calls = json.load(open(self.ledger))['calls']
        self.assertEqual([c['request_id'] for c in calls], ['r1', 'r3'])
        self.assertIn('seconds', calls[0])

    def test_a_bake_off_without_bakeoff_json_spends_nothing(self):
        os.environ['OGM_BAKEOFF'] = os.path.join(self.tmp.name, 'nowhere')
        try:
            with self.assertRaises(SystemExit) as stop:
                self.fal.run('fal-ai/trellis/multi', os.path.join(self.tmp.name, 'out'), [], 0.02)
        finally:
            os.environ.pop('OGM_BAKEOFF')
        self.assertIn('bakeoff.json is missing', str(stop.exception))
        self.assertEqual(self.sent, [])

    def test_counts_spend_already_booked_by_other_arms(self):
        json.dump({'calls': [{'usd': 3.04}, {'usd': 0.5}]}, open(self.ledger, 'w'))
        self.assertEqual(self.fal.total(self.fal.ledger()), 3.54)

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
