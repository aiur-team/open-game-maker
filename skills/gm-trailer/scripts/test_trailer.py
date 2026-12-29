"""Kevin, 2026-11-21: every trailer must be exciting and dynamic and show the game's full variety. These tests pin the
rules that make the scripts enforce that, without needing ffmpeg."""
import contextlib
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from assemble import CutError, check_frame, overlay_filter, timeline, video_filter  # noqa: E402
import assemble  # noqa: E402
from selfcheck import cuts_seen, frozen_spans, plan_report, video_report  # noqa: E402
from trailer_music import music_segments  # noqa: E402


def shot(i, beats=2, kind="action", overlay=None, **tags):
    out = {"id": f"s{i}", "src": "takes/x", "beats": beats, "purpose": f"idea {i}",
           "tags": {"kind": kind, **tags}}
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


class NoRepeats(unittest.TestCase):
    """Kevin, 2026-12-29: a trailer full of the same combo and the same nuke said less than one with a purpose per shot."""

    def failures(self, *middle, **extra):
        return plan_report({**plan(arc(list(middle))), **extra})[1]

    def test_a_shot_without_a_purpose_of_its_own_fails(self):
        a, b = shot(1, stage=1), shot(2, stage=2)
        self.assertFalse([f for f in self.failures(a, b) if "purpose" in f])
        self.assertTrue(any("s2 has no purpose" in f for f in self.failures(a, {**b, "purpose": " "})))
        self.assertTrue(any("s1 and s2 have the same purpose" in f
                            for f in self.failures(a, {**b, "purpose": "Idea  1"})))

    def test_an_attack_effect_shows_once(self):
        a, b = shot(1, stage=1, effect="thunderstorm"), shot(2, stage=2, effect=["meteor", "thunderstorm"])
        self.assertTrue(any("effect thunderstorm is in shots s1 and s2" in f for f in self.failures(a, b, once=["effect"])))
        b = shot(2, stage=2, effect="meteor")
        self.assertFalse([f for f in self.failures(a, b, once=["effect"]) if "effect" in f])

    def test_a_once_tag_nobody_carries_is_a_typo_not_a_pass(self):
        self.assertTrue(any("once lists efect" in f for f in self.failures(shot(1, stage=1), shot(2, stage=2), once=["efect"])))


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


@contextlib.contextmanager
def mocked_assembly(**extra):
    """Run assemble() with every ffmpeg call and finished-file step stubbed; yields (run mock, output path)."""
    with tempfile.TemporaryDirectory() as tmp, contextlib.ExitStack() as stack:
        run = stack.enter_context(patch.object(assemble, "run"))
        for name in ("render_bed", "check_music_duration", "name_songs"):
            stack.enter_context(patch.object(assemble, name))
        stack.enter_context(patch.object(assemble, "probe_media", return_value=(False, 1.0)))
        for name in ("music_record", "frame_record"):
            stack.enter_context(patch.object(assemble, name, return_value={}))
        stack.enter_context(patch.object(assemble.Path, "replace"))
        mocks = {name: stack.enter_context(patch.object(assemble, name, **kw)) for name, kw in extra.items()}
        yield run, Path(tmp) / "trailer-test.mp4", mocks


