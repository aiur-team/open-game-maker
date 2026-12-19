"""Clips for music cards analyze.py skips (#2000): Pixabay and Humble music had nothing to play from search.

Standard library only; the real-ffmpeg check skips where ffmpeg is missing.
Run: python3 -I scripts/py/audio/test_music_clips.py -v
"""
import hashlib, json, shutil, subprocess, sys, tempfile, unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import music_clips as mc

HAS_FFMPEG = bool(shutil.which("ffmpeg"))
PRIVATE = {"uses": ["in-game"], "audience": "private", "redistribution": "in-build", "processing": "local-only"}


def card(rel, data, **extra):
    digest = "sha256:" + hashlib.sha256(data).hexdigest()
    return {"id": f"t1:p/{rel}", "kind": "audio", "subkind": "music/track", "status": "measured",
            "source": {"files": [{"path": rel, "role": "primary"}], "content_hash": digest},
            "audio": {"duration_s": 60.0}, **extra}


class MusicClipTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        self.pack = self.root / "packs" / "pixabay-music-curated"
        ext = self.pack / "v1" / "extracted"
        ext.mkdir(parents=True)
        (self.pack / "pack.json").write_text(json.dumps({"current": "v1"}))
        (self.pack / "collection.card.json").write_text(json.dumps({"id": "c", "rights": PRIVATE}))
        (self.pack / "cards").mkdir()
        self.cuts = []

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def add(self, name, data=b"song", **extra):
        (self.pack / "v1" / "extracted" / f"{name}.mp3").write_bytes(data)
        path = self.pack / "cards" / f"{name}.card.json"
        path.write_text(json.dumps(card(f"{name}.mp3", data, **extra)))
        return path

    def run_pack(self, curve=None):
        curve = curve or [-40.0] * 60
        def cutter(source, out, start, length):
            out.write_bytes(b"ogg")
            self.cuts.append((source.name, out, start, length))
        return mc.clip_pack(self.pack, self.root, now="2026-12-09T00:00:00Z", measure=lambda p: curve, cutter=cutter)

    def test_clip_is_the_loudest_stretch_not_the_quiet_intro(self):
        # A search hit is chosen on how the song sounds once it gets going; a fade-in intro tells the listener nothing.
        curve = [-50.0] * 20 + [-12.0] * 15 + [-40.0] * 25
        self.add("song")
        _, updates = self.run_pack(curve)
        (_, _, start, length), = self.cuts
        self.assertEqual((start, length), (20.0, 10.0))
        self.assertTrue(updates[0][2]["previews"]["clip"].endswith("-clip.ogg"))

    def test_private_rights_keep_the_clip_in_the_private_bucket(self):
        # Pixabay and Humble tracks may not leave the family: their clips must never land in the public previews bucket.
        self.add("song")
        _, updates = self.run_pack()
        key = updates[0][2]["previews"]["clip"]
        self.assertTrue(key.startswith("private/previews/"), key)
        self.assertTrue((self.root / key).is_file())

    def test_reviewed_locked_and_clipped_cards_are_left_alone(self):
        self.add("reviewed", status="reviewed")
        self.add("locked", provenance={"*": {"by": "human", "locked": True}})
        self.add("clipped", previews={"clip": "private/previews/aa/old-clip.ogg"})
        self.add("sfx", subkind="sfx/impact")
        summary, updates = self.run_pack()
        self.assertEqual((updates, self.cuts), ([], []))
        self.assertEqual((summary["skipped"], summary["have_clip"]), (2, 1))

    def test_sfx_and_voice_get_a_clip_when_asked_so_browsing_never_plays_the_original(self):
        # #3443: the catalogue plays a card's clip while browsing; a sound without one streamed the full WAV.
        self.add("hit", subkind="sfx/impact", audio={"duration_s": 1.5})
        self.add("line", subkind="voice/bark", audio={"duration_s": 3.0})
        self.add("ui", kind="ui-kit")
        summary, updates = mc.clip_pack(self.pack, self.root, now="2026-12-18T00:00:00Z", measure=lambda p: [-20.0, -20.0],
                                        cutter=lambda s, o, start, length: self.cuts.append((s.name, start, length)),
                                        kinds=mc.AUDIO_KINDS)
        self.assertEqual(sorted(self.cuts), [("hit.mp3", 0.0, 1.5), ("line.mp3", 0.0, 3.0)])
        self.assertEqual((summary["clipped"], len(updates)), (2, 2))

    def test_a_source_that_changed_since_carding_gets_no_clip(self):
        # The card's measures describe the old file; a clip of a different recording would mislabel the song.
        path = self.add("song")
        stale = json.loads(path.read_text())
        stale["source"]["content_hash"] = "sha256:" + "0" * 64
        path.write_text(json.dumps(stale))
        summary, updates = self.run_pack()
        self.assertEqual(updates, [])
        self.assertIn("source changed", summary["failed"][0])

    def test_dry_run_cuts_and_writes_nothing(self):
        self.add("song")
        summary, updates = mc.clip_pack(self.pack, self.root, dry_run=True, measure=None, cutter=None)
        self.assertEqual((summary["clipped"], updates, list(self.root.rglob("*.ogg"))), (1, [], []))

    def test_promote_keeps_an_edit_made_while_clipping(self):
        # Another tagging pass may rewrite the card mid-run; its edit wins and the clip is retried next run.
        path = self.add("song")
        _, updates = self.run_pack()
        edited = json.loads(path.read_text()) | {"title": "Edited"}
        path.write_text(json.dumps(edited))
        self.assertEqual(mc.promote(updates, validate=False), 0)
        self.assertEqual(json.loads(path.read_text())["title"], "Edited")
        self.assertEqual(list(self.pack.rglob("*.part")), [])

    def test_promote_writes_the_clip_and_its_provenance(self):
        path = self.add("song")
        _, updates = self.run_pack()
        self.assertEqual(mc.promote(updates, validate=False), 1)
        written = json.loads(path.read_text())
        self.assertEqual(written["previews"]["clip"], updates[0][2]["previews"]["clip"])
        self.assertEqual(written["provenance"]["previews.clip"]["tool"], mc.TOOL)

    def test_loudness_parse_averages_each_second(self):
        log = "\n".join(f"[Parsed_ebur128_0 @ 0x1] t: {t / 10:.1f}  TARGET:-23 LUFS  M: {m}  S: -30.0  I: -20 LUFS"
                        for t, m in [(1, "-20.0"), (5, "-30.0"), (11, "-inf"), (15, "-10.0")])
        fake = lambda *a, **k: subprocess.CompletedProcess(a, 0, "", log)
        self.assertEqual(mc.loudness_curve(Path("x.mp3"), run=fake), [-25.0, -65.0])

    @unittest.skipIf(not HAS_FFMPEG, "ffmpeg not installed")
    def test_real_ffmpeg_measures_and_cuts(self):
        src = self.root / "tone.wav"
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=f=440:d=3", str(src)], check=True)
        curve = mc.loudness_curve(src)
        self.assertGreaterEqual(len(curve), 2)
        out = self.root / "clip.ogg"
        mc.cut(src, out, 0.5, 1.5)
        self.assertGreater(out.stat().st_size, 0)

    @unittest.skipIf(not HAS_FFMPEG, "ffmpeg not installed")
    def test_latin1_tags_in_ffmpeg_output_do_not_fail_the_card(self):
        # Humble packs (dark fantasy, horror) tag WAVs in Latin-1 ("\xb3", "\xa9"); ffmpeg echoes the bytes
        # raw on stderr, and a strict UTF-8 decode failed 566 cards before any clip was cut.
        src = self.root / "tagged.wav"
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=f=440:d=3", "-metadata", "title=ZZTAGZZ",
                        str(src)], check=True)
        raw = src.read_bytes()
        self.assertIn(b"ZZTAGZZ", raw)
        src.write_bytes(raw.replace(b"ZZTAGZZ", b"ZZ\xb3\xa9GZZ"))
        self.assertGreaterEqual(len(mc.loudness_curve(src)), 2)
        out = self.root / "tagged.ogg"
        mc.cut(src, out, 0.5, 1.5)
        self.assertGreater(out.stat().st_size, 0)


if __name__ == "__main__":
    unittest.main()
