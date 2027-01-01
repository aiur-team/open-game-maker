"""The backfill's planning, retries and card edits. Standard library only: the pictures are test_catalogue_stills.py's."""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from subprocess import CompletedProcess
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import catalogue_previews as previews  # noqa: E402
from catalogue_previews import Asset  # noqa: E402

NOW = "2026-12-21T12:00:00-08:00"


def asset(key, source, kind="model"):
    return Asset(f"t1:demo/{key}@v1", kind, "demo", f"packs/demo/v1/extracted/{source}")


class Library(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def write(self, path, content="drawn"):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        return target


class Planning(Library):
    def test_formats_of_one_model_share_a_drawing_and_the_glb_goes_first(self):
        twins = [asset("file-1", "FBX/Props/Rock.fbx"), asset("file-2", ".ogm-unity-glb/Props/Rock.glb"), asset("file-3", "OBJ/Props/Rock.obj")]
        drawings = previews.plan([*twins, asset("file-4", "FBX/Props/Tree.fbx")])
        self.assertEqual([len(d.assets) for d in drawings], [3, 1])
        self.assertEqual([a.suffix for a in drawings[0].models], [".glb", ".fbx", ".obj"])

    def test_a_font_cannot_take_the_picture_of_a_model_with_its_name(self):
        with self.assertRaisesRegex(ValueError, "would share"):
            previews.plan([asset("file-1", "Rock.fbx"), asset("rock", "Fonts/Rock.ttf", "font")])


class Order(Library):
    def test_packs_our_games_use_come_first_and_those_no_game_may_use_last(self):
        for pack, uses in {"a-closed": ["vision-input"], "b-open": ["in-game"], "c-ours": ["in-game"]}.items():
            self.write(f"packs/{pack}/collection.card.json", json.dumps({"rights": {"uses": uses}}))
        self.write("index/used-in.json", json.dumps({"games": {"demo": {"assets": {"t1:c-ours/rock@1": []}}}}))
        self.assertEqual(previews.pack_order(self.root, {"a-closed", "b-open", "c-ours"}), ["c-ours", "b-open", "a-closed"])

    def test_the_guard_stops_the_run_before_a_batch_starts(self):
        drawings = previews.plan([asset("file-1", "Rock.fbx")])
        with mock.patch.object(previews, "render_batch") as render, self.assertRaises(previews.Stopped):
            previews.draw_models(self.root, drawings, 1, "exit 1")
        render.assert_not_called()


class Drawing(Library):
    def draw(self, broken=()):
        """Draw a rock that comes as glb and fbx; `broken` formats fail. Returns (failures, formats tried)."""
        tried = []

        def render(root, batch):
            errors = {}
            for drawing, source in batch:
                tried.append(source.suffix)
                if source.suffix in broken:
                    errors[drawing.output] = f"cannot read {source.suffix}"
                else:
                    self.write(drawing.output)
            return errors

        drawings = previews.plan([asset("file-1", "Rock.fbx"), asset("file-2", "Rock.glb")])
        with mock.patch.object(previews, "render_batch", render):
            return previews.draw_models(self.root, drawings, 1), tried

    def test_the_next_format_is_tried_only_when_one_cannot_be_drawn(self):
        self.assertEqual(self.draw(), ({}, [".glb"]))

    def test_a_model_with_one_readable_format_is_not_a_failure(self):
        self.assertEqual(self.draw(broken=(".glb",)), ({}, [".glb", ".fbx"]))

    def test_a_model_no_format_can_draw_is_reported(self):
        failed, _ = self.draw(broken=(".glb", ".fbx"))
        self.assertEqual(failed, {"packs/demo/thumbnails/rock.png": "cannot read .fbx"})

    def test_an_interrupted_run_keeps_what_it_drew(self):
        self.write("packs/demo/thumbnails/rock.png")
        self.assertEqual(self.draw(broken=(".glb", ".fbx")), ({}, []))


class Cards(Library):
    def card(self, key="rock", kind="model", **fields):
        entry = asset(key, f"{key}.glb", kind)
        self.write(entry.card(self.root), json.dumps({"id": entry.id, "status": "tagged", "provenance": {}, **fields}, indent=2) + "\n")
        return entry

    def edit(self, entry):
        return previews.card_edit(self.root, entry, "packs/demo/thumbnails/rock.png", NOW)

    def test_the_new_preview_joins_what_the_card_already_has(self):
        old = {"previews": {"sheet": "previews/a.webp"}, "provenance": {"describe": {"by": "model"}}, "title": "Røck"}
        _, _, text = self.edit(self.card(**old))
        card = json.loads(text)
        self.assertEqual(card["previews"], {"sheet": "previews/a.webp", "thumb": "packs/demo/thumbnails/rock.png"})
        self.assertEqual(card["provenance"]["describe"], {"by": "model"})
        self.assertEqual(card["provenance"]["previews.thumb"]["input"], "packs/demo/v1/extracted/rock.glb")
        self.assertEqual(card["title"], "Røck")

    def test_a_long_path_keeps_its_end_within_what_a_card_takes(self):
        long = asset("rock", "Deep/" * 50 + "Rock.glb")
        self.write("packs/demo/cards/rock.card.json", json.dumps({"id": long.id}))
        _, _, new = previews.card_edit(self.root, long, "packs/demo/thumbnails/rock.png", NOW)
        note = json.loads(new)["provenance"]["previews.thumb"]["input"]
        self.assertEqual((len(note), note[-8:]), (200, "Rock.glb"))

    def test_a_font_shows_its_specimen(self):
        _, _, text = self.edit(self.card(kind="font", previews={"thumb": "previews/a.webp"}))
        self.assertEqual(json.loads(text)["previews"], {"thumb": "previews/a.webp", "specimen": "packs/demo/thumbnails/rock.png"})

    def test_a_card_a_person_settled_is_left_alone(self):
        settled = {
            "reviewed": {"status": "reviewed"},
            "has a picture": {"previews": {"thumb": "previews/a.webp"}},
            "locked": {"provenance": {"*": {"locked": True}}},
            "previews locked": {"provenance": {"previews": {"locked": True}}},
            "thumb locked": {"provenance": {"previews.thumb": {"locked": True}}},
        }
        for reason, fields in settled.items():
            with self.subTest(reason):
                self.assertIsNone(self.edit(self.card(**fields)))

    def save(self, edits, returncode=0, meanwhile=lambda: None):
        def validate(*_, **__):
            meanwhile()
            return CompletedProcess([], returncode, "", "bad card")

        with mock.patch.object(previews.subprocess, "run", validate):
            return previews.write_cards(edits)

    def test_one_invalid_card_stops_them_all(self):
        entries = [self.card("rock"), self.card("tree")]
        before = [entry.card(self.root).read_text() for entry in entries]
        with self.assertRaisesRegex(SystemExit, "bad card"):
            self.save([self.edit(entry) for entry in entries], returncode=1)
        self.assertEqual([entry.card(self.root).read_text() for entry in entries], before)
        self.assertEqual(list(self.root.rglob("*.part")), [])

    def test_an_edit_made_while_drawing_is_not_overwritten(self):
        rock, tree = self.card("rock"), self.card("tree")
        edits = [self.edit(rock), self.edit(tree)]
        written = self.save(edits, meanwhile=lambda: rock.card(self.root).write_text("someone else's card"))
        self.assertEqual(written, 1)
        self.assertEqual(rock.card(self.root).read_text(), "someone else's card")
        self.assertIn("thumb", tree.card(self.root).read_text())
        self.assertEqual(list(self.root.rglob("*.part")), [])


if __name__ == "__main__":
    unittest.main()