class Transitions(unittest.TestCase):
    def test_dissolves_keep_the_beat_grid_and_request_outgoing_handles(self):
        p = plan([shot(0, 4), {**shot(1, 4), "transition_frames": 9}, shot(2, 4)])
        frames = assemble.frame_plan(p, timeline(p), 30)
        self.assertEqual(frames, [
            {"start": 0, "length": 60, "tail": 9, "transition": 0},
            {"start": 60, "length": 60, "tail": 0, "transition": 9},
            {"start": 120, "length": 60, "tail": 0, "transition": 0},
        ])
        graph = assemble.transition_filter(frames, 30)
        self.assertIn("xfade=transition=fade:duration=0.300000:offset=2.000000", graph)
        self.assertIn("concat=n=2:v=1:a=0", graph)

    def test_transition_frames_must_fit_the_incoming_shot(self):
        for value in (-1, 1, 1.5, True, 60, 61):
            with self.subTest(value=value):
                p = plan([shot(0, 4), {**shot(1, 4), "transition_frames": value}])
                with self.assertRaises(CutError):
                    assemble.frame_plan(p, timeline(p), 30)
        p = plan([{**shot(0, 4), "transition_frames": 2}, shot(1, 4)])
        with self.assertRaises(CutError):
            assemble.frame_plan(p, timeline(p), 30)

    def test_short_source_is_rejected_instead_of_truncating_the_edit(self):
        with patch.object(assemble.subprocess, "run") as run:
            run.return_value.returncode = 0
            run.return_value.stdout = '{"streams":[{"nb_read_frames":"68"}]}'
            with self.assertRaisesRegex(CutError, "68.*69"):
                assemble.check_segment_frames(Path("take.mp4"), 69)

    def test_assembler_uses_the_transition_and_keeps_nominal_duration(self):
        p = plan([shot(0, 4), {**shot(1, 4), "transition_frames": 9}])
        with mocked_assembly(check_segment_frames={}) as (run, out, mocks):
            result = assemble.assemble(p, Path("."), out)
        commands = [call.args[0] for call in run.call_args_list]
        transition = next(cmd for cmd in commands if "-filter_complex" in cmd and "[vout]" in cmd)
        self.assertIn("duration=0.300000:offset=2.000000", transition[transition.index("-filter_complex") + 1])
        self.assertEqual([call.args[1] for call in mocks["check_segment_frames"].call_args_list], [69, 60, 120])
        self.assertTrue(transition[-1].endswith("finished.mp4"))
        self.assertIn("2:a", transition)
        self.assertEqual(result["seconds"], 4.0)
        self.assertEqual(result["cuts"], [2.0])

    def test_pan_reaches_its_end_before_the_extra_frames(self):
        p = plan([{**shot(0, 4), "crop": [0, 0, 960, 540], "crop_to": [20, 0, 960, 540]},
                  {**shot(1, 4), "transition_frames": 9}])
        with mocked_assembly(check_segment_frames={}) as (run, out, _):
            assemble.assemble(p, Path("."), out)
        first = run.call_args_list[0].args[0]
        crop = first[first.index("-vf") + 1]
        self.assertTrue(crop.startswith("fps=30,crop="))
        self.assertIn("min(n\\,59)/59", crop)
        self.assertEqual(first[first.index("-frames:v") + 1], "69")

    def test_short_source_stops_before_the_join(self):
        p = plan([shot(0, 4), {**shot(1, 4), "transition_frames": 9}])
        with mocked_assembly(check_segment_frames={"side_effect": CutError("short")}) as (run, out, _):
            with self.assertRaises(CutError):
                assemble.assemble(p, Path("."), out)
        self.assertEqual(run.call_count, 1)

    def test_transitions_do_not_move_cue_delays(self):
        incoming = {**shot(1, 3), "cues": [{"t": 0.25, "file": "cue.wav"}]}
        music = [{"file": "m.wav", "bpm": 137, "beats": 7}]
        graphs = []
        for transition in (0, 9):
            p = plan([shot(0, 4), {**incoming, "transition_frames": transition}], music=music)
            with mocked_assembly(check_segment_frames={}) as (run, out, _):
                assemble.assemble(p, Path("."), out)
            command = next(call.args[0] for call in run.call_args_list if "[aout]" in call.args[0])
            graphs.append(command[command.index("-filter_complex") + 1])
        self.assertEqual(graphs[0], graphs[1])
        self.assertIn(f"adelay={round((53 / 30 + 0.25) * assemble.SAMPLE_RATE)}S", graphs[0])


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

    def test_only_hard_cuts_are_required_in_the_scene_detector(self):
        p = plan([shot(0, 4), {**shot(1, 4), "transition_frames": 9}, shot(2, 4)])
        with patch("selfcheck.subprocess.run") as run:
            run.return_value.returncode = 0
            run.return_value.stderr = "showinfo pts_time:4.0"
            report, failures = video_report(Path("trailer.mp4"), p)
        self.assertEqual(report["cuts_seen"], 1.0)
        self.assertEqual(failures, [])
        with patch("selfcheck.subprocess.run") as run:
            run.return_value.returncode = 0
            run.return_value.stderr = "showinfo pts_time:2.0"
            report, failures = video_report(Path("trailer.mp4"), p)
        self.assertEqual(report["cuts_seen"], 0.0)
        self.assertTrue(any("4.0" in failure for failure in failures))

    def test_dissolve_only_has_no_hard_cut_percentage(self):
        p = plan([shot(0, 4), {**shot(1, 4), "transition_frames": 9}])
        with patch("selfcheck.subprocess.run") as run:
            run.return_value.returncode = 0
            run.return_value.stderr = ""
            report, failures = video_report(Path("trailer.mp4"), p)
        self.assertIsNone(report["cuts_seen"])
        self.assertEqual(report["dissolves_to_inspect"], [2.0])
        self.assertEqual(failures, [])

    def test_selfcheck_rejects_invalid_transitions_before_inspecting(self):
        p = plan([shot(0, 4), {**shot(1, 4), "transition_frames": 1}])
        with self.assertRaises(CutError):
            plan_report(p)
        with patch("selfcheck.subprocess.run") as run:
            with self.assertRaises(CutError):
                video_report(Path("trailer.mp4"), p)
        run.assert_not_called()

    def test_dissolve_inspection_uses_the_encoded_frame_time(self):
        p = plan([shot(0, 4), {**shot(1, 3), "transition_frames": 9}],
                 music=[{"file": "m.wav", "bpm": 137, "beats": 7}])
        with patch("selfcheck.subprocess.run") as run:
            run.return_value.returncode = 0
            run.return_value.stderr = ""
            report, _ = video_report(Path("trailer.mp4"), p)
        self.assertAlmostEqual(report["dissolves_to_inspect"][0], 53 / 30)

    def test_failed_detector_cannot_pass_an_all_dissolve_edit(self):
        p = plan([shot(0, 4), {**shot(1, 4), "transition_frames": 9}])
        with patch("selfcheck.subprocess.run") as run:
            run.return_value.returncode = 1
            run.return_value.stderr = "filter failed"
            with self.assertRaisesRegex(CutError, "filter failed"):
                video_report(Path("trailer.mp4"), p)
        self.assertEqual(run.call_count, 1)

    def test_contact_sheet_samples_after_incoming_dissolve(self):
        p = plan([shot(0, 4), {**shot(1, 4), "transition_frames": 50}])
        with patch("selfcheck.subprocess.run") as run:
            run.return_value.returncode = 0
            run.return_value.stderr = ""
            video_report(Path("trailer.mp4"), p)
        contact_command = run.call_args_list[1].args[0]
        self.assertIn("eq(n\\,115)", contact_command[contact_command.index("-vf") + 1])


if __name__ == "__main__":
    unittest.main()
