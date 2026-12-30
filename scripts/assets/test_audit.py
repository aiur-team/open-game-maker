"""Tests the asset backlog audit (core #1774): every pack and download on disk gets a state, and old gaps alert."""

import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import audit  # noqa: E402

DAY = 86400


def write(p: Path, data) -> Path:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(data if isinstance(data, str) else json.dumps(data))
    return p


class Audit(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.lib = self.root / "lib"
        self.dl = self.root / "downloads"
        packs = []
        # A sprite pack processed to today's standard.
        done = self.lib / "packs" / "done-sprites"
        write(done / "pack.json", {"id": "done-sprites", "source": {"archive_name": "Done_Sprites.zip"}})
        write(done / "collection.card.json", {"status": "tagged", "describe": {"set": "pixel"}})
        write(done / "cards" / "a.card.json", {"status": "tagged"})
        write(done / "lineup.png", "")
        packs.append({"id": "done-sprites", "category": "2d"})
        # A music pack: tags live on the item cards, the collection card stays a draft.
        music = self.lib / "packs" / "music-loops"
        write(music / "pack.json", {"id": "music-loops"})
        write(music / "collection.card.json", {"status": "draft"})
        write(music / "cards" / "x" / "t.card.json",
              {"status": "tagged", "kind": "audio", "subkind": "music/loop",
               "describe": {"moods": ["calm"], "genre": ["ambient"]}})
        packs.append({"id": "music-loops", "category": "audio"})
        # A 3D pack that was unpacked but never carded, and is not in the catalog.
        raw = self.lib / "packs" / "raw-models"
        write(raw / "pack.json", {"id": "raw-models"})
        # A visual pack with a draft card only.
        draft = self.lib / "packs" / "draft-tiles"
        write(draft / "pack.json", {"id": "draft-tiles"})
        write(draft / "collection.card.json", {"status": "draft", "describe": {}})
        packs.append({"id": "draft-tiles", "category": "2d"})
        for entry in packs:  # build_catalog.py writes the scope tags on every entry (core #2382).
            entry.update({"artist": "someone", "styles": [], "subpacks": []})
        write(self.lib / "catalog.json", {"packs": packs, "inspiration": []})
        # Downloads: one installed under its archive name, one never imported, installers and dotfiles ignored.
        write(self.dl / "itch" / "done" / "Done_Sprites.zip", "")
        write(self.dl / "itch" / "new-pack" / "New.zip", "")
        write(self.dl / "itch" / "Setup.exe", "")
        write(self.dl / "itch" / ".torrents", "")
        # A bundle folder of pack folders is listed pack by pack.
        write(self.dl / "bundle" / "music-loops" / "a.zip", "")
        write(self.dl / "bundle" / "sfx-pack" / "b.zip", "")
        write(self.lib / "inbox" / "queue.jsonl",
              json.dumps({"manifest": "q/open/manifest.json"}) + "\n" + json.dumps({"manifest": "q/done/manifest.json"}) + "\n")
        write(self.lib / "inbox" / "q" / "open" / "manifest.json", "{}")
        write(self.lib / "inbox" / "q" / "done" / "manifest.json", "{}")
        write(self.lib / "inbox" / "q" / "done" / "intake.json", "{}")

    def tearDown(self):
        self.tmp.cleanup()

    def report(self, now=None):
        return audit.audit(self.lib, [self.dl / "itch", self.dl / "bundle"], now)

    def test_each_pack_lists_the_steps_it_still_lacks(self):
        missing = {p["id"]: p["missing"] for p in self.report()["packs"]}
        self.assertEqual(missing["done-sprites"], [])
        # Tagged item cards count as tagged, so music packs are not flagged for a draft collection card.
        self.assertEqual(missing["music-loops"], [])
        self.assertEqual(missing["raw-models"], ["catalog", "card"])
        self.assertEqual(missing["draft-tiles"], ["tags", "item-cards", "lineup", "set"])

    def test_measured_music_tags_are_checked_on_all_tracks(self):
        cards = self.lib / "packs" / "music-loops" / "cards"
        first = cards / "x" / "t.card.json"
        second = cards / "y" / "u.card.json"
        track = {"status": "measured", "kind": "audio", "subkind": "music/track"}
        write(second, track)
        self.assertIn("tags", next(p for p in self.report()["packs"] if p["id"] == "music-loops")["missing"])
        write(first, {**track, "describe": {"moods": ["calm"]}})
        write(second, {**track, "status": "tagged", "describe": {"genre": ["ambient"]}})
        self.assertIn("tags", next(p for p in self.report()["packs"] if p["id"] == "music-loops")["missing"])
        describe = {"moods": ["calm"], "genre": ["ambient"]}
        write(first, {**track, "describe": describe})
        write(second, {**track, "describe": describe})
        self.assertEqual(next(p for p in self.report()["packs"] if p["id"] == "music-loops")["missing"], [])

    def test_mixed_audio_pack_needs_collection_tags(self):
        pack = self.lib / "packs" / "music-loops"
        write(pack / "cards" / "x" / "sfx.card.json", {"status": "tagged", "kind": "audio", "subkind": "sfx/other"})
        self.assertIn("tags", next(p for p in self.report()["packs"] if p["id"] == "music-loops")["missing"])
        write(pack / "collection.card.json", {"status": "tagged"})
        self.assertEqual(next(p for p in self.report()["packs"] if p["id"] == "music-loops")["missing"], [])

    def test_style_neutral_and_animation_only_packs_still_need_lineups(self):
        visual = {"category": "2d", "artist": "someone"}
        pack = self.lib / "packs" / "done-sprites"
        (pack / "lineup.png").unlink()
        neutral = {"status": "tagged", "describe": {"style_family": "any"}}
        self.assertEqual(audit.pack_missing(pack, visual, neutral), ["lineup"])
        animated = {"status": "tagged", "collection_info": {"counts": {"anim": 2, "anim/humanoid": 2}}}
        self.assertEqual(audit.pack_missing(pack, visual, animated), ["lineup"])
        effects = {"status": "tagged", "describe": {"style_family": "pixel-art", "roles": ["effect", "feedback"]}}
        self.assertEqual(audit.pack_missing(pack, visual, effects), ["lineup"])
        effects["describe"]["roles"].append("terrain")
        self.assertEqual(audit.pack_missing(pack, visual, effects), ["lineup", "set"])
        mixed = {"status": "tagged", "collection_info": {"counts": {"anim": 2, "sprite": 1}}}
        self.assertEqual(audit.pack_missing(pack, visual, mixed), ["lineup", "set"])

    def test_downloads_and_drops_not_in_the_library_are_listed(self):
        r = self.report()
        self.assertEqual(sorted(Path(d["path"]).name for d in r["downloads"]), ["new-pack", "sfx-pack"])
        self.assertEqual([i["manifest"] for i in r["inbox"]], ["q/open/manifest.json"])

    def test_generic_file_names_and_broken_links_never_hide_a_download(self):
        # A pack.json naming "readme.txt" must not mark every download holding a readme as imported.
        write(self.lib / "packs" / "done-sprites" / "pack.json", {"id": "done-sprites", "files": ["Readme.txt"],
                                                                  "source": {"archive_name": "Done_Sprites.zip"}})
        write(self.dl / "itch" / "other" / "Readme.txt", "")
        (self.dl / "itch" / "gone").symlink_to(self.root / "missing-disk")
        # An archive kept in a pack's originals counts even when pack.json does not name it.
        write(self.lib / "packs" / "music-loops" / "v1" / "originals" / "Loops[Standard].zip", "")
        write(self.dl / "itch" / "loops-download" / "Loops[Standard].zip", "")
        names = sorted(Path(d["path"]).name for d in self.report()["downloads"])
        self.assertEqual(names, ["gone", "new-pack", "other", "sfx-pack"])

    def test_folders_holding_nothing_are_not_downloads(self):
        # A redeem that was skipped leaves an empty folder; a fetch that found nothing leaves only its record.
        (self.dl / "itch" / "skipped").mkdir(parents=True)
        write(self.dl / "itch" / "nothing-fetched" / "sources.json", {"page": "p", "files": []})
        # A record that lists files with none on disk is a failed fetch, and one real file beside it is a download.
        write(self.dl / "itch" / "fetch-lost" / "sources.json", {"page": "p", "files": ["Pack.zip"]})
        write(self.dl / "itch" / "fetched" / "sources.json", {"page": "p", "files": []})
        write(self.dl / "itch" / "fetched" / "Pack.zip", "")
        names = sorted(Path(d["path"]).name for d in self.report()["downloads"])
        self.assertEqual(names, ["fetch-lost", "fetched", "new-pack", "sfx-pack"])

    def test_triaged_downloads_are_recorded_not_alerted(self):
        # Kept on disk on purpose (an installer, a truncated zip waiting on a re-download): the record says why.
        write(self.dl / "itch" / "Old_Setup.zip", "")
        write(self.lib / "download-outcomes.json", {"downloads": [
            {"path": str(self.dl / "itch" / "Old_Setup.zip"), "outcome": "duplicate", "reason": "older format",
             "into": "inspiration/maps"},
            {"path": str(self.dl / "bundle" / "sfx-pack"), "outcome": "failed", "reason": "truncated", "ticket": "#9"},
            {"path": str(self.dl / "itch" / "elsewhere"), "outcome": "declined"}]})
        r = self.report(now=time.time() + 2 * DAY)
        self.assertEqual([Path(d["path"]).name for d in r["downloads"]], ["new-pack"])
        self.assertEqual({Path(d["path"]).name: d["outcome"] for d in r["recorded"]},
                         {"Old_Setup.zip": "duplicate", "sfx-pack": "failed"})
        self.assertEqual(next(d for d in r["recorded"] if d["outcome"] == "failed")["ticket"], "#9")
        self.assertIn("ASSET-GAP download not in library: 1 over 24 h, e.g. new-pack", audit.alerts(r, 24))

    def test_alerts_only_for_gaps_older_than_the_window(self):
        self.assertEqual(audit.alerts(self.report(), 24), [])
        lines = audit.alerts(self.report(now=time.time() + 2 * DAY), 24)
        self.assertIn("ASSET-GAP card: 1 packs over 24 h, e.g. raw-models", lines)
        self.assertIn("ASSET-GAP download not in library: 2 over 24 h, e.g. new-pack, sfx-pack", lines)
        self.assertIn("ASSET-GAP inbox drop without intake.json: 1 over 24 h, e.g. q/open/manifest.json", lines)
        self.assertFalse(any("done-sprites" in ln or "music-loops" in ln for ln in lines))


class ScopeCoverage(unittest.TestCase):
    """Core #2382: a game's asset scope only helps its workers if the packs it takes in are preprocessed and tagged."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.lib = Path(self.tmp.name) / "lib"
        self.games = Path(self.tmp.name) / "games"
        entries = []

        def pack(pid, artist, styles, tagged=True, subpacks=()):
            d = self.lib / "packs" / pid
            write(d / "pack.json", {"id": pid})
            write(d / "collection.card.json", {"status": "tagged" if tagged else "draft", "describe": {"set": "x"}})
            write(d / "cards" / "a.card.json", {"status": "tagged" if tagged else "draft"})
            write(d / "lineup.png", "")
            entries.append({"id": pid, "category": "3d", "vendor": artist.title(), "artist": artist,
                            "styles": styles, "subpacks": [f"{pid}/{s}" for s in subpacks]})

        pack("kenney-mini-dungeon", "kenney", ["kenney-lowpoly-3d"])
        pack("kenney-castle-kit", "kenney", ["kenney-lowpoly-3d"], tagged=False)
        pack("kenney-pixel-platformer", "kenney", ["pixel"])  # Kenney, but not the 3D style set.
        pack("kaykit-dungeon", "kaykit", ["kaykit"], subpacks=["walls"])
        write(self.lib / "catalog.json", {"packs": entries, "inspiration": []})
        rules = lambda **kw: {k: kw.get(k, []) for k in ("artists", "styles", "packs", "subpacks")}
        write(self.games / "games" / "goblin-cellar" / "assets.scope.json",
              {"version": 1, "include": rules(artists=["kenney"], styles=["kenney-lowpoly-3d"]), "exclude": rules()})
        write(self.games / "games" / "blobs" / "assets.scope.json",
              {"version": 1, "include": rules(subpacks=["kaykit-dungeon/walls"], packs=["kenney-castle-kit"]),
               "exclude": rules(artists=["kenney"])})

    def tearDown(self):
        self.tmp.cleanup()

    def report(self, now=None):
        return audit.audit(self.lib, [], now, games=self.games)

    def test_each_game_lists_its_packs_and_the_ones_with_gaps(self):
        scopes = {s["game"]: s for s in self.report()["scopes"]}
        # Artist AND style must both match; the Kenney pixel pack stays out of the 3D Kenney scope.
        self.assertEqual(scopes["goblin-cellar"]["packs"], ["kenney-castle-kit", "kenney-mini-dungeon"])
        self.assertEqual(scopes["goblin-cellar"]["gaps"], ["kenney-castle-kit"])
        # A listed sub-pack takes in its pack; an excluded artist wins over a listed pack.
        self.assertEqual(scopes["blobs"]["packs"], ["kaykit-dungeon"])
        self.assertEqual(scopes["blobs"]["gaps"], [])

    def test_a_catalog_without_scope_tags_is_a_gap_and_an_empty_scope_alerts(self):
        # A catalog rebuilt by a build_catalog.py older than #2402 has no tags: no Kenney 3D style, so Goblin
        # Cellar's scope takes in nothing and its workers find no assets.
        catalog = json.loads((self.lib / "catalog.json").read_text())
        for entry in catalog["packs"]:
            for key in ("artist", "styles", "subpacks"):
                entry.pop(key)
        write(self.lib / "catalog.json", catalog)
        r = self.report()
        self.assertIn("scope-tags", next(p for p in r["packs"] if p["id"] == "kenney-mini-dungeon")["missing"])
        self.assertIn("ASSET-GAP scope goblin-cellar: no pack in scope", audit.alerts(r, 24))

    def test_scope_gaps_alert_only_after_the_window(self):
        self.assertFalse(any("scope" in ln for ln in audit.alerts(self.report(), 24)))
        lines = audit.alerts(self.report(now=time.time() + 2 * DAY), 24)
        self.assertIn("ASSET-GAP scope goblin-cellar: 1 of its 2 packs have gaps, e.g. kenney-castle-kit", lines)

    def test_pack_flag_names_the_games_whose_scope_takes_the_pack_in(self):
        # The intake report line for a new pack.
        import subprocess
        run = lambda pid: subprocess.run(
            [sys.executable, "-I", str(HERE / "audit.py"), "--library", str(self.lib), "--downloads",
             "--games", str(self.games), "--pack", pid], capture_output=True, text=True, check=True).stdout
        self.assertEqual(run("kenney-mini-dungeon"), "scope\tkenney-mini-dungeon\tgoblin-cellar\n")
        self.assertEqual(run("kenney-pixel-platformer"), "scope\tkenney-pixel-platformer\tno game scope\n")

    def test_without_games_there_is_no_scope_section(self):
        self.assertNotIn("scopes", audit.audit(self.lib, []))


if __name__ == "__main__":
    os.environ.setdefault("PYTHONDONTWRITEBYTECODE", "1")
    unittest.main()
