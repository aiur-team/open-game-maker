import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vtt_game_maps as G
from vtt_facts import member_look
from vtt_grid import picture_grid


def look(width, height, cells=None, export=None):
    record = {"cells": cells, "vtt": [{"variant": "Day", "grid": export}] if export else []}
    return picture_grid(record, {"look": "Day", "width_px": width, "height_px": height})


def squares(result):
    grid, _ = result
    return grid and (grid["cols"], grid["rows"], grid["cell_px"], grid["from"])


class Grid(unittest.TestCase):
    def test_the_export_wins_over_the_name(self):
        self.assertEqual(squares(look(4200, 5600, [15, 20], {"cols": 30, "rows": 40})), (30, 40, 140, "vtt"))

    def test_a_few_stray_pixels_do_not_change_the_square(self):
        self.assertEqual(squares(look(3081, 2380, None, {"cols": 22, "rows": 17})), (22, 17, 140, "vtt"))
        self.assertEqual(squares(look(696, 1820, [5, 13])), (5, 13, 140, "name"))

    def test_other_square_sizes_are_kept(self):
        self.assertEqual(squares(look(5625, 15000, None, {"cols": 60, "rows": 160})), (60, 160, 93.75, "vtt"))

    def test_no_size_is_derived_from_whole_squares(self):
        self.assertEqual(squares(look(4340, 6440)), (31, 46, 140, "derived"))

    def test_a_set_name_does_not_stretch_over_a_larger_or_longer_picture(self):
        self.assertEqual(squares(look(2520, 2520, [9, 9])), (18, 18, 140, "derived"))
        self.assertEqual(squares(look(2520, 980, [9, 9])), (18, 7, 140, "derived"))

    def test_a_picture_that_ends_inside_a_square_keeps_its_whole_squares(self):
        self.assertEqual(look(1120, 2051)[0], {"cols": 8, "rows": 14, "cell_px": 140, "from": "derived", "cut_off": True})
        self.assertEqual(squares(look(700, 2389, [5, 14])), (5, 17, 140, "derived"))
        self.assertEqual(squares(look(4195, 3948, [30, 28])), (30, 28, 140, "derived"))  # 5 px short is still a square

    def test_a_picture_smaller_than_a_square_has_a_reason_and_no_grid(self):
        grid, reason = look(100, 500)
        self.assertIsNone(grid)
        self.assertIn("smaller than one square", reason)


class GameSize(unittest.TestCase):
    def test_squares_stay_whole_and_the_picture_fits_a_phone(self):
        width, height, grid = G.game_size(5040, 6720, {"cols": 36, "rows": 48, "cell_px": 140})
        self.assertEqual((width, height), (36 * 42, 48 * 42))
        self.assertEqual(grid, {"cols": 36, "rows": 48, "cell_px": 42, "origin_px": [0, 0]})

    def test_a_small_picture_is_not_enlarged(self):
        self.assertEqual(G.game_size(1260, 1260, {"cols": 9, "rows": 9, "cell_px": 140})[:2], (1260, 1260))

    def test_a_cut_off_picture_keeps_its_shape(self):
        width, height, grid = G.game_size(1120, 4251, {"cols": 8, "rows": 30, "cell_px": 140, "cut_off": True})
        self.assertLessEqual(height, 2048)
        self.assertEqual((width, height), (8 * grid["cell_px"], round(4251 * grid["cell_px"] / 140)))
        self.assertTrue(grid["cut_off"])

    def test_without_a_grid_only_the_size_changes(self):
        self.assertEqual(G.game_size(4096, 1024, None), (2048, 512, None))


class Board(unittest.TestCase):
    def test_walls_doors_and_lights_are_in_squares_from_the_first_square(self):
        point = lambda x, y: {"x": x, "y": y}
        board = G.board({"resolution": {"map_origin": point(1, 2)}, "line_of_sight": [[point(1, 2), point(4, 2)]],
                         "portals": [{"bounds": [point(4, 2), point(5, 2)], "closed": True}],
                         "lights": [{"position": point(2, 3), "range": 4, "color": "ffeccd8b"}]})
        self.assertEqual(board["walls"], [[[0, 0], [3, 0]]])
        self.assertEqual(board["doors"], [{"from": [3, 0], "to": [4, 0], "closed": True}])
        self.assertEqual(board["lights"], [{"at": [1, 1], "range": 4, "color": "#eccd8b"}])


class WallNote(unittest.TestCase):
    def note(self, board, description="A keep on a hill."):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "a.board.json"
            if board is not None:
                path.write_text(json.dumps(board))
            return G.with_wall_note(description, path)

    def test_a_map_whose_walls_were_left_out_says_so_first(self):
        text = self.note({"left_out": "reason"}, "wide hall " * 29)
        self.assertTrue(text.startswith("Walls, doors and lights left out"))
        self.assertLessEqual(len(text), 300)

    def test_a_map_without_wall_data_says_so_and_one_with_walls_stays(self):
        self.assertTrue(self.note(None).startswith("The source has no wall data."))
        self.assertTrue(self.note({"walls": []}).startswith("The source has no wall data."))
        self.assertEqual(self.note({"walls": [[[0, 0], [1, 0]]]}), "A keep on a hill.")


class ZipNames(unittest.TestCase):
    def test_an_apostrophe_in_the_place_name_does_not_split_a_look_from_its_export(self):
        self.assertEqual(member_look("maps/GL_Captain'sCave_Second_Floor_Day.jpg"), "Second Floor Day")
        self.assertEqual(member_look("GL_TidePool_Original.png"), "Original")
        self.assertEqual(member_look("GL_TidePool_Low_Tide.png.png"), "Low Tide")

    def test_a_folder_name_ending_in_an_exclamation_mark_is_no_zip(self):
        """Its maps would silently get no game copy."""
        self.assertEqual(G.zip_member("Maps/Ships!/Deck.uvtt"), ("Maps/Ships!/Deck.uvtt", None))
        self.assertEqual(G.zip_member("Maps/Ships!/All.zip!/Deck.png"), ("Maps/Ships!/All.zip", "Deck.png"))


class Rights(unittest.TestCase):
    def test_no_copies_without_the_owners_permission_for_games(self):
        with tempfile.TemporaryDirectory() as root, mock.patch.object(G.V, "COLL", Path(root) / "v1"):
            (Path(root) / "collection.card.json").write_text(json.dumps({"rights": {"uses": ["vision-input"]}}))
            with self.assertRaises(SystemExit):
                G.usable_collection()


if __name__ == "__main__":
    unittest.main()
