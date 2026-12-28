"""New Game logos arrive one at a time (core #3049): Kevin, 2026-12-20, "shouldn't take 20 minutes". The creator sees the
first logo while the second renders, and the session ends as soon as both exist."""
import base64
import importlib.util
import json
import os
import shutil
import tempfile
import textwrap
import time
import unittest
from pathlib import Path
from unittest import mock

spec = importlib.util.spec_from_file_location('ogm_logo_render', Path(__file__).with_name('logo_render.py'))
lr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lr)
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')


class LogoRender(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root)
        (self.root / 'auth.json').write_text(json.dumps({'tokens': {'example': 'test'}}))
        self.record = self.root / 'record.json'

    def codex(self, body):
        fake = self.root / 'codex'
        fake.write_text('#!/usr/bin/env python3\nimport json, os, sys, time\n'
                        'images = os.path.join(os.environ["CODEX_HOME"], "generated_images", "thread")\n'
                        'os.makedirs(images)\nrecord = {"argv": sys.argv, "prompt": sys.stdin.read()}\n'
                        + textwrap.dedent(body) % {'record': str(self.record), 'png': PNG})
        fake.chmod(0o755)
        return str(fake)

    def render(self, codex, req, timeout=30):
        published = []
        sent = lr.render(req, [], timeout, lambda i, png: published.append((i, png, time.time())), codex_bin=codex,
                         codex_home=str(self.root), model='test-model', effort='low')
        return sent, published

    def test_publishes_each_logo_once_it_is_whole_and_stops_the_session_after_both(self):
        title = 'نیم\u200cفاصله 👩\u200d🚀'
        direction = {'look': 'Pixel art', 'messages': ['Warm colors', 'Use gold instead']}
        codex = self.codex('''
            png = %(png)r
            open(os.path.join(images, "a.png"), "wb").write(png[:20])
            time.sleep(1.5)
            open(os.path.join(images, "a.png"), "wb").write(png)
            time.sleep(2)
            record["second"] = time.time()
            json.dump(record, open(%(record)r, "w"))
            open(os.path.join(images, "b.png"), "wb").write(png)
            time.sleep(60)
        ''')
        start = time.time()
        with mock.patch.object(lr, 'COUNT', 2):  # the stream is the same for one logo per message
            sent, published = self.render(codex, {'title': title, 'direction': direction})
        record = json.loads(self.record.read_text())
        self.assertEqual((sent, [(i, png) for i, png, _ in published]), (2, [(0, PNG), (1, PNG)]))
        self.assertLess(published[0][2], record['second'])  # the first logo did not wait for the second
        self.assertLess(time.time() - start, 30)  # nor for the session to wind down
        argv, prompt = record['argv'], record['prompt']
        self.assertIn('model_reasoning_effort="low"', argv)
        disabled = {argv[i + 1] for i, argument in enumerate(argv) if argument == '--disable'}
        self.assertTrue({'shell_tool', 'apps', 'plugins', 'computer_use', 'multi_agent'} <= disabled)
        self.assertIn('Call native image generation once with transparent_background=true', prompt)
        self.assertNotIn('current logo', prompt)
        self.assertIn(json.dumps(direction, ensure_ascii=False), prompt)
        self.assertTrue(prompt.endswith(json.dumps(title, ensure_ascii=False)))

    def test_keeps_a_finished_logo_when_the_session_fails_and_fails_with_none(self):
        one = self.codex('''
            open(os.path.join(images, "a.png"), "wb").write(%(png)r)
            sys.exit(1)
        ''')
        self.assertEqual(self.render(one, {'title': 'Lantern Bay'})[0], 1)
        two = self.codex('''
            open(os.path.join(images, "a.png"), "wb").write(%(png)r)
            open(os.path.join(images, "b.png"), "wb").write(%(png)r)
        ''')
        def disk_full(index, png):
            if index:
                raise OSError(28, 'No space left on device')
        with mock.patch.object(lr, 'COUNT', 2):
            sent = lr.render({'title': 'Lantern Bay'}, [], 30, disk_full, codex_bin=two, codex_home=str(self.root),
                             model='test-model', effort='low')
        self.assertEqual(sent, 1)  # the first logo already reached the creator
        with self.assertRaisesRegex(RuntimeError, 'Codex logo render failed'):
            self.render(self.codex('sys.exit(1)\n'), {'title': 'Lantern Bay'})
        with self.assertRaisesRegex(RuntimeError, 'invalid logo title'):
            self.render(one, {'title': '\u200c \u200d'})


    def test_a_follow_up_message_edits_the_current_logo(self):
        # Kevin, 2026-12-20: the next message edits the current logo, which the API attaches first.
        prompt = lr.logo_prompt({'title': 'Lantern Bay', 'edit': True}, 'Lantern Bay')
        self.assertIn('The first attached image is the current logo', prompt)
        self.assertNotIn('current logo', lr.logo_prompt({'title': 'Lantern Bay', 'edit': 'yes'}, 'Lantern Bay'))

    def test_every_prompt_carries_the_content_rule(self):
        # Kevin, 2026-12-22 (#3974): no request, edit or background may be drawn without it.
        edit = {'title': 'Lantern Bay', 'edit': True}
        for prompt in (lr.logo_prompt({}, 'Lantern Bay'), lr.logo_prompt(edit, 'Lantern Bay'), lr.plate_prompt({}),
                       lr.plate_prompt({'portrait': True})):
            self.assertIn('Nothing sexually explicit in the picture.', prompt)
            self.assertNotIn('%', prompt.replace('45% of', ''))

    def test_an_attached_image_is_an_idea_not_a_tracing(self):
        # Kevin, 2026-12-20: "An attached sketch/image is an idea to work from, not something to trace".
        for prompt in (lr.logo_prompt({'title': 'Lantern Bay'}, 'Lantern Bay'), lr.plate_prompt({})):
            self.assertIn('an idea to work from, not something to trace or copy', prompt)

    def test_a_background_keeps_its_middle_calm_for_the_logo_and_draws_no_text(self):
        # Kevin, 2026-12-20: "The background prompt always asks for a calm middle ... No text or logo drawn into the
        # background." The middle is the Thumbnail rule's open centre (skills/gm-new-game/references/game-media.md).
        plate = lr.plate_prompt({'title': 'Lantern Bay', 'direction': {'genre': 'Puzzle'}})
        self.assertIn('middle half of the width and the middle 45% of the height calm', plate)
        self.assertIn('Draw no text, letters, title, logo', plate)
        self.assertIn('never draw it', plate)
        self.assertNotIn('Lantern Bay', plate)
        self.assertNotIn('transparent_background', plate)
        self.assertIn('"genre": "Puzzle"', plate)
        self.assertIn('change only its middle', lr.plate_prompt({'calm': True, 'edit': True}))
        self.assertIn('the current background', lr.plate_prompt({'edit': True}))
        self.assertNotIn('first attached image', lr.plate_prompt({'calm': 'yes', 'edit': 1}))
        portrait = lr.plate_prompt({'portrait': True, 'edit': True})
        self.assertIn('1024x1536', portrait)
        self.assertIn('approved horizontal background', portrait)
        self.assertIn('never stretch', portrait)
        self.assertIn('middle half of the width', portrait)
        self.assertIn('1536x1024', lr.plate_prompt({}))
        self.assertNotIn('vertical version', lr.plate_prompt({'portrait': 'yes'}))


if __name__ == '__main__':
    unittest.main()
