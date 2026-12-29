"""Layout grouping over a synthetic drop; no private map bytes required."""
import base64
import importlib.util
import io
import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vtt_library as L
import vtt_maps as V


def picture(floor, tint):
    """A floor plan whose walls depend on `floor` and whose colour depends on `tint`."""
    from PIL import Image, ImageDraw
    image = Image.new("RGB", (400, 400), tint)
    draw = ImageDraw.Draw(image)
    for n in range(4):
        x, y = (floor * 97 + n * 83) % 300, (floor * 53 + n * 131) % 300
        draw.rectangle((x, y, x + 90, y + 60), outline="black", width=6)
    stream = io.BytesIO()
    image.save(stream, "PNG")
    return stream.getvalue()


def uvtt(floor, tint, walls=20):
    return json.dumps({"format": 0.3, "resolution": {"map_size": {"x": 10, "y": 10}, "pixels_per_grid": 40},
                       "line_of_sight": [[{"x": (floor * 7 + n * 3) % 10, "y": n / 2} for n in range(walls)]],
                       "portals": [], "lights": [], "image": base64.b64encode(picture(floor, tint)).decode()}).encode()


@unittest.skipUnless(importlib.util.find_spec("PIL") and importlib.util.find_spec("numpy"), "image worker dependencies")
class LibraryTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        old = V.ASSETS, V.COLL
        self.addCleanup(lambda: (setattr(V, "ASSETS", old[0]), setattr(V, "COLL", old[1])))
        V.ASSETS = Path(temp.name)
        V.COLL = V.ASSETS / "inspiration/vtt-maps/v1"

    def records(self, drop):
        import hashlib
        root = V.ASSETS / "inbox/quarantine/a"
        files = []
        for path, data in drop.items():
            target = root / "files" / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            files.append({"drive_id": path, "path": path, "size": len(data), "downloaded": True, "name": target.name,
                          "md5": hashlib.md5(data, usedforsecurity=False).hexdigest()})
        (root / "manifest.json").write_text(json.dumps({"schema": "ogm-drive-drop/1", "name": "Maps", "revision": 0, "files": files}))
        found = L.newest_files(V.ASSETS / "inbox")
        self.assertEqual(L.scan(found), [])
        self.assertEqual(L.build(found)["problems"], [])
        return V.load_records()

    def test_floors_are_layouts_and_times_of_day_are_variations(self):
        """One look is taken per layout, so a cellar must not hide behind the roof, nor night cost a second look."""
        records = self.records({
            "Maps/Tower/Tower - Cellar Day [Roll20].uvtt": uvtt(1, "white"),
            "Maps/Tower/Tower - Cellar Night [Roll20].uvtt": uvtt(1, "navy"),
            "Maps/Tower/Tower - Roof Day [Roll20].uvtt": uvtt(2, "white"),
            "Maps/Tower/Tower - Roof Night [Roll20].uvtt": uvtt(2, "navy")})
        self.assertEqual(sorted(records), ["tower-cellar", "tower-roof"])
        self.assertEqual([v["look"] for v in records["tower-cellar"]["variations"]], ["Cellar Day", "Cellar Night"])
        self.assertEqual({r["site"] for r in records.values()}, {"tower"})

    def test_floors_without_walls_are_told_apart_by_their_drawing(self):
        records = self.records({
            "Maps/Ship/Ship - Hull Day [Roll20].uvtt": uvtt(1, "white", walls=0),
            "Maps/Ship/Ship - Hull Night [Roll20].uvtt": uvtt(1, "navy", walls=0),
            "Maps/Ship/Ship - Bridge Day [Roll20].uvtt": uvtt(3, "white", walls=0)})
        self.assertEqual(sorted(len(r["variations"]) for r in records.values()), [1, 2])

    def test_interior_and_exterior_are_apart_even_with_the_same_walls(self):
        records = self.records({
            "Maps/Ship/Ship - Interior Red [Roll20].uvtt": uvtt(1, "red"),
            "Maps/Ship/Ship - Interior Blue [Roll20].uvtt": uvtt(1, "blue"),
            "Maps/Ship/Ship - Exterior Red [Roll20].uvtt": uvtt(1, "red")})
        self.assertEqual(sorted(records), ["ship-exterior-red", "ship-interior"])

    def test_scene_animation_is_listed_with_the_place_but_is_no_map(self):
        """A side view tagged as a floor plan would answer searches for layouts it does not have."""
        def clip(name, size):
            return {"path": f"Maps/Bay/{name}.mp4", "drive_id": name, "md5": name, "size": 1, "kind": "video", "name": None}
        place = {"title": "Bay", "folder": "Bay", "files": [clip("Bay Storm", 1), clip("Bay Calm", 1)]}
        shot = {"preview": "p.jpg", "width_px": 400, "height_px": 400, "edges": [0] * 576}
        facts = {"Bay Storm": {"video": {"width_px": 1920, "height_px": 1080, "seconds": 30.0}, "picture": shot},
                 "Bay Calm": {"video": {"width_px": 1400, "height_px": 1400, "seconds": 30.0}, "picture": shot}}
        records, listed, _ = L.build_place("bay", place, facts)
        self.assertEqual([v["look"] for r in records for v in r["variations"]], ["Calm"])
        self.assertEqual([(e["file"], e["kind"]) for e in listed["extras"]], [("Maps/Bay/Bay Storm.mp4", "scene")])

    def test_all_copies_of_one_look_are_one_variation_read_without_unpacking(self):
        def pack(prefix, *looks):
            stream = io.BytesIO()
            with zipfile.ZipFile(stream, "w") as archive:
                for name, tint in looks:
                    archive.writestr(f"{prefix}_BellringersYard_{name}.png", picture(1, tint))
            return stream.getvalue()
        records = self.records({
            "Maps/Yard/Bellringer's Yard - Original Day [Roll20].uvtt": uvtt(1, "white"),
            "Maps/Yard/Bellringer's Yard - Original Day [OBR].uvtt": uvtt(1, "white"),
            "Maps/Yard/Bellringer's Yard [10x10] (Gridless).zip": pack("GL", ("Original_Day", "white"), ("Winter", "grey")),
            "Maps/Yard/Bellringer's Yard [10x10] (Gridded).zip": pack("G", ("Original_Day", "white")),
            "Maps/Yard/metadata.json": json.dumps({"title": "Bellringer's Yard", "site_tags": ["bells"]}).encode()})
        self.assertEqual(list(records), ["bellringers-yard"])
        record = records["bellringers-yard"]
        self.assertEqual([(v["look"], len(v["files"])) for v in record["variations"]], [("Original Day", 4), ("Winter", 1)])
        self.assertEqual((record["cells"], record["place_tags"]), ([10, 10], ["bells"]))
        self.assertFalse((V.COLL / "extracted").exists())
        self.assertTrue(all(V.safe_preview(V.ASSETS, v["preview"]).is_file() for v in record["variations"]))

    def test_unreadable_file_does_not_stop_the_others(self):
        good, bad = "Maps/A/A - Original [Roll20].uvtt", "Maps/B/B - Original [Roll20].uvtt"
        with self.assertRaises(AssertionError):
            self.records({good: uvtt(1, "white"), bad: b"not json"})
        L.build(L.newest_files(V.ASSETS / "inbox"))
        self.assertEqual(list(V.load_records()), ["a"])


if __name__ == "__main__":
    unittest.main()
