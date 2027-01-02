"""The broker refuses what an admin has paused (core #3721) before anything is sent."""

import json
import os
import unittest
from unittest import mock

import test_mock_broker as base

mb = base.mb
STOPS = base.ROOT / 'cost-stops.json'
setUpModule, tearDownModule = base.setUpModule, base.tearDownModule


class PausedByAnAdmin(base.HandleRequest):
    """The emergency stops of Settings > Budget (core #3721), read before every paid call."""

    def setUp(self):
        super().setUp()
        patched = mock.patch.dict(os.environ, {'OGM_COST_STOPS_FILE': str(STOPS)})
        patched.start()
        self.addCleanup(patched.stop)

    def test_each_kind_of_request_stops_with_its_own_provider(self):
        kinds = {'images': {}, 'elevenlabs': {'kind': 'voice', 'voice_id': 'v'}, 'agents': {'kind': 'look'}}
        with mock.patch.object(mb, 'voice', side_effect=self.calls.append), mock.patch.object(mb, 'look', side_effect=self.calls.append):
            for provider, extra in kinds.items():
                for written in (json.dumps({'stopped': [provider]}), 'half a fi'):
                    base.write(STOPS, written)
                    done = self.run_request('paused-' + provider, [base.ref('ok-card'), base.ref('ok-pack-json', 'b.png')], **extra)
                    self.assertIn('paused by an admin (%s)' % provider, done['error'])
        self.assertEqual(self.calls, [])

    def test_openrouter_is_asked_nothing_while_it_is_stopped_and_the_free_image_still_comes(self):
        base.write(STOPS, {'stopped': ['openrouter']})
        self.assertTrue(self.run_request('codex-only', [base.ref('ok-card'), base.ref('ok-pack-json', 'b.png')])['ok'])
        with mock.patch.object(mb.urllib.request, 'urlopen') as sent, mock.patch.object(mb, 'key', return_value='k'):
            with self.assertRaisesRegex(RuntimeError, 'paused by an admin'):
                mb.generate_openrouter({'prompt': 'a screen'}, [])
        sent.assert_not_called()


if __name__ == '__main__':
    unittest.main()
