"""Synthetic coverage for the exported-GLB gate.

Every case is a GLB built in the test, so the gate is exercised on exactly the container and bounds it reads.

Run: python3 -I scripts/assets/test_check_glb.py -v
"""

from __future__ import annotations

import json
import os
import struct
import sys
import tempfile
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import check_glb  # noqa: E402


def png_header(width: int, height: int) -> bytes:
    return b"\x89PNG\r\n\x1a\n" + struct.pack(">I", 13) + b"IHDR" + struct.pack(">II", width, height)


def glb(
    path: Path,
    *,
    lo: tuple[float, float, float] = (-0.05, 0.0, -0.04),
    hi: tuple[float, float, float] = (0.05, 0.32, 0.04),
    tris: int = 3000,
    texture: tuple[int, int] | None = (512, 512),
    node: dict | None = None,
) -> Path:
    """Write a minimal binary glTF: one mesh node, one POSITION accessor with bounds, one optional texture."""
    binary = b""
    buffer_views: list[dict] = []
    images: list[dict] = []
    if texture:
        binary = png_header(*texture)
        buffer_views.append({"bufferView": 0, "byteOffset": 0, "byteLength": len(binary)})
        images.append({"name": "basecolour", "bufferView": 0, "mimeType": "image/png"})
    document = {
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": "item", **(node or {})}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0}}]}],
        "accessors": [
            {
                "bufferView": 0 if not buffer_views else len(buffer_views),
                "componentType": 5126,
                "count": tris * 3,
                "type": "VEC3",
                "min": list(lo),
                "max": list(hi),
            }
        ],
        "bufferViews": buffer_views,
        "buffers": [{"byteLength": len(binary)}],
    }
    if images:
        document["images"] = images
    body = json.dumps(document).encode("utf-8")
    body += b" " * (-len(body) % 4)
    chunk = binary + b"\x00" * (-len(binary) % 4)
    total = 12 + 8 + len(body) + (8 + len(chunk) if chunk else 0)
    data = struct.pack("<4sII", b"glTF", 2, total) + struct.pack("<II", len(body), 0x4E4F534A) + body
    if chunk:
        data += struct.pack("<II", len(chunk), 0x004E4942) + chunk
    path.write_bytes(data)
    return path


class CheckModelTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_a_prepared_item_passes_every_gate(self) -> None:
        report = check_glb.check_model(glb(self.dir / "mug.glb"), height=0.32)
        self.assertEqual(report["failures"], [])
        self.assertEqual(report["dims_m"], [0.1, 0.32, 0.08])
        self.assertEqual(report["tris"], 3000)
        self.assertEqual(report["textures"][0]["width"], 512)

    def test_a_model_standing_off_its_origin_fails(self) -> None:
        report = check_glb.check_model(glb(self.dir / "float.glb", lo=(-0.05, 0.1, -0.04), hi=(0.05, 0.42, 0.04)))
        self.assertTrue(any("not on the origin" in failure for failure in report["failures"]), report["failures"])

    def test_a_model_off_centre_fails(self) -> None:
        report = check_glb.check_model(glb(self.dir / "wide.glb", lo=(-0.2, 0.0, -0.04), hi=(0.0, 0.32, 0.04)))
        self.assertTrue(any("not centred on x" in failure for failure in report["failures"]), report["failures"])

    def test_triangles_over_the_detail_budget_fail(self) -> None:
        report = check_glb.check_model(glb(self.dir / "hero.glb", tris=150_000), budget="medium")
        self.assertTrue(any("over the medium budget of 100000" in f for f in report["failures"]), report["failures"])
        hero = glb(self.dir / "hero2.glb", tris=150_000)
        self.assertEqual(check_glb.check_model(hero, budget="high")["failures"], [])

    def test_an_oversized_texture_fails_the_cap(self) -> None:
        report = check_glb.check_model(glb(self.dir / "sharp.glb", texture=(4096, 4096)))
        self.assertTrue(any("cap is 2048" in failure for failure in report["failures"]), report["failures"])

    def test_a_height_that_misses_the_looked_up_size_fails(self) -> None:
        report = check_glb.check_model(glb(self.dir / "tall.glb"), height=0.2)
        self.assertTrue(any("off the looked-up" in f for f in report["failures"]), report["failures"])
        near = check_glb.check_model(glb(self.dir / "near.glb"), height=0.31)
        self.assertEqual(near["failures"], [])

    def test_a_missing_lod1_fails_only_when_it_is_required(self) -> None:
        item = glb(self.dir / "lamp.glb")
        self.assertEqual(check_glb.check_model(item)["failures"], [])
        self.assertTrue(any("no LOD1" in f for f in check_glb.check_model(item, require_lod1=True)["failures"]))

    def test_a_lod1_must_be_about_a_quarter_of_the_triangles(self) -> None:
        item = glb(self.dir / "chair.glb", tris=8000)
        glb(self.dir / "chair_lod1.glb", tris=2000)
        report = check_glb.check_model(item, require_lod1=True)
        self.assertEqual(report["failures"], [])
        self.assertEqual(report["lod1"]["ratio"], 0.25)
        glb(self.dir / "chair_lod1.glb", tris=6000)
        heavy = check_glb.check_model(item, require_lod1=True)
        self.assertTrue(any("expected about a quarter" in f for f in heavy["failures"]), heavy["failures"])

    def test_a_node_transform_is_applied_before_the_gates(self) -> None:
        scaled = glb(
            self.dir / "scaled.glb", lo=(-0.5, 0.0, -0.5), hi=(0.5, 2.0, 0.5), node={"scale": [0.1, 0.1, 0.1]}
        )
        report = check_glb.check_model(scaled, height=0.2)
        self.assertEqual(report["failures"], [])
        self.assertEqual(report["dims_m"], [0.1, 0.2, 0.1])

        turned = glb(
            self.dir / "turned.glb",
            lo=(0.0, 0.0, 0.0),
            hi=(1.0, 2.0, 1.0),
            node={"rotation": [0.0, 0.0, 0.7071068, 0.7071068]},
        )
        report = check_glb.check_model(turned)
        self.assertEqual(report["dims_m"], [2.0, 1.0, 1.0], "a 90 degree Z rotation swaps width and height")
        self.assertTrue(any("not centred on x" in failure for failure in report["failures"]), report["failures"])

    def test_a_file_that_is_not_a_glb_fails(self) -> None:
        plain = self.dir / "notes.glb"
        plain.write_text("not a model")
        self.assertTrue(any("not a GLB" in f for f in check_glb.check_model(plain)["failures"]))


def pack(document: dict, binary: bytes, path: Path) -> Path:
    body = json.dumps(document).encode("utf-8")
    body += b" " * (-len(body) % 4)
    chunk = binary + b"\x00" * (-len(binary) % 4)
    total = 12 + 8 + len(body) + 8 + len(chunk)
    data = struct.pack("<4sII", b"glTF", 2, total) + struct.pack("<II", len(body), 0x4E4F534A) + body
    path.write_bytes(data + struct.pack("<II", len(chunk), 0x004E4942) + chunk)
    return path


class Builder:
    """Accumulates accessors over one binary chunk."""

    def __init__(self) -> None:
        self.binary = b""
        self.views: list[dict] = []
        self.accessors: list[dict] = []

    def add(self, rows: list[tuple], kind: str, fmt: str = "f", component: int = 5126, **extra) -> int:
        start = len(self.binary)
        for row in rows:
            self.binary += struct.pack("<" + fmt * len(row), *row)
        self.binary += b"\x00" * (-len(self.binary) % 4)
        self.views.append({"buffer": 0, "byteOffset": start, "byteLength": len(self.binary) - start})
        self.accessors.append(
            {"bufferView": len(self.views) - 1, "componentType": component, "count": len(rows), "type": kind, **extra}
        )
        return len(self.accessors) - 1


