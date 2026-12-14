import importlib.util
import tempfile
import unittest
from pathlib import Path

MODULE_PATH = Path(__file__).with_name("core-bump-metrics.py")
SPEC = importlib.util.spec_from_file_location("core_bump_metrics", MODULE_PATH)
assert SPEC and SPEC.loader
METRIC = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(METRIC)

# The format og-ready-log.sh writes (ops/patches/og-ready-log.sh).
FIXTURE = """\
2026-12-08T10:00:00Z ready 101 aaaaaaa
2026-12-08T10:05:00Z ready 102 bbbbbbb
garbage line
2026-12-08T10:10:00Z ready 103 ccccccc
2026-12-08T10:20:00Z ready 103 ddddddd
2026-12-08T10:30:00Z batch-start 20261208T103000Z 101 102 103
2026-12-08T11:00:00Z batch-start 20261208T110000Z 102
2026-12-08T11:30:00Z ready 104 eeeeeee
2026-12-08T11:30:00Z batch-start 20261208T113000Z 104
2026-12-08T12:00:00Z ready 105 fffffff
2026-12-08T09:00:00Z ready 99 9999999
2026-12-08T13:00:00Z batch-start 20261208T130000Z 99
"""


class ReadyToBatchTest(unittest.TestCase):
    def run_fixture(self, start, end):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "og-ready.log"
            path.write_text(FIXTURE, encoding="utf-8")
            return METRIC.ready_to_batch(str(path), METRIC.ts(start), METRIC.ts(end))

    def test_pairs_each_ready_head_with_its_first_batch_start(self):
        waits, pending = self.run_fixture("2026-12-08T09:30:00Z", "2026-12-09T00:00:00Z")
        # 101: 30 min; 102: 25 min (its retry batch at 11:00 is not a new wait); 103: the moved head, 10 min;
        # 104: ready and batched in the same second, 0 min. 99 was ready before the window.
        self.assertEqual(sorted(waits), [0.0, 10.0, 25.0, 30.0])
        self.assertEqual(pending, [105])

    def test_window_counts_ready_time(self):
        waits, pending = self.run_fixture("2026-12-08T08:00:00Z", "2026-12-08T10:01:00Z")
        self.assertEqual(sorted(waits), [30.0, 240.0])
        self.assertEqual(pending, [])

    def test_missing_log_is_empty(self):
        self.assertEqual(METRIC.ready_to_batch("/nonexistent/og-ready.log", METRIC.ts("2026-12-08T00:00Z"),
                                               METRIC.ts("2026-12-09T00:00Z")), ([], []))


if __name__ == "__main__":
    unittest.main()
