"""Per-track Pixabay cards (#1828): every song gets its own searchable card, named the way build_audio_cards names it.

Standard library only; the ffmpeg check skips where ffmpeg is missing, the schema check where contracts is unbuilt.
Run: python3 -I scripts/py/audio/test_pixabay_cards.py -v
"""
import ast, json, re, shutil, subprocess, sys, tempfile, unittest
from unittest import mock
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pixabay_cards as pc

FACTS = {"duration_s": 132.4, "sample_rate": 44100, "channels": 2, "peak_dbfs": -1.2}
HAS_FFMPEG = bool(shutil.which("ffmpeg") and shutil.which("ffprobe"))
VALIDATOR_BUILT = (pc.REPO / "packages/contracts/dist/bin/validate-cards.js").is_file() and bool(shutil.which("node"))


class PixabayCardTests(unittest.TestCase):
    def setUp(self):
        self.packs = Path(tempfile.mkdtemp())
        root = self.packs / pc.PACK
        ext = root / "2026-11-03" / "extracted"
        for rel in ("zen-meditation-23032217/sergequadrado-weightlessness-213970.mp3",
                    "cosmos-22139477/audiocoffee-cosmic-space-138116.mp3",
                    "cosmos-22139477/already-carded-111111.mp3"):
            (ext / rel).parent.mkdir(parents=True, exist_ok=True)
            (ext / rel).write_bytes(rel.encode())
        (root / "pack.json").write_text(json.dumps({"current": "2026-11-03"}))
        self.collection = f"t1:{pc.PACK}@2026-11-03"
        (root / "collection.card.json").write_text(json.dumps({"id": self.collection}))
        tagged = root / "cards" / "cosmos-22139477" / "already-carded-111111.card.json"
        tagged.parent.mkdir(parents=True)
        tagged.write_text(json.dumps({"id": "x", "status": "tagged", "collection": self.collection,
                                      "source": {"files": [{"path": "cosmos-22139477/already-carded-111111.mp3"}]}}))

    def tearDown(self):
        shutil.rmtree(self.packs, ignore_errors=True)

    def cards(self):
        return {card["title"]: (path, card) for path, card in pc.card_pack(self.packs, measure_fn=lambda f: dict(FACTS), now="2026-12-02T00:00:00+00:00")}

    def run_main(self, *args):
        with mock.patch.object(pc, "measure", lambda f: dict(FACTS)), mock.patch.object(sys, "argv", ["pixabay_cards.py", "--packs", str(self.packs), *args]):
            pc.main()

    def test_main_writes_cards_and_audio_counts(self):
        (self.packs / pc.PACK / "collection.card.json").write_text(json.dumps({"id": self.collection, "collection_info": {"counts": {"audio": 1, "sprite": 3}}}))
        self.run_main("--no-validate")
        root = self.packs / pc.PACK
        self.assertTrue((root / "cards/cosmos-22139477/audiocoffee-cosmic-space-138116.card.json").is_file())
        self.assertEqual(list(root.rglob("*.part")), [])
        counts = json.loads((root / "collection.card.json").read_text())["collection_info"]["counts"]
        self.assertEqual(counts, {"sprite": 3, "audio": 2, "audio/music/track": 2})  # the tagged stand-in card has no kind

    def test_a_failed_validation_promotes_nothing(self):
        with mock.patch.object(pc.subprocess, "run", return_value=subprocess.CompletedProcess([], 1, "FAIL card", "")):
            with self.assertRaises(SystemExit):
                self.run_main()
        root = self.packs / pc.PACK
        self.assertEqual(list(root.rglob("*.part")), [])
        self.assertFalse((root / "cards/cosmos-22139477/audiocoffee-cosmic-space-138116.card.json").exists())

    def test_names_with_underscores_short_tracks_and_bare_names(self):
        self.assertEqual(pc.split_name("the_mountain-dark-ambient-117219"), ("the_mountain", ["dark", "ambient"]))
        self.assertEqual(pc.split_name("lullaby-218734"), (None, ["lullaby"]))
        card = pc.track_card("bare/lullaby-218734.mp3", self.packs / pc.PACK / "pack.json", self.collection, "2026-11-03",
                             {**FACTS, "duration_s": 8.0}, "2026-12-02T00:00:00+00:00")
        self.assertEqual((card["title"], card["subkind"]), ("Lullaby", "music/stinger"))
        self.assertNotIn("vendor", card["audio"])

    def test_one_card_per_uncarded_track(self):
        """A tagged card from the CLAP pass is kept; every other song gets its own card."""
        self.assertEqual(sorted(self.cards()), ["Cosmic space", "Weightlessness"])

    def test_card_names_the_song_artist_and_playlist(self):
        path, card = self.cards()["Weightlessness"]
        self.assertEqual(card["id"], f"t1:{pc.PACK}/zen-meditation-23032217/sergequadrado-weightlessness-213970@2026-11-03")
        self.assertEqual(path, self.packs / pc.PACK / "cards/zen-meditation-23032217/sergequadrado-weightlessness-213970.card.json")
        self.assertEqual((card["status"], card["kind"], card["subkind"], card["collection"]), ("measured", "audio", "music/track", self.collection))
        self.assertEqual(card["audio"]["duration_s"], 132.4)
        self.assertEqual(card["audio"]["vendor"], {"composer": "sergequadrado"})
        self.assertEqual(card["describe"]["keywords"], ["weightlessness", "zen", "meditation", "sergequadrado"])
        self.assertEqual(card["audio"]["search_notes"], "zen meditation track · by sergequadrado · 2:12")
        self.assertEqual(card["source"]["files"][0]["path"], "zen-meditation-23032217/sergequadrado-weightlessness-213970.mp3")

    def test_ids_match_the_clap_card_step(self):
        """build_audio_cards.kebab names the same file the same way, so its later pass replaces these cards."""
        source = (Path(pc.__file__).parent / "build_audio_cards.py").read_text()
        theirs = {}
        exec(compile(ast.Module([n for n in ast.parse(source).body if isinstance(n, ast.FunctionDef) and n.name == "kebab"], []), "kebab", "exec"),
             {"re": re}, theirs)  # numpy-free: only their kebab, not the module
        for name in ("Cosmos 22139477/AudioCoffee_cosmic space-1", "zen-meditation-23032217/sergequadrado-weightlessness-213970"):
            self.assertEqual(pc.kebab(name), theirs["kebab"](name))

    @unittest.skipIf(not VALIDATOR_BUILT, "contracts dist not built")
    def test_cards_pass_the_card_schema(self):
        paths = []
        for path, card in self.cards().values():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(card))
            paths.append(str(path))
        r = subprocess.run(["node", str(pc.VALIDATOR), "--paths-stdin"], input=json.dumps(paths), capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_measure_recovers_peak_when_diagnostics_include_non_utf8_metadata(self):
        run = subprocess.run

        def fake_tool(command, **options):
            if command[0] == "ffprobe":
                probe = '{"streams":[{"sample_rate":"44100","channels":2}],"format":{"duration":"2.0"}}'
                return subprocess.CompletedProcess(command, 0, probe, "")
            stderr = b" title: bad \xee tag\nmax_volume: -12.0 dB\n"
            return run([sys.executable, "-I", "-c", f"import sys; sys.stderr.buffer.write({stderr!r})"], **options)

        with mock.patch.object(pc.subprocess, "run", side_effect=fake_tool):
            facts = pc.measure(self.packs / "synthetic.wav", local_only=True)
        self.assertEqual(facts, {"duration_s": 2.0, "sample_rate": 44100, "channels": 2, "peak_dbfs": -12.0})

    @unittest.skipIf(not HAS_FFMPEG, "ffmpeg not installed")
    def test_measure_reads_duration_rate_channels_and_peak(self):
        tone = self.packs / "tone.mp3"
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=2:sample_rate=44100",
                        "-ac", "2", str(tone)], check=True)
        facts = pc.measure(tone)
        self.assertAlmostEqual(facts["duration_s"], 2.0, delta=0.1)
        self.assertEqual((facts["sample_rate"], facts["channels"]), (44100, 2))
        self.assertLess(facts["peak_dbfs"], 0.5)


if __name__ == "__main__":
    unittest.main()