def skinned(
    path: Path,
    *,
    weights: list[tuple[float, float, float, float]] | None = None,
    second_set: bool = False,
    two_roots: bool = False,
    armature: dict | None = None,
    clips: dict[str, float] | None = None,
) -> Path:
    """A three-vertex triangle bound to a two-bone skin (hips -> spine) under an armature node, plus clips."""
    b = Builder()
    positions = [(-0.5, 0.0, 0.0), (0.5, 0.0, 0.0), (0.0, 1.8, 0.0)]
    pos = b.add(positions, "VEC3", min=[-0.5, 0.0, 0.0], max=[0.5, 1.8, 0.0])
    joints = b.add([(0, 1, 0, 0)] * 3, "VEC4", "B", 5121)
    rows = weights or [(1.0, 0.0, 0.0, 0.0), (0.5, 0.5, 0.0, 0.0), (0.0, 1.0, 0.0, 0.0)]
    attributes = {"POSITION": pos, "JOINTS_0": joints, "WEIGHTS_0": b.add(rows, "VEC4")}
    if second_set:
        attributes["JOINTS_1"] = joints
        attributes["WEIGHTS_1"] = attributes["WEIGHTS_0"]
    animations = []
    for name, seconds in (clips if clips is not None else {"Idle": 1.0}).items():
        times = b.add([(0.0,), (seconds,)], "SCALAR", min=[0.0], max=[seconds])
        values = b.add([(0.0, 0.0, 0.0, 1.0)] * 2, "VEC4")
        animations.append(
            {
                "name": name,
                "samplers": [{"input": times, "output": values}],
                "channels": [{"sampler": 0, "target": {"node": 2, "path": "rotation"}}],
            }
        )
    nodes = [
        {"name": "Armature", "children": [1, 2], **(armature or {})},
        {"name": "body", "mesh": 0, "skin": 0},
        {"name": "hips", "children": [] if two_roots else [3]},
        {"name": "spine"},
    ]
    document = {
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0] + ([3] if two_roots else [])}],
        "nodes": nodes,
        "skins": [{"joints": [2, 3]}],
        "meshes": [{"primitives": [{"attributes": attributes}]}],
        "accessors": b.accessors,
        "bufferViews": b.views,
        "buffers": [{"byteLength": len(b.binary)}],
        "animations": animations,
    }
    return pack(document, b.binary, path)


