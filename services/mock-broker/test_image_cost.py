"""Every bake-off arm shows a US dollar cost (Kevin 2026-12-14): the broker prices Codex arms from the rollout."""

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import mock_broker as mb  # noqa: E402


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
