"""Render-spec checks and the commands the Executor runs on the PC studio.

Run: python3 -I scripts/assets/test_render_spec.py -v
"""

from __future__ import annotations

import copy
import struct
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import render_spec  # noqa: E402

SPEC = {
    "version": 1,
    "id": "kaykit-dungeon-turntable",
    "pack": "kaykit-dungeon",
    "engine": "blender",
    "scene": "kaykit/dungeon.blend",
    "camera": {"position": [4, -4, 3], "target": [0, 0, 0.8], "lens_mm": 50},
    "resolution": [1920, 1080],
    "frames": {"start": 1, "end": 100, "fps": 30},
    "render": {"engine": "CYCLES", "samples": 128},
    "chunk": 40,
}


def spec(**changes) -> dict:
    out = copy.deepcopy(SPEC)
    out.update(changes)
    return out


class CheckTest(unittest.TestCase):
    def test_a_complete_blender_spec_passes(self) -> None:
        self.assertEqual(render_spec.check(spec()), [])

    def test_paths_must_stay_inside_the_render_root(self) -> None:
        for scene in ("/home/everdred/x.blend", "../secrets.blend", ""):
            self.assertTrue(any("scene must be" in f for f in render_spec.check(spec(scene=scene))), scene)

    def test_a_camera_needs_exactly_one_projection(self) -> None:
        both = spec(camera={"position": [0, 0, 1], "target": [0, 0, 0], "lens_mm": 50, "ortho_scale": 4})
        self.assertTrue(any("exactly one" in f for f in render_spec.check(both)))
        self.assertTrue(any("camera needs position" in f for f in render_spec.check(spec(camera={}))))

    def test_bad_frames_resolution_and_engine_fail(self) -> None:
        failures = render_spec.check(
            spec(frames={"start": 10, "end": 1, "fps": 30}, resolution=[1920.5, 1080], render={"engine": "EEVEE"})
        )
        self.assertEqual(len(failures), 3, failures)
    def test_unity_and_unreal_specs_need_their_entry_points(self) -> None:
        unity = spec(engine="unity", camera=None, render=None)
        self.assertTrue(any("Class.Method" in f for f in render_spec.check(unity)))
        self.assertTrue(any("needs editor" in f for f in render_spec.check(unity)))
        unreal = spec(engine="unreal", editor="ue/Engine/Binaries/Linux/UnrealEditor-Cmd", sequence="/Game/Seq")
        self.assertEqual(len(render_spec.check(unreal)), 1)
        self.assertIn("needs config", render_spec.check(unreal)[0])

    def test_editor_arguments_cannot_smuggle_in_flags(self) -> None:
        editor = "ue/Engine/Binaries/Linux/UnrealEditor-Cmd"
        for bad in ('/Game/Seq" -ExecCmds=quit', "/Game/Seq -nullrhi", "/Game/Seq'x"):
            unreal = spec(engine="unreal", editor=editor, sequence=bad, config="/Game/Config")
            self.assertTrue(any("needs sequence" in f for f in render_spec.check(unreal)), bad)
        unity = spec(engine="unity", editor="unity/Editor/Unity", method="Studio.Render -quit")
        self.assertTrue(any("Class.Method" in f for f in render_spec.check(unity)))
        good = spec(engine="unity", editor="unity/Editor/Unity", method="Ogm.Studio.Render.Run")
        self.assertEqual(render_spec.check(good), [])


class PlanTest(unittest.TestCase):
    def test_blender_frames_are_split_into_chunks(self) -> None:
        self.assertEqual(render_spec.chunks(spec()), [(1, 40), (41, 80), (81, 100)])
        self.assertEqual(render_spec.chunks(spec(engine="unity")), [(1, 100)])

    def test_every_chunk_runs_through_the_gpu_guard(self) -> None:
        job = render_spec.remote_paths(spec())["job"]
        jobs = [step for *_, step in render_spec.chunk_steps(spec(), "pc")]
        self.assertEqual(len(jobs), 3)
        self.assertIn("ConnectTimeout=15", jobs[0])
        self.assertIn("blender -b ogm-render/kaykit/dungeon.blend --python-exit-code 1 --python", jobs[0][-1])
        self.assertTrue(jobs[0][-1].endswith(f"{job}/spec.json {job}/frames 1 40"))
        setup = render_spec.setup_steps(spec(), "turntable.json", "pc")
        self.assertEqual(setup[1][-2:], ["turntable.json", f"pc:{job}/spec.json"])
        self.assertEqual(setup[2][-2:], [str(render_spec.BLENDER_JOB), f"pc:{job}/render_spec_blender.py"])

    def test_an_edited_spec_renders_into_a_new_job_folder(self) -> None:
        first = render_spec.remote_paths(spec())["job"]
        self.assertTrue(first.startswith("ogm-render/jobs/kaykit-dungeon-turntable-"))
        self.assertEqual(first, render_spec.remote_paths(spec())["job"])
        moved = spec(camera={"position": [5, -4, 3], "target": [0, 0, 0.8], "lens_mm": 50})
        self.assertNotEqual(first, render_spec.remote_paths(moved)["job"])

    def test_scene_paths_are_shell_quoted(self) -> None:
        command = render_spec.job_command(spec(scene="My Pack/scene; rm -rf x.blend"), 1, 1)
        self.assertIn("'ogm-render/My Pack/scene; rm -rf x.blend'", command)


def png(width: int, height: int, complete: bool = True) -> bytes:
    head = b"\x89PNG\r\n\x1a\n" + struct.pack(">I", 13) + b"IHDR" + struct.pack(">II", width, height) + b"\x08\x06\x00\x00\x00"
    return head + b"\x00" * 8 + (b"\x00\x00\x00\x00IEND\xaeB`\x82" if complete else b"")


class ResultTest(unittest.TestCase):
    def test_frames_must_match_the_range_and_resolution(self) -> None:
        small = spec(frames={"start": 1, "end": 3, "fps": 30})
        good = {n: png(1920, 1080) for n in (1, 2, 3)}
        self.assertEqual(render_spec.frame_failures(small, good), [])
        failures = render_spec.frame_failures(small, {1: png(1920, 1080), 2: png(1280, 720), 7: png(1920, 1080)})
        self.assertEqual(len(failures), 3, failures)
        self.assertIn("1 frame(s) missing, first 3", failures)
        self.assertIn("1 frame(s) outside 1-3, first 7", failures)
        self.assertIn("frame 2 is 1280x720, spec asks for 1920x1080", failures)
        truncated = render_spec.frame_failures(small, {**good, 2: png(1920, 1080, complete=False)})
        self.assertEqual(truncated, ["frame 2 is not a complete PNG; delete it on the PC and run again"])

    def test_the_video_must_pass_the_phone_gates_and_match_the_spec(self) -> None:
        stream = {"codec_name": "h264", "pix_fmt": "yuv420p", "width": 1920, "height": 1080}
        faststart = b"....ftyp....moov........mdat"
        self.assertEqual(render_spec.video_failures(stream, 100 / 30, faststart, spec(), 100), [])
        late = b"....ftyp....mdat........moov"
        failures = render_spec.video_failures(
            {**stream, "codec_name": "hevc", "pix_fmt": "yuv444p", "width": 1280}, 1.0, late, spec(), 100
        )
        self.assertEqual(len(failures), 5, failures)
        odd = spec(resolution=[641, 361])
        self.assertEqual(render_spec.video_failures({**stream, "width": 642, "height": 362}, 1.0, faststart, odd, 30), [])


if __name__ == "__main__":
    unittest.main()
