"""The round loop must never look busy while nothing happens."""
import hashlib
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_vtt_library as base
import vtt_maps as V
import vtt_rounds as R

OK, BROKEN = [sys.executable, "-c", ""], [sys.executable, "-c", "raise SystemExit('helper lost its import')"]


class RoundsTest(base.LibraryTest):
    def arrive(self, *names):
        root = V.ASSETS / "inbox/quarantine/a"
        files = []
        for n, name in enumerate(names):
            target = root / "files" / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(base.uvtt(n, "white"))
            files.append({"drive_id": name, "path": name, "size": target.stat().st_size, "downloaded": True, "name": target.name,
                          "md5": hashlib.md5(target.read_bytes(), usedforsecurity=False).hexdigest()})
        (root / "manifest.json").write_text(json.dumps({"schema": "ogm-drive-drop/1", "name": "Maps", "revision": 0, "files": files}))

    def test_a_failed_helper_stops_the_loop_and_is_quoted(self):
        self.arrive("Maps/A/A - Day [Roll20].uvtt")
        with self.assertRaisesRegex(R.Stopped, "helper lost its import"):
            list(R.rounds(BROKEN, 2, workers=1, sleep=self.fail))

    def test_a_round_without_new_files_stops_while_files_are_open(self):
        """The helper can also succeed and list nothing new; four quiet hours looked like progress."""
        self.arrive("Maps/A/A - Day [Roll20].uvtt")
        lines, waits = [], []
        with self.assertRaisesRegex(R.Stopped, "no new file measured, 1 still open"):
            for line in R.rounds(OK, 2, workers=1, sleep=waits.append):
                lines.append(line)
        self.assertEqual((len(lines), len(waits)), (2, 1))

    def test_it_goes_on_while_files_arrive_and_ends_when_all_are_measured(self):
        a, b = "Maps/A/A - Day [Roll20].uvtt", "Maps/B/B - Day [Roll20].uvtt"
        self.arrive(a)
        lines = list(R.rounds(OK, 2, workers=1, sleep=lambda _: self.arrive(a, b)))
        self.assertEqual([line.split(",")[0] for line in lines], ["measured 1 of 2", "measured 2 of 2"])


if __name__ == "__main__":
    unittest.main()
