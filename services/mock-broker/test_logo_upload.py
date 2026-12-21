"""The New Game logo queue takes the creator's own image for that request beside rights-checked pack art (core #3049)."""
import json
import os
import time
import unittest
from pathlib import Path
from unittest import mock

from test_mock_broker import LIB, PNG, WS, mb, ref, setUpModule, write  # noqa: F401  (setUpModule builds the fixture library)


class LogoUploadTest(unittest.TestCase):
    request_id = '9b2f6f0e-61a4-4c55-8f0e-3f4b8c7d2a10'

    def handle(self, refs, cards=None):
        base = WS / '.gm-mock'
        path = base / 'requests' / (self.request_id + '.json')
        req = {'id': self.request_id, 'kind': 'new-game-logo', 'title': 'Lantern Bay', 'out': 'previews', 'refs': refs}
        if cards is not None:
            req['referenceCards'] = cards
        write(Path(str(path) + '.taken'), req)
        with (mock.patch.object(mb, 'LOGO_WORKSPACE', str(WS)),
              mock.patch.object(mb, 'generate_logos', return_value=(None, 0, 'codex-cli', '')) as logo):
            mb.handle(str(WS), str(path))
        return logo, json.loads((base / 'done' / (self.request_id + '.json')).read_text())

    def upload(self, request_id=None):
        return write(WS / '.gm-mock' / 'uploads' / ((request_id or self.request_id) + '.png'), PNG)

    def test_generates_from_the_upload_alone_and_removes_it_afterwards(self):
        upload = self.upload()
        logo, receipt = self.handle([os.path.realpath(upload)])
        self.assertTrue(receipt['ok'])
        self.assertEqual(logo.call_args.args[1], [os.path.realpath(upload)])
        self.assertFalse(upload.exists())

    def test_still_checks_the_pack_cards_beside_an_upload(self):
        upload = self.upload()
        pack_ref = os.path.realpath(WS / ref('ok-card', 'a.png'))
        logo, receipt = self.handle([os.path.realpath(upload), pack_ref])
        self.assertEqual(receipt['error'], 'missing logo reference cards')
        logo.assert_not_called()

    def test_refuses_another_requests_upload_or_any_other_workspace_file(self):
        for other in (self.upload('00000000-0000-4000-8000-000000000000'), write(WS / 'notes.png', PNG)):
            logo, receipt = self.handle([os.path.realpath(other)])
            self.assertIn('pack artwork or the creator upload', receipt['error'])
            logo.assert_not_called()

    def test_publishes_each_logo_where_the_api_reads_it_as_soon_as_it_is_ready(self):
        out = WS / 'previews'
        def render(req, refs, timeout, publish):
            publish(0, PNG)
            self.assertTrue((out / (self.request_id + '-0.png')).exists())  # before the second exists or the receipt
            self.assertFalse((WS / '.gm-mock' / 'done' / (self.request_id + '.json')).exists())
            publish(1, PNG)
            return None, 0.0, 'codex-cli', ''
        (WS / '.gm-mock' / 'done' / (self.request_id + '.json')).unlink(missing_ok=True)
        with mock.patch.object(mb, 'LOGO_WORKSPACE', str(WS)), mock.patch.object(mb, 'generate_logos', side_effect=render):
            write(WS / '.gm-mock' / 'requests' / (self.request_id + '.json.taken'),
                  {'id': self.request_id, 'kind': 'new-game-logo', 'title': 'Lantern Bay', 'out': 'previews', 'refs': []})
            mb.handle(str(WS), str(WS / '.gm-mock' / 'requests' / (self.request_id + '.json')))
        self.assertTrue(json.loads((WS / '.gm-mock' / 'done' / (self.request_id + '.json')).read_text())['ok'])
        self.assertEqual(sorted(p.name for p in out.glob(self.request_id + '*')),
                         [self.request_id + '-0.png', self.request_id + '-1.png'])

    def test_a_request_may_name_a_known_effort_and_otherwise_gets_the_host_setting(self):
        render = mock.Mock(return_value=1)
        with mock.patch.object(mb, '_load', return_value=mock.Mock(render=render)):
            for effort, used in (('low', 'low'), (None, 'max')):  # the test image-model.json says max
                mb.generate_logos({'title': 'Lantern Bay', 'effort': effort}, [], 30, None)
                self.assertEqual(render.call_args.kwargs['effort'], used)
        path = WS / '.gm-mock' / 'requests' / (self.request_id + '.json')
        write(Path(str(path) + '.taken'), {'id': self.request_id, 'kind': 'new-game-logo', 'title': 'Lantern Bay',
                                           'out': 'previews', 'refs': [], 'effort': 'low" -c x="y'})
        with (mock.patch.object(mb, 'LOGO_WORKSPACE', str(WS)), mock.patch.object(mb, 'generate_logos') as logo,
              self.assertRaisesRegex(RuntimeError, 'invalid New Game logo queue request')):
            mb.handle(str(WS), str(path))  # it becomes a Codex -c option, so only the listed values pass
        logo.assert_not_called()

    def test_dropping_a_stale_claim_also_removes_its_upload(self):
        upload = self.upload()
        claim = write(WS / '.gm-mock' / 'requests' / (self.request_id + '.json.taken'), '{}')
        stale = time.time() - 3601
        os.utime(claim, (stale, stale))
        with mock.patch.object(mb, 'LOGO_WORKSPACE', os.path.realpath(WS)):
            mb.requeue_orphans()
        self.assertFalse(claim.exists())
        self.assertFalse(upload.exists())


if __name__ == '__main__':
    unittest.main()
