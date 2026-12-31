"""A request with more references than the broker sends is refused with a message, never cut (#4687)."""

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import mock_broker as mb  # noqa: E402


class ReferenceCount(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = os.path.realpath(tmp.name)
        self.generate = mock.Mock(return_value=(b'\x89PNG\r\n\x1a\n', 0.0, 'test-model', ''))
        for name, value in (('LOG', self.ws + '/broker.log'), ('generate', self.generate), ('bakeoff', lambda *a: None),
                            ('ref_ok', lambda ws, rel: (rel, None)), ('kit_refs_missing', lambda refs: None)):
            p = mock.patch.object(mb, name, value)
            p.start()
            self.addCleanup(p.stop)

    def run_request(self, count, **extra):
        for folder in ('requests', 'done'):
            os.makedirs(os.path.join(self.ws, '.gm-mock', folder), exist_ok=True)
        path = os.path.join(self.ws, '.gm-mock', 'requests', 'r.json')
        Path(path + '.taken').write_text(json.dumps(
            {'id': 'r', 'prompt': 'a scene', 'out': 'out', 'refs': ['%d.png' % i for i in range(count)], **extra}))
        mb.handle(self.ws, path)
        return json.loads(Path(self.ws, '.gm-mock', 'done', 'r.json').read_text())

    def test_four_image_references_are_all_sent_and_a_fifth_is_refused(self):
        self.assertTrue(self.run_request(4)['ok'])
        self.assertEqual(len(self.generate.call_args.args[1]), 4)
        self.generate.reset_mock()
        done = self.run_request(5)
        self.assertFalse(done['ok'])
        self.assertIn('at most 4 references (got 5)', done['error'])
        self.generate.assert_not_called()

    def test_a_seventh_look_reference_is_refused(self):
        done = self.run_request(7, kind='look')
        self.assertFalse(done['ok'])
        self.assertIn('at most 6 references (got 7)', done['error'])


if __name__ == '__main__':
    unittest.main()
