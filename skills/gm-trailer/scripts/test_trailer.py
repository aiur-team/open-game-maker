"""Kevin, 2026-11-21: every trailer must be exciting and dynamic and show the game's full variety. These tests pin the
rules that make the scripts enforce that, without needing ffmpeg."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from assemble import CutError, check_frame, overlay_filter, timeline, video_filter  # noqa: E402
from selfcheck import cuts_seen, frozen_spans, plan_report  # noqa: E402
from trailer_music import music_segments  # noqa: E402


def shot(i, beats=2, kind="action", overlay=None, **tags):
    out = {"id": f"s{i}", "src": "takes/x", "beats": beats, "tags": {"kind": kind, **tags}}
    return {**out, "overlay": overlay} if overlay else out


def arc(middle):
    """Kevin's arc around the given stage shots: a premise line over a story shot, the key moment, the death."""
    return ([shot("p", kind="story", overlay="Loki took the house"), shot("k", kind="key")] + middle
            + [shot("d", kind="death", overlay="How long will you survive?")])


def plan(shots, music=None, inventory=None, targets=None):
    total = sum(s["beats"] for s in shots)
    return {
        "music": music or [{"file": "m.wav", "bpm": 120, "beats": total}],
        "shots": shots,
        "inventory": inventory or {},
        "targets": targets or {},
    }


class Timeline(unittest.TestCase):
    def test_every_cut_lands_on_a_beat(self):
        times = timeline(plan([shot(0, 4), shot(1, 1), shot(2, 3)]))
        self.assertEqual([t["start"] for t in times], [0.0, 2.0, 2.5])

    def test_the_beat_grid_changes_at_the_planned_crossfade(self):
        music = [{"file": "a.wav", "bpm": 120, "beats": 4, "phrase_beats": 4},
                 {"file": "b.wav", "bpm": 150, "beats": 4, "crossfade_beats": 1}]
        times = timeline(plan([shot(0, 4), shot(1, 4)], music=music))
        self.assertEqual(times[1]["start"], 2)
        self.assertAlmostEqual(times[1]["length"], 1.6)
        with self.assertRaises(CutError):
            timeline(plan([shot(0, 3), shot(1, 5)], music=music))

    def test_hard_switch_and_pickup_off_the_phrase_fail(self):
        first = {"file": "a.wav", "bpm": 120, "beats": 4}
        second = {"file": "b.wav", "bpm": 150, "beats": 4}
        shots = [shot(0, 4), shot(1, 4)]
        with self.assertRaisesRegex(CutError, "at least one beat"):
            timeline(plan(shots, music=[first, second]))
        with self.assertRaisesRegex(CutError, "phrase boundary"):
            timeline(plan(shots, music=[first, {**second, "crossfade_beats": 1}]))

    def test_unused_music_is_refused(self):
        with self.assertRaises(CutError):
            timeline(plan([shot(0, 2)], music=[{"file": "a.wav", "bpm": 120, "beats": 8}]))

    def test_muted_music_is_refused(self):
        with self.assertRaisesRegex(CutError, "music gain must be positive"):
            timeline(plan([shot(0, 2)], music=[{"file": "a.wav", "bpm": 120, "beats": 2, "gain": 0}]))

    def test_absolute_music_paths_keep_distinct_identities_without_exposing_directories(self):
        first = {"file": "/pack-a/score.wav", "bpm": 120, "beats": 4, "phrase_beats": 4}
        second = {"file": "/pack-b/score.wav", "bpm": 120, "beats": 4, "crossfade_beats": 1}
        sources = [segment["source"] for segment in music_segments([first, second], 4)]
        self.assertNotEqual(*sources)
        self.assertTrue(all("/" not in source for source in sources))


class Framing(unittest.TestCase):
    def test_a_crop_that_would_stretch_is_refused(self):
        with self.assertRaises(CutError):
            check_frame({"id": "x", "crop": [0, 0, 960, 720]}, (1280, 720))
        check_frame({"id": "x", "crop": [0, 0, 960, 540]}, (1280, 720))

    def test_a_pan_keeps_its_size(self):
        with self.assertRaises(CutError):
            check_frame({"id": "x", "crop": [0, 0, 960, 540], "crop_to": [0, 0, 640, 360]}, (1280, 720))