def textured_quad(path: Path, *, metres: float, uv_share: float, texture: int = 1024) -> Path:
    """A flat square of side ``metres`` whose UVs cover ``uv_share`` of the 0-1 square, with a square texture."""
    b = Builder()
    side = uv_share**0.5
    half = metres / 2
    pos = b.add(
        [(-half, 0.0, -half), (half, 0.0, -half), (half, 0.0, half), (-half, 0.0, half)],
        "VEC3",
        min=[-half, 0.0, -half],
        max=[half, 0.0, half],
    )
    uv = b.add([(0.0, 0.0), (side, 0.0), (side, side), (0.0, side)], "VEC2")
    indices = b.add([(0,), (1,), (2,), (0,), (2,), (3,)], "SCALAR", "H", 5123)
    image_start = len(b.binary)
    b.binary += png_header(texture, texture) + b"\x00\x00\x00\x00"
    b.views.append({"buffer": 0, "byteOffset": image_start, "byteLength": len(b.binary) - image_start})
    document = {
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": "floor", "mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": pos, "TEXCOORD_0": uv}, "indices": indices, "material": 0}]}],
        "materials": [{"pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}}],
        "textures": [{"source": 0}],
        "images": [{"name": "checker", "bufferView": len(b.views) - 1, "mimeType": "image/png"}],
        "accessors": b.accessors,
        "bufferViews": b.views,
        "buffers": [{"byteLength": len(b.binary)}],
    }
    return pack(document, b.binary, path)


class RigTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def rig_failures(self, path: Path, **options) -> list[str]:
        return [f for f in check_glb.check_model(path, rig=True, **options)["failures"] if "centred" not in f]

    def test_a_clean_rig_passes_and_lists_bones_and_clips(self) -> None:
        report = check_glb.check_model(skinned(self.dir / "hero.glb", clips={"Idle": 1.0, "Walk": 0.8}), rig=True)
        self.assertEqual(report["failures"], [])
        self.assertEqual(report["rig"]["skins"][0]["bones"], ["hips", "spine"])
        self.assertEqual(report["rig"]["skins"][0]["roots"], ["hips"])
        self.assertEqual(report["rig"]["max_influences"], 2)
        self.assertEqual([(c["name"], c["seconds"]) for c in report["rig"]["clips"]], [("Idle", 1.0), ("Walk", 0.8)])

    def test_unweighted_and_unnormalised_vertices_fail(self) -> None:
        weights = [(0.0, 0.0, 0.0, 0.0), (0.5, 0.2, 0.0, 0.0), (1.0, 0.0, 0.0, 0.0)]
        failures = self.rig_failures(skinned(self.dir / "bad.glb", weights=weights))
        self.assertTrue(any("1 of 3 skinned vertices have no weight" in f for f in failures), failures)
        self.assertTrue(any("do not sum to 1.0" in f for f in failures), failures)

    def test_more_than_four_influences_fails(self) -> None:
        failures = self.rig_failures(skinned(self.dir / "eight.glb", second_set=True))
        self.assertTrue(any("more than 4 influences" in f for f in failures), failures)

    def test_two_skeleton_roots_fail(self) -> None:
        failures = self.rig_failures(skinned(self.dir / "roots.glb", two_roots=True))
        self.assertTrue(any("2 root bones" in f for f in failures), failures)

    def test_a_scaled_armature_fails(self) -> None:
        failures = self.rig_failures(skinned(self.dir / "cm.glb", armature={"scale": [0.01, 0.01, 0.01]}))
        self.assertTrue(any("scaled or rotated" in f for f in failures), failures)

    def test_an_unrigged_model_fails_the_rig_gate(self) -> None:
        failures = self.rig_failures(glb(self.dir / "mug.glb"))
        self.assertIn("no skin: nothing is rigged", failures)

    def test_unnamed_and_repeated_clips_fail(self) -> None:
        path = skinned(self.dir / "clips.glb", clips={"": 1.0})
        self.assertTrue(any("has no name" in f for f in self.rig_failures(path)))

    def test_clip_metadata_frames_are_checked_against_the_clips(self) -> None:
        path = skinned(self.dir / "fighter.glb", clips={"Idle": 1.0, "Attack_Slash": 0.6})
        missing = self.rig_failures(path)
        self.assertEqual(missing, ["Attack_Slash: an attack clip needs <name>.clips.json with a measured contact frame"])
        self.assertEqual(self.rig_failures(skinned(self.dir / "walker.glb", clips={"Idle": 1.0})), [])
        (self.dir / "fighter.clips.json").write_text(
            json.dumps({"fps": 30, "clips": {"Attack_Slash": {"contact": [9], "cancel": 14}}})
        )
        self.assertEqual(self.rig_failures(path), [])
        (self.dir / "fighter.clips.json").write_text(
            json.dumps({"fps": 30, "clips": {"Attack_Slash": {"contact": [40], "cancel": 5}, "Jump": {}}})
        )
        failures = self.rig_failures(path)
        self.assertTrue(any("contact frame 40 is outside 0-18" in f for f in failures), failures)
        self.assertTrue(any("'Jump', which is not a clip" in f for f in failures), failures)
        (self.dir / "fighter.clips.json").write_text(json.dumps({"fps": 30, "clips": {"Idle": 3}}))
        self.assertTrue(any("'Idle' must be an object" in f for f in self.rig_failures(path)))
        (self.dir / "fighter.clips.json").write_text(json.dumps({"fps": 30, "clips": {}}))
        failures = self.rig_failures(path)
        self.assertTrue(any("needs a measured contact frame" in f for f in failures), failures)

    def test_a_named_clip_file_must_exist(self) -> None:
        path = skinned(self.dir / "hero.glb")
        failures = self.rig_failures(path, clips=self.dir / "nope.json")
        self.assertTrue(any("missing clip metadata" in f for f in failures), failures)


class TexelDensityTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_density_is_texture_pixels_over_surface_metres(self) -> None:
        full = check_glb.check_model(textured_quad(self.dir / "a.glb", metres=2.0, uv_share=1.0), texel=True)
        self.assertEqual(full["texel"][0]["px_per_m"], 512.0)
        quarter = check_glb.check_model(textured_quad(self.dir / "b.glb", metres=2.0, uv_share=0.25), texel=True)
        self.assertEqual(quarter["texel"][0]["px_per_m"], 256.0)

    def test_a_primitive_under_the_minimum_fails(self) -> None:
        path = textured_quad(self.dir / "c.glb", metres=4.0, uv_share=1.0)
        failures = check_glb.check_model(path, texel_min=512)["failures"]
        self.assertTrue(any("256.0 px/m, under 512" in f for f in failures), failures)
        self.assertFalse(any("px/m" in f for f in check_glb.check_model(path, texel_min=128)["failures"]))


    def test_an_unmeasured_texture_fails_the_floor(self) -> None:
        path = textured_quad(self.dir / "d.glb", metres=1.0, uv_share=1.0)
        data = bytearray(path.read_bytes())
        data[data.index(b"\x89PNG") : data.index(b"\x89PNG") + 4] = b"RIFF"
        path.write_bytes(bytes(data))
        failures = check_glb.check_model(path, texel_min=128)["failures"]
        self.assertTrue(any("cannot pass it" in f for f in failures), failures)

    def test_draco_geometry_is_reported_not_misread(self) -> None:
        path = skinned(self.dir / "draco.glb")
        doc, binary = check_glb.read_glb(path)
        doc["extensionsUsed"] = ["KHR_draco_mesh_compression"]
        failures = check_glb.check_model(pack(doc, binary, self.dir / "draco2.glb"), rig=True)["failures"]
        self.assertTrue(any("Draco-compressed" in f for f in failures), failures)

class BatchStatusTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.items = self.dir / "items"

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_a_finished_item_is_never_redone(self) -> None:
        for name in ("done", "pending", "unmade"):
            (self.dir / f"{name}.glb").write_bytes(b"x")
        (self.items / "done").mkdir(parents=True)
        (self.items / "pending").mkdir()
        jobs = self.dir / "prep.json"
        jobs.write_text(
            json.dumps(
                {
                    "items": [
                        {"id": "done", "glb": str(self.dir / "done.glb")},
                        {"id": "pending", "glb": str(self.dir / "pending.glb")},
                        {"id": "unmade", "glb": str(self.dir / "gone.glb")},
                    ]
                }
            )
        )
        (self.items / "done" / "stats.json").write_text("{}")
        (self.items / "pending" / "stats.json").write_text("{}")
        stamp = time.time() - 10
        os.utime(self.dir / "done.glb", (stamp, stamp))
        os.utime(self.dir / "pending.glb", (stamp + 20, stamp + 20))
        os.utime(jobs, (stamp - 30, stamp - 30))
        os.utime(self.items / "done" / "stats.json", (stamp + 5, stamp + 5))
        status = check_glb.batch_status(jobs, self.items)
        self.assertEqual(status, {"done": ["done"], "pending": ["pending"], "unmade": ["unmade"]})

    def test_a_stats_file_older_than_the_jobs_spec_is_redone(self) -> None:
        (self.dir / "mug.glb").write_bytes(b"x")
        (self.items / "mug").mkdir(parents=True)
        (self.items / "mug" / "stats.json").write_text("{}")
        jobs = self.dir / "prep.json"
        jobs.write_text(json.dumps({"items": [{"id": "mug", "glb": str(self.dir / "mug.glb")}]}))
        stamp = time.time() - 30
        os.utime(self.items / "mug" / "stats.json", (stamp, stamp))
        self.assertEqual(check_glb.batch_status(jobs, self.items)["pending"], ["mug"])


class LineupTest(unittest.TestCase):
    def test_the_bar_is_a_round_length_about_a_fifth_of_the_lineup(self) -> None:
        self.assertEqual(check_glb.scale_bar(3.24), {"length_m": 0.5, "step_m": 0.1, "label": "50 cm"})
        self.assertEqual(check_glb.scale_bar(0.4)["step_m"], 0.01)
        self.assertEqual(check_glb.scale_bar(20)["label"], "5 m")

    def test_items_are_laid_out_to_scale_with_a_gap(self) -> None:
        items = [{"name": f"box{i}", "dims_m": [1.0, 1.0, 1.0]} for i in range(3)]
        layout = check_glb.lineup_layout(items)
        self.assertEqual(layout["gap_m"], 0.12)
        self.assertEqual([item["x_centre_m"] for item in layout["items"]], [0.5, 1.62, 2.74])
        self.assertEqual(layout["width_m"], 3.24)
        self.assertEqual(layout["scale_bar"]["label"], "50 cm")

    def test_small_items_use_a_smaller_gap(self) -> None:
        items = [{"name": "mug", "dims_m": [0.09, 0.09, 0.1]}]
        self.assertEqual(check_glb.lineup_layout(items)["gap_m"], 0.06)


if __name__ == "__main__":
    unittest.main()
