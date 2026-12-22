"""Every image request carries the content rule (Kevin 2026-12-22, #3974), whichever route draws it."""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import mock_broker as mb  # noqa: E402

RULE = 'Nothing sexually explicit in the picture.'


class ContentRule(unittest.TestCase):
    def test_codex_images_carry_it(self):
        with tempfile.TemporaryDirectory() as home:
            images = Path(home, 'generated_images', 't1')
            images.mkdir(parents=True)
            (images / 'a.png').write_bytes(b'png')
            ran = subprocess.CompletedProcess([], 0, stdout='{"thread_id":"t1"}', stderr='')
            with (mock.patch.object(mb, 'CODEX_HOME', home), mock.patch.object(subprocess, 'run', return_value=ran) as run,
                  mock.patch.object(tempfile, 'mkdtemp', return_value=home),
                  mock.patch.object(mb, 'image_model', return_value={'model': 'm', 'effort': 'low'})):
                mb.generate({'prompt': 'a tavern'}, [])
        self.assertIn('a tavern', run.call_args.kwargs['input'])
        self.assertIn(RULE, run.call_args.kwargs['input'])

    def test_openrouter_images_carry_it(self):
        sent = []

        def urlopen(request, **_):
            sent.append(json.loads(request.data))
            raise OSError('stop here')
        with (mock.patch.object(mb.urllib.request, 'urlopen', side_effect=urlopen),
              mock.patch.object(mb, 'key', return_value='k', create=True), self.assertRaises(OSError)):
            mb.generate_openrouter({'prompt': 'a tavern'}, [])
        self.assertIn(RULE, sent[0]['messages'][0]['content'][0]['text'])


if __name__ == '__main__':
    unittest.main()
