import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import music_search_metrics as M


def index_with(cards):
    path = Path(tempfile.mkdtemp()) / "catalog-search.sqlite"
    db = sqlite3.connect(path)
    db.execute("create table rows (position integer primary key, kind text, lean text)")
    db.execute("create table cards (id text primary key, data text)")
    for card in cards:
        db.execute("insert into rows (kind, lean) values ('music', ?)", (json.dumps({"asset": {"id": card["id"]}}),))
        db.execute("insert into cards values (?, ?)", (card["id"], json.dumps(card)))
    db.commit()
    return path


def card(cid, moods=None, fit=0):
    describe = {"moods": moods, "game_fit": {"dungeon": fit}} if moods else {}
    return {"id": cid, "collection": cid.split("/")[0], "describe": describe}


def label(cid, verdict):
    return {"card": cid, "verdict": verdict, "title": cid, "date": "2026-12-06", "brief": "dungeon"}


class TasteAgreement(unittest.TestCase):
    def setUp(self):
        self.cards = M.music_cards(index_with([
            card("t1:a/liked-but-untagged"),
            card("t1:b/disliked-chiptune", ["dark"], 1.0),
            card("t1:c/liked-ambient", ["eerie"], 0.6),
        ]))

    def run_report(self, labels, top=1):
        return M.report(self.cards, labels, "dungeon", ["dark", "eerie"], top)

    def test_a_liked_track_without_moods_is_a_miss(self):
        # Kevin liked Nocturnal Vibes 08, but its pack was never mood-tagged: the brief must report it as not found.
        r = self.run_report([label("t1:a/liked-but-untagged", "like"), label("t1:c/liked-ambient", "like")])
        self.assertEqual(r["agreement"]["liked_found"], "1/2")
        self.assertIn("t1:a", r["coverage"]["untagged_packs"])

    def test_a_disliked_track_ranked_first_is_counted(self):
        # Great Morass carries dark moods and full dungeon fit, so it outranks his picks: the metric has to surface that.
        r = self.run_report([label("t1:b/disliked-chiptune", "dislike")])
        self.assertEqual(r["agreement"]["disliked_in_top1"], "1/1")
        self.assertEqual(r["taste"][0]["rank"], 1)

    def test_a_label_outside_the_index_is_not_indexed(self):
        r = self.run_report([{**label(None, "like"), "card": None}])
        self.assertFalse(r["taste"][0]["indexed"])
        self.assertEqual(r["agreement"]["liked_found"], "0/1")


def tagged(cid, instruments, fit=1.0):
    return {"id": cid, "collection": cid.split("/")[0],
            "describe": {"moods": ["dark"], "game_fit": {"dungeon": fit}, "instruments": instruments}}


class TasteRanking(unittest.TestCase):
    # The 12-02 round: Kevin's liked dungeon tracks are beatless pads and choir; every one he disliked carries a groove
    # instrument (drum machine, synth bass, taiko, mallets), yet all scored dungeon 1.0.
    def setUp(self):
        self.cards = M.music_cards(index_with([
            tagged("t1:s/silencia", ["choir", "percussion"], 1.0),
            tagged("t1:s/inertial", ["drum-machine", "synth-bass"], 1.0),
            tagged("t1:s/kismet", ["drum-machine", "percussion"], 0.5),
            tagged("t1:x/unheard-groove", ["drum-machine"], 1.0),
            tagged("t1:x/unheard-pad", ["synth-pad"], 0.4),
        ]))
        self.labels = [label("t1:s/silencia", "like"), label("t1:s/inertial", "dislike"), label("t1:s/kismet", "dislike")]

    def test_a_disliked_instrument_sorts_unheard_tracks_after_the_rest(self):
        # The point is the next round: an unheard track built on a drum machine must not outrank a quiet pad.
        r = M.report(self.cards, self.labels, "dungeon", ["dark"], 2)
        self.assertEqual(r["brief"]["avoids"], ["drum-machine", "synth-bass"])
        self.assertEqual(r["agreement"]["disliked_in_top2"], "0/2")
        self.assertEqual([t["rank"] for t in r["taste"]], [1, 3, 5])
        unheard = M.ranked({c: v["describe"] for c, v in self.cards.items()}, list(self.cards), "dungeon", {"drum-machine"})
        self.assertLess(unheard["t1:x/unheard-pad"], unheard["t1:x/unheard-groove"])

    def test_an_instrument_he_liked_is_never_avoided(self):
        # Percussion is on his liked Silencia as well as the disliked Kismet: it says nothing about his taste.
        self.assertNotIn("percussion", M.avoided_instruments({c: v["describe"] for c, v in self.cards.items()}, self.labels))

    def test_held_out_rank_ignores_the_tracks_own_instruments(self):
        # Inertial's synth bass is avoided only because Inertial is labelled; held out, only Kismet's drum machine
        # can demote it. A dislike nothing else predicts must show up as a miss, not as a pass.
        r = M.report(self.cards, [label("t1:s/silencia", "like"), label("t1:x/unheard-groove", "dislike")], "dungeon", ["dark"], 3)
        self.assertEqual(r["agreement"]["disliked_in_top3"], "0/1")
        self.assertEqual(r["agreement"]["held_out"]["disliked_in_top3"], "1/1")


if __name__ == "__main__":
    unittest.main()
