"""Tests use synthetic WAVs and never open a vendor bundle."""

import importlib.util
import json
import os
import shutil
import struct
import subprocess
import sys
import time
import unittest
import wave
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
sys.path.insert(0, str(HERE))
import sfx_library

LICENCE = "LicenseRef-Sonniss-GDC"
PACK = "sonniss-fixture"
RELATIVE = "Example - Clocks/CLOCKTick_Mantel Clock Slow_Example_Clocks.wav"
NEEDS_VALIDATOR = unittest.skipUnless(
    (REPO / "packages/contracts/dist/bin/validate-cards.js").is_file() and shutil.which("node")
    and shutil.which("ffmpeg") and shutil.which("ffprobe"),
    "requires the built Contracts validator and local ffmpeg tools",
)
NEEDS_AUDIO_ENV = unittest.skipUnless(
    importlib.util.find_spec("numpy") and importlib.util.find_spec("PIL"),
    "requires the audio test environment",
)


class SonnissCollectionRightsTests(unittest.TestCase):
    def test_rebuild_carries_private_pack_confirmation_without_model_uses(self):
        sys.path.insert(0, str(REPO / "scripts/assets"))
        import build_collection_cards as builder

        with TemporaryDirectory() as temporary:
            manifest_path = Path(temporary) / "pack.json"
            version = {"added": "2026-11-02"}
            manifest = {"id": PACK, "vendor": "sonniss", "title": "Synthetic library", "category": "audio",
                        "license": LICENCE, "current": "v1", "versions": {"v1": version}}
            manifest_path.write_text(json.dumps(manifest))
            table = builder.load_table()
            original = builder.card(manifest_path, {}, table, None)
            self.assertEqual(original["rights"]["uses"], ["vision-input"])

            version["usage_rights"] = {
                "uses": ["in-game", "derive", "vision-input", "audio-input"],
                "audience": "private", "redistribution": "none", "processing": "local-only",
                "confirmed_by": "kevin (standing rule 2026-11-01: owned packs usable in the private family project)",
                "confirmed_on": "2026-11-02",
            }
            manifest_path.write_text(json.dumps(manifest))
            rebuilt = builder.card(manifest_path, {}, table, original)
            rights = rebuilt["rights"]
            self.assertEqual(set(rights["uses"]), {"in-game", "edit-audio"})
            self.assertEqual(rights["redistribution"], "none")
            self.assertEqual(rights["audience"], "private")
            self.assertEqual(rights["processing"], "local-only")
            self.assertNotIn("confirmed_by", rights["basis"][0])
            self.assertEqual(builder.card(manifest_path, {}, table, rebuilt), rebuilt)

            del version["usage_rights"]
            manifest_path.write_text(json.dumps(manifest))
            self.assertEqual(builder.card(manifest_path, {}, table, rebuilt)["rights"], original["rights"])


class SonnissCardTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.library = Path(temporary.name)
        self.packs = self.library / "packs"
        self.pack = self.packs / PACK
        self.extracted = self.pack / "v1" / "extracted"
        self.extracted.mkdir(parents=True)
        (self.library / "catalog.json").write_text(json.dumps({
            "packs": [{"id": PACK, "category": "audio", "artist": "sonniss"}],
        }))
        manifest = self.pack / "pack.json"
        manifest.write_text(json.dumps({"current": "v1", "license": LICENCE}))
        old = time.time() - 25 * 3600
        os.utime(manifest, (old, old))
        original = REPO / "packages/contracts/fixtures/cards/collection-sidetrax-pack-60-battle.json"
        collection = json.loads(original.read_text())
        collection.update(id=f"t1:{PACK}@v1", status="tagged", title="Synthetic library", license=LICENCE)
        vendor, default, _ = collection["rights"]["basis"]
        vendor.update(license=LICENCE, ref="Licence.txt", uses=["in-game", "placeholder", "edit-audio", "vision-input"],
                      forbids=["derive-audio"], note="Synthetic fixture for a NoAI collection.")
        collection["rights"]["basis"] = [vendor, default]
        collection["describe"] = {"description": "Synthetic sound-effect library.", "style_family": "any"}
        collection["collection_info"] = {"vendor": "sonniss", "version": "v1", "origin": "bundle",
                                         "counts": {"audio": 1}}
        self.collection = self.pack / "collection.card.json"
        self.collection.write_text(json.dumps(collection))

    def wav(self, relative, amplitude=2000):
        path = self.extracted / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        with wave.open(str(path), "wb") as sound:
            sound.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
            sound.writeframes(struct.pack("<1600h", *([amplitude, -amplitude] * 800)))
        return path

    def command(self, *args):
        return subprocess.run(
            [sys.executable, "-I", str(HERE / "sfx_library.py"), "--packs", str(self.packs), *args],
            capture_output=True, text=True, timeout=120,
        )

    def audit(self, *args):
        return subprocess.check_output(
            [sys.executable, "-I", str(REPO / "scripts/assets/audit.py"),
             "--library", str(self.library), "--downloads", *args],
            text=True,
        )

    def audit_pack(self):
        return json.loads(self.audit("--json"))["packs"][0]["missing"]

    @NEEDS_VALIDATOR
    def test_normal_command_writes_measured_cards_and_preserves_collection_rights(self):
        self.wav(RELATIVE)
        self.wav("Preview/Watermarked vendor sample.wav")
        self.wav("previews/Vendor sample.wav")
        original_rights = self.collection.read_bytes()
        self.assertEqual(self.audit_pack(), ["item-cards"])
        self.assertIn("ASSET-GAP item-cards", self.audit("--alerts", "24"))

        plan = self.command()
        self.assertEqual(plan.returncode, 0, plan.stderr)
        self.assertIn("item-cards", self.audit_pack())
        self.assertFalse((self.pack / "cards").exists())
        self.assertEqual(json.loads(plan.stdout)["missing"], 1)

        applied = self.command("--write")
        self.assertEqual(applied.returncode, 0, applied.stderr)
        self.assertEqual(json.loads(applied.stdout)["written"], 1)
        cards = sorted((self.pack / "cards").rglob("*.card.json"))
        clock = next(path for path in cards if "clock" in path.name)
        data = json.loads(clock.read_text())
        self.assertEqual(data["title"], "Mantel Clock Slow")
        self.assertEqual(data["subkind"], "sfx/foley")
        self.assertEqual(data["audio"]["ucs_cat_id"], "CLOCKTick")
        self.assertEqual(data["audio"]["sample_rate"], 8000)
        self.assertEqual(data["source"]["files"][0]["path"], RELATIVE)
        self.assertNotIn("rights", data)
        self.assertEqual(data["previews"], {})
        self.assertEqual(self.collection.read_bytes(), original_rights)
        self.assertEqual(self.audit_pack(), [])
        self.assertEqual(self.audit("--alerts", "24"), "")
        self.assertIn("Example - Clocks", (self.pack / "listing.txt").read_text())

        old_card = clock.read_bytes()
        replay = self.command("--write")
        self.assertEqual(replay.returncode, 0, replay.stderr)
        self.assertEqual(json.loads(replay.stdout)["written"], 0)
        self.assertEqual(json.loads(replay.stdout)["copies"], 0)
        self.assertEqual(clock.read_bytes(), old_card)
        self.assertEqual({path.name for path in self.pack.iterdir()}, {"v1", "pack.json", "collection.card.json", "cards", "listing.txt"})

    def write_filelist(self):
        source = self.wav(RELATIVE)
        sheet = self.extracted / "Filelist.xlsx"
        data = [
            ["FILENAME", "LIBRARY NAME", "SUPPLIER", "URL"],
            [source.name, "Synthetic sheet library", "Synthetic supplier", "https://example.invalid/unused"],
        ]
        rows = []
        for number, values in enumerate(data, 1):
            cells = "".join(f'<c r="{column}{number}" t="inlineStr"><is><t>{value}</t></is></c>'
                            for column, value in zip("ABCD", values, strict=True))
            rows.append(f'<row r="{number}">{cells}</row>')
        with zipfile.ZipFile(sheet, "w") as archive:
            archive.writestr(
                "xl/worksheets/sheet1.xml",
                '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
                + "".join(rows) + "</sheetData></worksheet>",
            )
        return source, sheet

    def test_filelist_reads_only_vendor_metadata(self):
        source, sheet = self.write_filelist()
        self.assertEqual(sfx_library.read_filelist(sheet)[source.name.casefold()],
                         ("Synthetic supplier", "Synthetic sheet library"))
        self.assertNotIn("example.invalid", repr(sfx_library.read_filelist(sheet)))

    def test_short_vendor_category_classifies_without_an_invalid_catid(self):
        _, _, _, ucs = sfx_library.names_for(Path("Example - UI/UIAlert_Soft Ping_Example_UI.wav"), {})
        self.assertEqual(ucs["subkind"], "sfx/ui")
        self.assertIsNone(ucs["ucs_cat_id"])

    @NEEDS_VALIDATOR
    def test_filelist_metadata_is_published_in_cards_and_listings(self):
        self.write_filelist()
        result = self.command("--write")
        self.assertEqual(result.returncode, 0, result.stderr)
        card = next((self.pack / "cards").rglob("*.card.json")).read_text()
        self.assertIn("Synthetic sheet library", card)
        self.assertIn("Synthetic supplier", card)
        self.assertNotIn("example.invalid", card)

    @NEEDS_VALIDATOR
    def test_identical_source_aliases_make_one_card_without_moving_an_existing_source(self):
        existing = "Library \uf027/First sound.wav"
        self.wav(existing)
        first = self.command("--write")
        self.assertEqual(first.returncode, 0, first.stderr)
        old_card = next((self.pack / "cards").rglob("*.card.json"))
        original = json.loads(old_card.read_text())

        self.wav("Library _/First sound.wav")
        self.wav("Library _/Second sound.wav")
        self.wav("Library \uf027/Second sound.wav")
        applied = self.command("--write")
        self.assertEqual(applied.returncode, 0, applied.stderr)
        self.assertEqual(json.loads(applied.stdout)["written"], 1)
        self.assertEqual(json.loads(applied.stdout)["copies"], 2)
        updated = json.loads(old_card.read_text())
        copy = updated["source"]["files"].pop()
        self.assertEqual((copy["path"], copy["role"]), ("Library _/First sound.wav", "companion"))
        self.assertEqual(updated, original)
        cards = list((self.pack / "cards").rglob("*.card.json"))
        self.assertEqual(len(cards), 2)
        # A file no card lists is a separate, silent entry in the catalogue.
        listed = {file["path"] for card in cards for file in json.loads(card.read_text())["source"]["files"]}
        self.assertEqual(listed, {path.relative_to(self.extracted).as_posix() for path in self.extracted.rglob("*.wav")})

        replay = self.command("--write")
        self.assertEqual(replay.returncode, 0, replay.stderr)
        self.assertEqual(json.loads(replay.stdout)["written"], 0)

    @NEEDS_VALIDATOR
    def test_colliding_normalized_ids_publish_nothing(self):
        self.wav("Example - Clocks/Metal hit.wav")
        self.wav("Example - Clocks/Metal-hit.wav", amplitude=3000)
        result = self.command("--write")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("collide as card IDs", result.stderr)
        self.assertFalse((self.pack / "cards").exists())
        self.assertFalse((self.pack / "listing.txt").exists())

    @NEEDS_VALIDATOR
    def test_existing_id_is_reserved_even_when_the_card_uses_another_path(self):
        self.wav("Example - Clocks/Metal hit.wav")
        first = self.command("--write")
        self.assertEqual(first.returncode, 0, first.stderr)
        original = next((self.pack / "cards").rglob("*.card.json"))
        original_bytes = original.read_bytes()
        renamed = self.pack / "cards" / "editor-named.card.json"
        original.rename(renamed)

        self.wav("Example - Clocks/Metal-hit.wav", amplitude=3000)
        result = self.command("--write")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("collide as card IDs", result.stderr)
        self.assertFalse(original.exists())
        self.assertEqual(renamed.read_bytes(), original_bytes)

    def test_unmanaged_listing_is_preserved(self):
        listing = self.pack / "listing.txt"
        listing.write_text("An operator’s notes\n")
        with self.assertRaisesRegex(ValueError, "does not belong"):
            sfx_library.publish(self.pack, [])
        self.assertEqual(listing.read_text(), "An operator’s notes\n")

    @NEEDS_VALIDATOR
    def test_current_extracted_directory_cannot_alias_another_version(self):
        current = self.extracted
        current.rmdir()
        self.extracted = self.pack / "v0" / "extracted"
        self.wav(RELATIVE)
        current.symlink_to(self.extracted, target_is_directory=True)
        result = self.command()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("current extracted audio aliases another directory", result.stderr)
        self.assertFalse((self.pack / "cards").exists())

    @NEEDS_AUDIO_ENV
    def test_model_tasks_exclude_the_noai_pack_and_its_prior_sidecar(self):
        import analyze
        import build_audio_cards

        self.wav(RELATIVE)
        sidecar = self.pack / "v1" / "analysis" / Path(RELATIVE).with_suffix(".analysis.json")
        sidecar.parent.mkdir(parents=True)
        sidecar.write_text(json.dumps({"file": RELATIVE}))
        with patch.object(sfx_library.name_tags, "is_metadata_only", return_value=False):
            self.assertEqual(len(analyze.audio_files(self.packs, [PACK])), 1)
            self.assertEqual(len(build_audio_cards.load(self.packs, [PACK])), 1)
        self.assertEqual(analyze.audio_files(self.packs, [PACK]), [])
        self.assertEqual(build_audio_cards.load(self.packs, [PACK]), [])


if __name__ == "__main__":
    unittest.main()
