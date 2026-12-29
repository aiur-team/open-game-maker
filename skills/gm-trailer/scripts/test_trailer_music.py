"""Exercise continuous soundtrack assembly and the discontinuity check with real FFmpeg renders."""
import array
import hashlib
import json
import math
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from assemble import assemble  # noqa: E402
from trailer_music import CutError, music_record  # noqa: E402


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg and ffprobe required")
class TrailerMusic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory(prefix="trailer-music-")
        cls.addClassCleanup(tmp.cleanup)
        cls.root = Path(tmp.name)
        (cls.root / "gm.manifest.json").write_text("{}")
        for i, hue in enumerate((0, 120)):
            cls.ffmpeg("-f", "lavfi", "-i", "testsrc2=size=160x90:rate=30:duration=2.1",
                       "-vf", f"hue=h={hue}", "-c:v", "libx264", f"take{i}.mp4")
        cls.ffmpeg("-f", "lavfi", "-i", "sine=frequency=441:sample_rate=48000:duration=2",
                   "-f", "lavfi", "-i", "sine=frequency=523:sample_rate=48000:duration=2.5",
                   "-filter_complex", "[0:a][1:a]concat=n=2:v=0:a=1", "score.wav")
        for name, frequency, seconds in [("theme.wav", 659, 2.5), ("hit.wav", 880, 0.6)]:
            cls.ffmpeg("-f", "lavfi", "-i", f"sine=frequency={frequency}:sample_rate=48000:duration={seconds}", name)

    @classmethod
    def ffmpeg(cls, *args):
        return subprocess.run(["ffmpeg", "-v", "error", "-y", *map(str, args)], cwd=cls.root,
                              capture_output=True, check=True).stdout

    def plan(self, music=None):
        return {"fps": 30, "size": [160, 90],
                "music": music or [{"file": "score.wav", "bpm": 120, "beats": 8}],
                # Kevin's arc in eight beats, with the phrase boundary after the key moment
                "shots": [
                    {"id": "premise", "src": "take0.mp4", "beats": 2, "tags": {"kind": "story"},
                     "overlay": "Long ago"},
                    {"id": "key", "src": "take1.mp4", "beats": 2, "tags": {"kind": "key"}},
                    {"id": "calm", "src": "take0.mp4", "beats": 1, "tags": {"kind": "action", "stage": 1},
                     "overlay": "Power ups"},
                    {"id": "hard", "src": "take1.mp4", "beats": 1, "tags": {"kind": "boss", "stage": 2}},
                    {"id": "death", "src": "take0.mp4", "beats": 2, "tags": {"kind": "death"},
                     "overlay": "How long will you survive?"},
                ], "targets": {"min_shots": 5, "min_cuts_seen": 0, "min_action_share": 0}}

    def check(self, plan, out):
        cut = self.root / "cut.json"
        cut.write_text(json.dumps(plan))
        return subprocess.run([sys.executable, "-B", "-I", str(HERE / "selfcheck.py"), str(cut), str(out)],
                              cwd=self.root, capture_output=True, text=True)

    def samples(self, out):
        return array.array("f", self.ffmpeg("-i", out, "-map", "0:a:0", "-ac", "1", "-ar", "48000",
                                           "-f", "f32le", "-"))

    def amplitude(self, samples, frequency, start, end):
        window = samples[round(start * 48000):round(end * 48000)]
        phase = 2 * math.pi * frequency / 48000
        real = sum(value * math.cos(i * phase) for i, value in enumerate(window))
        imag = sum(value * math.sin(i * phase) for i, value in enumerate(window))
        return 2 * math.hypot(real, imag) / len(window)

    def test_continuous_bed_and_ducking_survive_picture_cut(self):
        plan = self.plan()
        plan["shots"][1]["cues"] = [{"t": 0.8, "file": "hit.wav", "gain": 2},
                                   {"t": 0, "file": "unused-music.wav", "bus": "music"}]
        out = self.root / "continuous.mp4"
        assemble(plan, self.root, out)
        result = self.check(plan, out)
        self.assertEqual(result.returncode, 0, result.stderr)
        # the frame record gm trailer --check reads: the premise is the intro, the drawn lines are recorded
        scenes = json.loads(out.with_suffix(".frames.json").read_text())["scenes"]
        self.assertEqual(scenes[0], {"scenario": "premise", "seconds": 1.0, "frames": 30, "inPlay": 0,
                                     "kind": "story", "overlay": "Long ago"})
        self.assertEqual([s["inPlay"] for s in scenes[1:]], [s["frames"] for s in scenes[1:]])
        self.assertEqual(scenes[-1]["overlay"], "How long will you survive?")
        samples = self.samples(out)
        before = self.amplitude(samples, 441, 1.4, 1.6)
        duck = self.amplitude(samples, 523, 2.05, 2.25)
        after = self.amplitude(samples, 523, 3.1, 3.3)
        self.assertGreater(after, before * 0.9)
        self.assertLess(self.amplitude(samples, 441, 3.1, 3.3), after * 0.05)
        self.assertGreater(self.amplitude(samples, 880, 2.05, 2.25), 0.01)
        self.assertLess(duck, 0.75 * min(before, after))
        self.assertGreater(duck, 0.35 * min(before, after))

    def test_selfcheck_rejects_a_per_clip_music_restart(self):
        plan = self.plan()
        picture = self.root / "picture.mp4"
        assemble(plan, self.root, picture)
        restarted = self.root / "restart.mp4"
        self.ffmpeg("-i", picture, "-i", "score.wav", "-filter_complex",
                    "[1:a]atrim=duration=2,asplit[a][b];[a][b]concat=n=2:v=0:a=1[audio]",
                    "-map", "0:v", "-map", "[audio]", "-c:v", "copy", "-c:a", "aac", restarted)
        song = hashlib.sha256((self.root / "score.wav").read_bytes()).hexdigest()
        segments = [{"source": "score.wav", "sha256": song, "start": 0, "end": 2, "sourceStart": 0, "bpm": 120, "phraseBeats": 16},
                    {"source": "score.wav", "sha256": song, "start": 2, "end": 4, "sourceStart": 0, "bpm": 120, "phraseBeats": 16}]
        restarted.with_suffix(".music.json").write_text(json.dumps(music_record(restarted, segments)))
        result = self.check(plan, restarted)
        samples = self.samples(restarted)
        self.assertGreater(self.amplitude(samples, 441, 3.1, 3.3), 0.08)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("music discontinuity", result.stderr)

    def test_selfcheck_hears_a_restart_that_the_record_does_not_admit(self):
        # a rising tone sounds like itself at one place only
        self.ffmpeg("-f", "lavfi", "-i", "aevalsrc=0.3*sin(2*PI*(300*t+60*t*t)):d=6", "rising.wav")
        plan = self.plan([{"file": "rising.wav", "bpm": 120, "beats": 8}])
        out = self.root / "honest.mp4"
        assemble(plan, self.root, out)
        self.assertEqual(self.check(plan, out).returncode, 0)
        restarted = self.root / "unadmitted.mp4"
        self.ffmpeg("-i", out, "-i", "rising.wav", "-filter_complex",
                    "[1:a]atrim=duration=2,asplit[a][b];[a][b]concat=n=2:v=0:a=1[audio]",
                    "-map", "0:v", "-map", "[audio]", "-c:v", "copy", "-c:a", "aac", restarted)
        segments = json.loads(out.with_suffix(".music.json").read_text())["segments"]
        restarted.with_suffix(".music.json").write_text(json.dumps(music_record(restarted, segments)))
        result = self.check(plan, restarted)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertRegex(result.stderr, r"music discontinuity at (1\.9|2(\.1)?)s: ")

    def test_only_a_complete_song_of_the_game_or_a_library_goes_under_the_picture(self):
        clip = self.root / "clip.mp4"
        self.ffmpeg("-i", "take0.mp4", "-i", "score.wav", "-c:v", "copy", "-c:a", "aac", clip)
        self.ffmpeg("-i", "score.wav", "-t", 4, "exact.wav")
        (self.root / "review").mkdir(exist_ok=True)
        shutil.copy(self.root / "score.wav", self.root / "review" / "joined.wav")
        out = self.root / "refused.mp4"
        for file, reason in (("clip.mp4", "has a picture"), ("exact.wav", "finished soundtrack"),
                             ("review/joined.wav", "not one of the game's songs")):
            with self.subTest(file=file), self.assertRaisesRegex(CutError, reason):
                assemble(self.plan([{"file": file, "bpm": 120, "beats": 8}]), self.root, out)
        for file, reason in (("clip.mp4", "may carry the game's music"), ("score.wav", "as an effect")):
            plan = self.plan()
            plan["shots"][1]["cues"] = [{"t": 0, "file": file}]
            with self.subTest(cue=file), self.assertRaisesRegex(CutError, reason):
                assemble(plan, self.root, out)
        library = [{"file": "review/joined.wav", "library": "example-pack", "bpm": 120, "beats": 8}]
        assemble(self.plan(library), self.root, out)
        self.assertEqual(json.loads(out.with_suffix(".music.json").read_text())["segments"][0]["library"],
                         "example-pack")

    def test_planned_phrase_crossfade_plays_both_tracks_through_the_overlap(self):
        plan = self.plan([{"file": "score.wav", "bpm": 120, "beats": 4, "phrase_beats": 4},
                          {"file": "theme.wav", "bpm": 120, "beats": 4, "crossfade_beats": 1}])
        out = self.root / "crossfade.mp4"
        assemble(plan, self.root, out)
        result = self.check(plan, out)
        self.assertEqual(result.returncode, 0, result.stderr)
        samples = self.samples(out)
        for frequency in (523, 659):
            self.assertGreater(self.amplitude(samples, frequency, 2.2, 2.3), 0.02)

    def test_short_music_is_refused(self):
        with self.assertRaisesRegex(CutError, "music source is too short"):
            assemble(self.plan([{"file": "theme.wav", "bpm": 120, "beats": 8}]), self.root, self.root / "short.mp4")


if __name__ == "__main__":
    unittest.main()
