"""Where the broker finds a game's asset scope, which it enforces on pack refs (#2382, #4912)."""

import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import mock_broker as mb  # noqa: E402


class ScopeFile(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name)

    def scope(self, *folder):
        path = self.ws.joinpath(*folder, 'assets.scope.json')
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text('{}')
        return str(path)

    def test_a_shared_repository_answers_with_the_named_game_only(self):
        castle = self.scope('games', 'castle')
        os.makedirs(self.ws / 'games' / 'town')
        self.scope()
        self.assertEqual(mb.scope_file(str(self.ws), 'castle'), castle)
        self.assertIsNone(mb.scope_file(str(self.ws), 'town'))

    def test_a_game_with_its_own_repository_keeps_it_at_the_root_or_in_the_overlay(self):
        self.assertIsNone(mb.scope_file(str(self.ws), 'castle'))
        root = self.scope()
        self.assertEqual(mb.scope_file(str(self.ws), 'castle'), root)
        overlay = self.scope('ogm')
        self.assertEqual(mb.scope_file(str(self.ws), 'castle'), overlay)


if __name__ == '__main__':
    unittest.main()