class Variety(unittest.TestCase):
    def full(self, **kw):
        shots = arc([
            shot(i, location=["house", "cave"][i % 2], move=["slash", "fire"][i % 2], stage=1 + i // 5)
            for i in range(1, 12)
        ])
        return plan(shots, inventory={"location": ["house", "cave"], "move": ["slash", "fire"]}, **kw)

    def test_a_varied_fast_cut_passes(self):
        report, failures = plan_report(self.full())
        self.assertEqual(failures, [])
        self.assertEqual(report["shots"], 14)

    def test_an_unshown_location_fails(self):
        p = self.full()
        p["inventory"]["location"].append("summit")
        _, failures = plan_report(p)
        self.assertTrue(any("summit" in f for f in failures))

    def test_few_long_snippets_fail_like_blobs_round_3(self):
        shots = [shot(i, beats=7) for i in range(4)]
        _, failures = plan_report(plan(shots))
        self.assertTrue(any("4 shots" in f for f in failures))
        self.assertTrue(any("average shot" in f for f in failures))

    def test_one_long_shot_fails(self):
        _, failures = plan_report(self.full_with_long())
        self.assertTrue(any("shot s1 runs 5.00 s" in f for f in failures))

    def full_with_long(self):
        p = self.full()
        p["shots"][2]["beats"] = 10
        p["music"][0]["beats"] += 8
        return p

    def test_a_trailer_without_action_fails(self):
        shots = arc([shot(i, kind="world", stage=i) for i in range(1, 12)])
        _, failures = plan_report(plan(shots))
        self.assertTrue(any("action is" in f for f in failures))


class Arc(unittest.TestCase):
    """Kevin, 2026-12-17 (preference trailer-arc): premise over the intro's story scenes, the key moment, stages rising
    from calm to the hardest, the player's death with a closing line; 1-2 word feature overlays."""

    def failures(self, shots):
        return plan_report(plan(shots))[1]

    def test_the_arc_passes(self):
        shots = arc([shot(1, stage=1, overlay="Power ups"), shot(2, stage=2)])
        self.assertEqual(plan_report(plan(shots, targets={"min_shots": 5}))[1], [])

    def test_the_old_hook_opening_fails(self):
        shots = [shot(0, kind="hook")] + arc([shot(1, stage=1), shot(2, stage=2)])[1:]
        self.assertTrue(any("open on story shots with the premise" in f for f in self.failures(shots)))

    def test_a_story_shot_needs_its_premise_line_and_must_open(self):
        shots = arc([shot(1, stage=1), shot(2, stage=2)])
        del shots[0]["overlay"]
        shots.insert(3, shot("late", kind="story", overlay="Meanwhile"))
        failures = self.failures(shots)
        self.assertTrue(any("shot sp needs its premise line" in f for f in failures))
        self.assertTrue(any("story shots after gameplay" in f for f in failures))

    def test_the_key_moment_follows_the_premise(self):
        shots = arc([shot(1, stage=1), shot(2, stage=2)])
        shots[1]["tags"]["kind"] = "action"
        self.assertTrue(any("follow it with the key moment" in f for f in self.failures(shots)))

    def test_stages_rise_and_never_fall_back(self):
        failures = self.failures(arc([shot(1, stage=1), shot(2, stage=3), shot(3, stage=2)]))
        self.assertTrue(any("stages fall back at s3" in f for f in failures))
        self.assertTrue(any("one stage only" in f for f in self.failures(arc([shot(1, stage=1), shot(2, stage=1)]))))
        self.assertTrue(any("without a stage number: s2" in f for f in self.failures(arc([shot(1, stage=1), shot(2)]))))

    def test_it_ends_on_the_death_and_its_closing_line(self):
        shots = arc([shot(1, stage=1), shot(2, stage=2)])
        shots[-1] = shot("d", kind="death")
        self.assertTrue(any("shot sd needs its closing line" in f for f in self.failures(shots)))
        shots[-1] = shot("d", kind="boss", overlay="The end")
        self.assertTrue(any("end on the player's death" in f for f in self.failures(shots)))

    def test_true_and_false_are_not_stage_numbers(self):
        failures = self.failures(arc([shot(1, stage=False), shot(2, stage=True)]))
        self.assertTrue(any("without a stage number: s1, s2" in f for f in failures))

    def test_a_blank_line_is_no_line(self):
        shots = arc([shot(1, stage=1), shot(2, stage=2)])
        shots[0]["overlay"] = shots[-1]["overlay"] = "  "
        failures = self.failures(shots)
        self.assertTrue(any("shot sp needs its premise line" in f for f in failures))
        self.assertTrue(any("shot sd needs its closing line" in f for f in failures))

    def test_the_overlay_is_drawn_literally_over_the_scaled_picture(self):
        drawn = video_filter({"id": "x"}, 30, (1280, 720), overlay_filter(Path("line.txt"), None))
        self.assertIn("drawtext=textfile='line.txt':expansion=none:", drawn)
        self.assertLess(drawn.index("scale="), drawn.index("drawtext"))
        self.assertNotIn("drawtext", video_filter({"id": "x"}, 30, (1280, 720)))

    def test_overlays_stay_short(self):
        shots = arc([shot(1, stage=1, overlay="So many power ups"), shot(2, stage=2)])
        shots[0]["overlay"] = "Long ago a god of mischief took the house"
        failures = self.failures(shots)
        self.assertTrue(any('overlay "So many power ups" runs over 2 words' in f for f in failures))
        self.assertTrue(any("runs over 6 words" in f and "Long ago" in f for f in failures))


class Video(unittest.TestCase):
    def test_frozen_spans_are_read_from_ffmpeg(self):
        log = "lavfi.freezedetect.freeze_start: 3.5\nlavfi.freezedetect.freeze_duration: 1.2\n"
        self.assertEqual(frozen_spans(log), [(3.5, 1.2)])

    def test_a_cut_must_change_the_picture(self):
        self.assertEqual(cuts_seen([1.0, 2.0], [1.02], 30), 0.5)
        self.assertEqual(cuts_seen([1.0, 2.0], [1.0, 2.05], 30), 1.0)


if __name__ == "__main__":
    unittest.main()
