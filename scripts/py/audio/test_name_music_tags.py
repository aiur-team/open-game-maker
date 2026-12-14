"""Name tags for music the model may not hear (#2138): the vendor's own words make a track findable by mood.

Standard library only; the schema check skips where contracts is unbuilt.
Run: python3 -I scripts/py/audio/test_name_music_tags.py -v
"""
import json, shutil, sys, tempfile, unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import name_music_tags as N

VALIDATOR_BUILT = (N.REPO / "packages/contracts/dist/bin/validate-cards.js").is_file() and bool(shutil.which("node"))
NOCTURNAL = "Nocturnal Vibes Electronic Uptempo And Dark Ambient Music"


def music(path, title=None, describe=None, **extra):
    return {"schema": "ogm.asset-card/1.0", "vocab": "2026-10-27", "id": f"t1:p/{Path(path).stem.lower()}@v1",
            "card_type": "asset", "status": "measured", "title": title or Path(path).stem, "kind": "audio",
            "subkind": "music/loop", "collection": "t1:p@v1",
            "source": {"files": [{"path": path, "sha256": "sha256:" + "0" * 64, "bytes": 1, "format": "wav", "role": "primary"}],
                       "content_hash": "sha256:" + "0" * 64},
            "audio": {"duration_s": 140.8, "sample_rate": 48000, "channels": 2, "peak_dbfs": -4.8},
            "describe": describe or {"keywords": ["dark", "ambient"]}, **extra}


class NameMusicTags(unittest.TestCase):
    def test_a_dark_ambient_name_reaches_the_mood_search(self):
        # Kevin liked Nocturnal Vibes Theme 08, but its pack forbids model input, so no CLAP mood will ever arrive:
        # without the name's words the dungeon brief cannot find it.
        card = N.tag_card(music("Wave/48kHz-24bit/Theme08_Nocturnal_Vibes_Dark_Ambient_Loop.wav"), NOCTURNAL, "now")
        self.assertEqual(card["describe"]["moods"], ["dark"])
        self.assertEqual(card["describe"]["genre"], ["ambient"])
        self.assertEqual(card["provenance"]["describe.moods"]["by"], "filename")
        self.assertIn("low-confidence", card["flags"])

    def test_a_two_part_pack_title_lends_only_the_half_the_track_names(self):
        # The pack holds uptempo electronic themes and dark ambient themes; an electronic theme is not dark.
        card = N.tag_card(music("Wave/Theme02_Nocturnal_Vibes_Electronic_Loop.wav"), NOCTURNAL, "now")
        self.assertEqual(card["describe"]["moods"], ["energetic"])
        self.assertEqual(card["describe"]["genre"], ["electronic"])

    def test_the_pack_title_fills_what_the_track_name_leaves_empty(self):
        card = N.tag_card(music("Tracks/01_Static_Presence.wav"), "Nightfall Horror Ambient Music Bundle", "now")
        self.assertEqual((card["describe"]["moods"], card["describe"]["genre"], card["describe"]["game_fit"]),
                         (["eerie"], ["ambient"], {"horror": 1.0}))

    def test_a_no_drums_variant_is_not_tagged_with_drums(self):
        # Drums are what the dungeon brief demotes; the vendor's drumless cut is the one that should survive.
        card = N.tag_card(music("Battles/Demons Lair No Drums LOOP.wav"), "Fantasy Action RPG", "now")
        self.assertNotIn("instruments", card["describe"])
        self.assertEqual(card["describe"]["game_fit"], {"combat": 1.0, "dungeon": 1.0})

    def test_words_that_name_nothing_leave_the_card_alone(self):
        self.assertIsNone(N.tag_card(music("A/Static_Presence.wav"), "Complete Pack", "now"))

    def test_model_tags_and_reviewed_cards_are_never_overwritten(self):
        self.assertFalse(N.untagged_music(music("x.wav", describe={"moods": ["calm"]})))
        self.assertFalse(N.untagged_music(music("x.wav", status="reviewed", describe={})))
        self.assertFalse(N.untagged_music(music("x.wav", describe={}, provenance={"describe": {"by": "model"}})))
        self.assertFalse(N.untagged_music(music("x.wav", describe={}, provenance={"*": {"by": "human", "locked": True}})))
        self.assertFalse(N.untagged_music(music("x.wav", describe={}, provenance={"describe": {"by": "human", "locked": True}})))
        self.assertFalse(N.untagged_music(music("x.wav", describe={}, subkind="sfx/impact")))
        self.assertTrue(N.untagged_music(music("x.wav", describe={})))

    def test_a_locked_field_stays_empty(self):
        # Someone cleared and locked the moods on purpose: names may fill the other fields, never that one.
        card = N.tag_card(music("Wave/Theme08_Nocturnal_Vibes_Dark_Ambient_Loop.wav",
                                provenance={"describe.moods": {"by": "human", "locked": True}}), NOCTURNAL, "now")
        self.assertNotIn("moods", card["describe"])
        self.assertEqual(card["describe"]["genre"], ["ambient"])

    def test_a_second_run_changes_nothing(self):
        # Instrument-only tags leave moods, genre and game_fit empty; the card must not be picked up and rewritten again.
        card = N.tag_card(music("Choir/Untitled Choir.wav"), "Complete Pack", "now")
        self.assertEqual(card["describe"]["instruments"], ["choir"])
        self.assertFalse(N.untagged_music(card))

    def test_a_sample_rate_folder_is_not_chiptune(self):
        self.assertNotIn("chiptune", N.words("Wave/48kHz-16bit/Theme01_Electronic"))
        self.assertIn("chiptune", N.words("Achieving Victory 16-bit"))

    @unittest.skipUnless(VALIDATOR_BUILT, "needs pnpm --filter @ogm/contracts build")
    def test_written_cards_pass_the_card_validator(self):
        packs = Path(tempfile.mkdtemp())
        (packs / "p" / "cards").mkdir(parents=True)
        (packs / "p" / "pack.json").write_text(json.dumps({"title": NOCTURNAL}))
        path = packs / "p" / "cards" / "theme08.card.json"
        path.write_text(json.dumps(music("Wave/Theme08_Nocturnal_Vibes_Dark_Ambient_Loop.wav")))
        ((_, changes),) = list(N.plan(packs, None, "2026-12-06T00:00:00-08:00"))
        N.write(changes)
        self.assertEqual(json.loads(path.read_text())["describe"]["moods"], ["dark"])
        self.assertEqual(list((packs / "p" / "cards").glob("*.part")), [])


if __name__ == "__main__":
    unittest.main()
