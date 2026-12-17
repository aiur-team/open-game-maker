"""Paid NB3 bake-off spend controls (#3291): opt-out, 4 per ticket per UTC day, sheets and frames skipped."""

import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import mock_broker as mb  # noqa: E402

PNG = b'\x89PNG\r\n\x1a\n'


class BakeoffSpend(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws, self.out, self.log = tmp.name + '/w/7', tmp.name + '/out', Path(tmp.name) / 'broker.log'
        os.makedirs(self.out)
        for p in (mock.patch.object(mb, 'LOG', str(self.log)), mock.patch.dict(os.environ, {'MOCK_BAKEOFF': '1'}),
                  mock.patch.object(mb, 'generate_openrouter', return_value=(PNG, 0.05, mb.BAKEOFF_MODEL, ''))):
            p.start()
            self.addCleanup(p.stop)
        self.paid = mb.generate_openrouter

    def run_bakeoff(self, rid, ws=None, out='out', **extra):
        return mb.bakeoff(ws or self.ws, {'id': rid, 'out': out, **extra}, [], self.out, rid + '.png')

    def test_request_opt_out_is_honoured(self):
        self.assertEqual(self.run_bakeoff('master', bakeoff=False), {'skipped': 'request opt-out'})
        self.paid.assert_not_called()

    def test_fifth_run_on_the_same_ticket_and_day_is_refused(self):
        for i in range(4):
            self.assertIn('file', self.run_bakeoff('master-%d' % i))
        self.assertEqual(self.run_bakeoff('master-4'), {'skipped': 'per-ticket bake-off cap 4/day reached'})
        self.assertEqual(self.paid.call_count, 4)
        self.assertIn('bakeoff-skip %s master-4 per-ticket' % self.ws, self.log.read_text())
        self.assertIn('file', self.run_bakeoff('master', ws=self.ws + '0'))  # another ticket keeps its own 4

    def test_failed_runs_count_toward_the_ticket_cap(self):
        self.paid.side_effect = RuntimeError('provider down')
        for i in range(4):
            self.assertIn('error', self.run_bakeoff('master-%d' % i))
        self.assertIn('skipped', self.run_bakeoff('master-4'))
        self.assertEqual(self.paid.call_count, 4)

    def test_sheets_and_frames_are_skipped_unless_forced(self):
        for rid, out in (('hero-sheet', 'out'), ('walk-cycle', 'out'), ('hero', 'mocks/frames')):
            self.assertEqual(self.run_bakeoff(rid, out=out), {'skipped': 'frame/variant'})
        self.paid.assert_not_called()
        self.assertIn('file', self.run_bakeoff('hero-sheet', bakeoff=True))
        self.assertIn('file', self.run_bakeoff('hero-sheetmusic'))  # whole words only


if __name__ == '__main__':
    unittest.main()
