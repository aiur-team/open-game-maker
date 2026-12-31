"""Large drops, other drives and alarms, with the fake Drive of test_drive_sync.py.

Run: python3 -I scripts/py/drive-sync/test_drop_parts.py
"""
import shutil
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_drive_sync as base

ROOT, ds = base.ROOT, base.ds


class LargeDrops(base.Base):
    def big_drop(self):
        self.cfg["max_part_mb"] = 1
        self.poll()
        self.drive.add_folder("BIGFOLDER001", "Maps", ROOT)
        for n in range(3):
            self.drive.add_file(f"BIGFILE0000{n}", f"{n}.png", "BIGFOLDER001", data=bytes([n]) * (ds.MB * 3 // 4))
        self.poll(10)
        self.poll(200)

    def test_large_drop_arrives_in_parts_as_one_drop(self):
        """A 181 GB folder was refused for eight days. Its size must only decide how long it takes."""
        self.big_drop()
        self.assertEqual(self.drive.downloads, ["BIGFILE00000"])
        self.assertEqual((self.queue(), self.drop("BIGFOLDER001")["status"]), ([], "ready"))
        self.poll(45)
        self.poll(45)
        self.assertEqual(self.drive.downloads, ["BIGFILE00000", "BIGFILE00001", "BIGFILE00002"])
        self.assertEqual(len(self.queue()), 1)
        self.assertEqual([f["downloaded"] for f in self.manifest("BIGFOLDER001")["files"]], [True] * 3)
        self.assertEqual(len(list((self.cfg["inbox"] / "quarantine").iterdir())), 1)

    def test_parts_survive_changes_and_failures_between_them(self):
        self.big_drop()
        self.drive.rename("BIGFILE00000", "renamed.png")
        self.drive.corrupt.add("BIGFILE00001")
        self.poll(10)
        self.poll(200)
        self.assertEqual(self.drop("BIGFOLDER001")["attempts"], 1)
        self.drive.corrupt.clear()
        for _ in range(3):
            self.poll(45)
        self.assertEqual(self.drive.downloads.count("BIGFILE00000"), 1)
        manifest = self.manifest("BIGFOLDER001")
        self.assertEqual([f["path"] for f in manifest["files"]], ["Maps/1.png", "Maps/2.png", "Maps/renamed.png"])
        for f in manifest["files"]:
            self.assertTrue((self.cfg["inbox"] / manifest["files_root"] / f["path"]).is_file())

    def test_drop_goes_to_the_drive_with_room_and_waits_when_none_has(self):
        self.cfg.update(stores=[self.tmp / "big"], min_free_mb=100)
        free = {"own": 50, "big": 50}
        def usage(path):
            return shutil._ntuple_diskusage(0, 0, free["big" if self.space_of_big(path) else "own"] * ds.MB)
        (self.tmp / "big").mkdir()
        self.space_of_big = lambda path: (self.tmp / "big") in (path, *path.parents)
        alarms = []
        self.syncer.alarm = lambda text: alarms.append(text) or True
        with patch.object(ds.shutil, "disk_usage", side_effect=usage):
            self.poll()
            self.drive.add_file("ROOMFILE0001", "x.png", ROOT, data=b"pixels")
            self.poll(10)
            self.poll(200)
            self.poll(45)
            self.assertEqual((self.drive.downloads, len(alarms)), ([], 1))
            free["big"] = 200
            self.poll(45)
        folder = self.cfg["inbox"] / "quarantine" / self.drop("ROOMFILE0001")["quarantine"]
        self.assertEqual(folder.resolve().parent, self.tmp / "big")
        self.assertEqual((folder / "files/x.png").read_bytes(), b"pixels")

    def test_refused_drop_and_missing_intake_are_said_once_and_again_if_nobody_heard(self):
        heard, said = [False], []
        self.syncer.alarm = lambda text: said.append(text) or heard[0]
        self.cfg["max_file_mb"] = 1
        self.poll()
        self.drive.add_file("HUGEFILE0001", "huge.zip", ROOT, data=b"0" * (ds.MB + 1))
        self.drive.add_file("GOODFILE0001", "good.png", ROOT)
        self.poll(10)
        self.poll(200)
        self.assertEqual(len(said), 1)
        self.assertIn("huge.zip", said[0])
        heard[0] = True
        self.poll(1800)
        self.assertEqual(len(said), 1)
        self.poll(1801)
        self.assertEqual(len(said), 2)
        self.poll(3600)
        self.poll(3600)
        self.assertEqual(len(said), 3)
        self.assertIn("good.png", said[2])


if __name__ == "__main__":
    unittest.main()
