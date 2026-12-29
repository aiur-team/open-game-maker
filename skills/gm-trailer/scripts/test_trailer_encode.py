"""Exercise the trailer muxer with real synthetic video and audio."""
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from assemble import CutError, assemble  # noqa: E402


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg and ffprobe required")
class TrailerEncode(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="gm-trailer-test-")
        cls.addClassCleanup(cls.tmp.cleanup)
        cls.root = Path(cls.tmp.name)
        (cls.root / "gm.manifest.json").write_text("{}")
        cls.shots = []
        for i, fps in enumerate((24, 25, 30, 50, 60)):
            cls.run_ffmpeg("-f", "lavfi", "-i", f"testsrc2=size=320x180:rate={fps}:duration=2",
                           "-vf", f"hue=h={i * 60}", "-c:v", "libx264", "-preset", "ultrafast",
                           cls.root / f"take-{i}.mp4")
            shot = {"id": f"shot-{i}", "src": f"take-{i}.mp4", "beats": 2}
            if i in (2, 3):
                shot["transition_frames"] = 9
            if i == 1:
                shot["cues"] = [{"t": 0.25, "file": "cue.wav"}]
            cls.shots.append(shot)
        for name, frequency, seconds in (("music.wav", 440, 6), ("cue.wav", 880, 0.25),
                                         ("short.wav", 440, 1)):
            cls.run_ffmpeg("-f", "lavfi", "-i", f"sine=frequency={frequency}:sample_rate=48000:duration={seconds}",
                           cls.root / name)

    @classmethod
    def run_ffmpeg(cls, *args):
        subprocess.run(["ffmpeg", "-v", "error", "-y", *map(str, args)], cwd=cls.root, check=True)

    def plan(self, music="music.wav"):
        return {"fps": 30, "size": [320, 180], "shots": self.shots,
                "music": [{"file": music, "bpm": 120, "beats": 10}]}

    def test_dissolves_keep_every_frame_and_reject_short_audio(self):
        out = self.root / "trailer.mp4"
        assemble(self.plan(), self.root, out)
        probe = subprocess.run(["ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0",
                                "-show_entries", "stream=nb_read_frames", "-of", "json", str(out)],
                               cwd=self.root, capture_output=True, text=True, check=True)
        self.assertEqual(int(json.loads(probe.stdout)["streams"][0]["nb_read_frames"]), 150)
        with self.assertRaises(CutError):
            assemble(self.plan("short.wav"), self.root, self.root / "short.mp4")


if __name__ == "__main__":
    unittest.main()
