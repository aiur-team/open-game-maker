"""Tests for the coverage report: what a pre-processing run put on the cards, per pack and per field.

The ticket asks for "coverage per pack"; these tests pin the three ways such a report lies — counting an empty field as
covered, averaging a short pack away behind a healthy one, and calling a loop pack finished when nothing says what
loops.
"""

import json
import hashlib
import contextlib
import io
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import card_coverage as cov


def music_card(subkind="music/track"):
    return {
        "schema": "ogm.asset-card/1.0",
        "card_type": "asset",
        "kind": "audio",
        "subkind": subkind,
        "audio": {
            "duration_s": 132.0,
            "tempo_bpm": 92.0,
            "key": "Am",
            "energy": 0.42,
            "loopable": False,
            "loop_points": {"start_s": 0.5, "end_s": 64.0},
        },
        "previews": {"waveform": "previews/ab/abcdef0123456789-waveform.png", "clip": "previews/ab/abcdef0123456789-clip.ogg"},
        "describe": {
            "moods": ["calm"],
            "genre": ["ambient"],
            "instruments": ["piano"],
            "keywords": ["ambient"],
        },
    }


def sfx_card():
    return {
        "schema": "ogm.asset-card/1.0",
        "card_type": "asset",
        "kind": "audio",
        "subkind": "sfx/weapon",
        "audio": {"duration_s": 0.8, "ucs_cat_id": "WEAPSwd", "variation_group": "weapons/sword-slice"},
        "previews": {"waveform": "previews/cd/cdef012345678901-waveform.png", "clip": "previews/cd/cdef012345678901-clip.ogg"},
        "describe": {"objects": ["sword"], "keywords": ["sword", "slice"]},
    }


def indexed_music(pack, version="v1", filename="song.ogg", content=b"audio"):
    return {"id": f"t1:{pack}/song@{version}", "card_type": "asset", "kind": "audio", "subkind": "music/loop",
            "status": "tagged", "library_root": "packs/" + pack,
            "source": {"files": [{"path": filename, "role": "primary", "sha256": "sha256:" + hashlib.sha256(content).hexdigest()}]},
            "resolved": {"rights": {"uses": ["in-game"]}}}


def without(card, path):
    """Return the card with one dotted field removed, the way a pack the model never reached comes out."""
    head, _, tail = path.rpartition(".")
    node = card
    for part in head.split("."):
        node = node[part]
    node.pop(tail, None)
    return card


class PresentTests(unittest.TestCase):
    def test_an_empty_list_is_not_coverage(self):
        """`moods: []` tells a search nothing; counting it would hide a pack the model never reached."""
        self.assertFalse(cov.present({"describe": {"moods": []}}, "describe.moods"))

    def test_null_and_missing_are_not_coverage(self):
        self.assertFalse(cov.present({"audio": {"tempo_bpm": None}}, "audio.tempo_bpm"))
        self.assertFalse(cov.present({"audio": {}}, "audio.tempo_bpm"))
        self.assertFalse(cov.present({}, "audio.tempo_bpm"))

    def test_zero_and_false_are_coverage(self):
        """A measured 0.0 or a false flag is an answer the run produced, not a gap."""
        self.assertTrue(cov.present({"audio": {"energy": 0.0}}, "audio.energy"))
        self.assertTrue(cov.present({"audio": {"loopable": False}}, "audio.loopable"))

    def test_kind_comes_from_the_card_subkind_not_the_pack_name(self):
        """One pack can hold both kinds; the report groups by what the card says it is."""
        self.assertEqual(cov.kind_of(music_card("music/loop")), "music")
        self.assertEqual(cov.kind_of(sfx_card()), "sfx")

    def test_index_check_requires_a_music_asset_not_just_a_collection(self):
        with tempfile.TemporaryDirectory() as tmp:
            packs = Path(tmp)
            pack = packs / "abstraction-music-loop-example"
            extracted = pack / "v1" / "extracted"
            extracted.mkdir(parents=True)
            (pack / "pack.json").write_text(json.dumps({"current": "v1"}))
            (extracted / "song.ogg").write_bytes(b"audio")
            index = {"cards": [{"card_type": "collection", "library_root": "packs/" + pack.name}]}
            self.assertEqual(cov.missing_indexed_music_packs(packs, index), [pack.name])
            card = indexed_music(pack.name)
            index["cards"].append({**card, "status": "quarantined"})
            rows = [(pack.name, card, "music")]
            self.assertEqual(cov.missing_indexed_music_packs(packs, index, rows), [pack.name])
            index["cards"][-1]["status"] = "draft"
            self.assertEqual(cov.missing_indexed_music_packs(packs, index, rows), [pack.name])
            index["cards"][-1]["status"] = "tagged"
            self.assertEqual(cov.missing_indexed_music_packs(packs, index, rows), [])
            index["cards"][-1]["collection"] = "collection-id"
            index["collections"] = {"collection-id": {"status": "quarantined"}}
            self.assertEqual(cov.missing_indexed_music_packs(packs, index, rows), [pack.name])

    def test_index_check_includes_mixed_packs_with_music_analysis(self):
        with tempfile.TemporaryDirectory() as tmp:
            packs = Path(tmp)
            pack = packs / "mixed-audio"
            analysis = pack / "v1" / "analysis"
            analysis.mkdir(parents=True)
            (pack / "pack.json").write_text(json.dumps({"current": "v1"}))
            extracted = pack / "v1" / "extracted"
            extracted.mkdir()
            (extracted / "song.ogg").write_bytes(b"audio")
            (analysis / "song.analysis.json").write_text(json.dumps({"music": True, "file": "song.ogg", "sha256": hashlib.sha256(b"audio").hexdigest()}))
            self.assertEqual(cov.missing_indexed_music_packs(packs, {"cards": []}), [pack.name])

    def test_only_current_music_sidecar_overrides_reviewed_effect(self):
        with tempfile.TemporaryDirectory() as tmp:
            packs = Path(tmp)
            pack = packs / "mixed-audio"
            analysis = pack / "v1" / "analysis"
            extracted = pack / "v1" / "extracted"
            analysis.mkdir(parents=True)
            extracted.mkdir()
            (pack / "pack.json").write_text(json.dumps({"current": "v1"}))
            (extracted / "song.ogg").write_bytes(b"audio")
            effect = {**sfx_card(), "card_type": "asset", "status": "reviewed", "id": "t1:mixed-audio/song@v1",
                      "source": {"files": [{"path": "song.ogg", "role": "primary", "sha256": "sha256:" + hashlib.sha256(b"audio").hexdigest()}]}}
            rows = [(pack.name, effect, "sfx")]
            self.assertEqual(cov.missing_indexed_music_packs(packs, {"cards": []}, rows), [])
            sidecar = analysis / "song.analysis.json"
            sidecar.write_text(json.dumps({"music": True, "file": "song.ogg", "sha256": hashlib.sha256(b"old").hexdigest()}))
            self.assertEqual(cov.missing_indexed_music_packs(packs, {"cards": []}, rows), [])
            sidecar.write_text(json.dumps({"music": True, "file": "song.ogg", "sha256": hashlib.sha256(b"audio").hexdigest()}))
            self.assertEqual(cov.missing_indexed_music_packs(packs, {"cards": []}, rows), [pack.name])

    def test_index_check_includes_music_cards_and_collection_counts(self):
        with tempfile.TemporaryDirectory() as tmp:
            packs = Path(tmp)
            for name in ("from-card", "from-count"):
                pack = packs / name
                pack.mkdir()
                (pack / "pack.json").write_text(json.dumps({"current": "v1"}))
            (packs / "from-count" / "collection.card.json").write_text(
                json.dumps({"collection_info": {"counts": {"audio/music/track": 2}}})
            )
            extracted = packs / "from-card" / "v1" / "extracted"
            extracted.mkdir(parents=True)
            (extracted / "song.ogg").write_bytes(b"audio")
            rows = [("from-card", indexed_music("from-card"), "music")]
            self.assertEqual(cov.missing_indexed_music_packs(packs, {"cards": []}, rows), ["from-card", "from-count"])

    def test_index_check_uses_manifest_music_hints_for_uncarded_packs(self):
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / "unrecognised-pack"
            extracted = pack / "v1" / "extracted"
            extracted.mkdir(parents=True)
            (pack / "pack.json").write_text(json.dumps({"current": "v1", "hints": {"style": ["dungeon music"]}}))
            (extracted / "song.ogg").write_bytes(b"audio")
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": []}), [pack.name])

    def test_index_check_fails_closed_for_unclassified_audio_in_a_mixed_pack(self):
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / "mixed-pack"
            extracted = pack / "v1" / "extracted"
            extracted.mkdir(parents=True)
            (pack / "pack.json").write_text(json.dumps({"current": "v1"}))
            (extracted / "unknown.ogg").write_bytes(b"audio")
            (extracted / "song.ogg").write_bytes(b"audio")
            music = indexed_music("mixed-pack")
            index = {"cards": [music]}
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), index), ["mixed-pack"])
            card = {**sfx_card(), "card_type": "asset", "status": "reviewed", "id": "t1:mixed-pack/effect@v1", "kind": "audio", "source": {"files": [{"path": "unknown.ogg", "role": "primary", "sha256": "sha256:" + hashlib.sha256(b"audio").hexdigest()}]}}
            guessed = {**card, "status": "tagged"}
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), index, [("mixed-pack", guessed, "sfx"), ("mixed-pack", music, "music")]), ["mixed-pack"])
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), index, [("mixed-pack", card, "sfx"), ("mixed-pack", music, "music")]), [])
            card["status"] = "rejected"
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), index, [("mixed-pack", card, "sfx"), ("mixed-pack", music, "music")]), ["mixed-pack"])

    def test_index_check_reports_audio_pack_without_a_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / "unmanifested"
            pack.mkdir()
            (pack / "unknown.ogg").write_bytes(b"audio")
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": []}), ["unmanifested"])

    def test_index_check_rejects_stale_and_restricted_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / "mixed-pack"
            extracted = pack / "v2" / "extracted"
            analysis = pack / "v2" / "analysis"
            extracted.mkdir(parents=True)
            analysis.mkdir()
            (pack / "pack.json").write_text(json.dumps({"current": "v2", "title": "Music"}))
            (pack / "collection.card.json").write_text(json.dumps({"collection_info": {"counts": {"audio/music/track": 1}}}))
            (extracted / "song.ogg").write_bytes(b"audio")
            (extracted / "unknown.ogg").write_bytes(b"new")
            (analysis / "unknown.analysis.json").write_text(json.dumps({"file": "unknown.ogg", "music": False, "sha256": hashlib.sha256(b"old").hexdigest()}))
            current = indexed_music(pack.name, version="v2")
            old = indexed_music(pack.name, version="v1")
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [old]}, [(pack.name, old, "music")]), [pack.name])
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [current]}, [(pack.name, current, "music")]), [pack.name])
            (analysis / "unknown.analysis.json").write_text(json.dumps({"file": "unknown.ogg", "music": False, "sha256": hashlib.sha256(b"new").hexdigest()}))
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [current]}, [(pack.name, current, "music")]), [pack.name])
            effect = {**sfx_card(), "card_type": "asset", "status": "reviewed", "id": f"t1:{pack.name}/effect@v2",
                      "source": {"files": [{"path": "unknown.ogg", "role": "primary", "sha256": "sha256:" + hashlib.sha256(b"new").hexdigest()}]}}
            rows = [(pack.name, current, "music"), (pack.name, effect, "sfx")]
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [old]}, rows), [pack.name])
            restricted = {**current, "resolved": {"rights": {"uses": ["vision-input"]}}}
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [restricted]}, rows), [])
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [current]}, rows), [])
            newer = {**current, "describe": {"moods": ["dark"]}}
            newer_rows = [(pack.name, newer, "music"), (pack.name, effect, "sfx")]
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [current]}, newer_rows), [pack.name])
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [newer]}, newer_rows), [])
            newer_provenance = {**current, "provenance": {"describe.moods": {"by": "human"}}}
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [current]}, [(pack.name, newer_provenance, "music"), (pack.name, effect, "sfx")]), [pack.name])
            newer_preview = {**current, "previews": {"clip": "private/previews/current.ogg"}}
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [current]}, [(pack.name, newer_preview, "music"), (pack.name, effect, "sfx")]), [pack.name])

    def test_music_word_in_sound_effect_pack_does_not_imply_a_music_track(self):
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / "menu-sounds"
            extracted = pack / "v1" / "extracted"
            extracted.mkdir(parents=True)
            (pack / "pack.json").write_text(json.dumps({"current": "v1", "title": "Music menu sound effects"}))
            (extracted / "click.ogg").write_bytes(b"audio")
            card = {**sfx_card(), "card_type": "asset", "status": "reviewed", "id": "t1:menu-sounds/click@v1", "source": {"files": [{"path": "click.ogg", "role": "primary", "sha256": "sha256:" + hashlib.sha256(b"audio").hexdigest()}]}}
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": []}, [(pack.name, card, "sfx")]), [])

    def test_index_check_requires_each_identified_music_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / "mixed-pack"
            extracted = pack / "v1" / "extracted"
            extracted.mkdir(parents=True)
            (pack / "pack.json").write_text(json.dumps({"current": "v1"}))
            for name in ("song.ogg", "other.ogg"):
                (extracted / name).write_bytes(b"audio")
            first = indexed_music(pack.name)
            second = indexed_music(pack.name, filename="other.ogg")
            second["id"] = "t1:mixed-pack/other@v1"
            rows = [(pack.name, first, "music"), (pack.name, second, "music")]
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [first]}, rows), [pack.name])
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [first, second]}, rows), [])
            metadata_only = {**second, "source": {"files": [{**second["source"]["files"][0], "role": "metadata"}]}}
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [first, metadata_only]}, [(pack.name, first, "music"), (pack.name, metadata_only, "music")]), [pack.name])

    def test_index_check_handles_roleless_primary_and_missing_companion(self):
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / "mixed-pack"
            extracted = pack / "v1" / "extracted"
            extracted.mkdir(parents=True)
            (pack / "pack.json").write_text(json.dumps({"current": "v1"}))
            (extracted / "song.ogg").write_bytes(b"audio")
            card = indexed_music(pack.name)
            card["source"]["files"][0].pop("role")
            rows = [(pack.name, card, "music")]
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [card]}, rows), [])
            for role in ("companion", "texture"):
                card["source"]["files"][0]["role"] = role
                self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [card]}, rows), [pack.name])
            card["source"]["files"][0].pop("role")
            card["source"]["files"].append({"path": "cut.ogg", "role": "companion", "sha256": "sha256:" + hashlib.sha256(b"audio").hexdigest()})
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [card]}, rows), [pack.name])

    def test_index_check_reports_source_changed_during_scan(self):
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / "music-pack"
            extracted = pack / "v1" / "extracted"
            extracted.mkdir(parents=True)
            (pack / "pack.json").write_text(json.dumps({"current": "v1"}))
            source = extracted / "song.ogg"
            source.write_bytes(b"audio")
            card = indexed_music(pack.name)
            original = cov.file_identity
            calls = 0
            def changing(path):
                nonlocal calls
                value = original(path)
                if path == source.resolve():
                    calls += 1
                    if calls > 1:
                        return (*value[:-1], value[-1] + 1)
                return value
            with mock.patch.object(cov, "file_identity", side_effect=changing):
                self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [card]}, [(pack.name, card, "music")]), [pack.name])

    def test_index_check_reports_manifest_changed_during_scan(self):
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / "music-pack"
            extracted = pack / "v1" / "extracted"
            extracted.mkdir(parents=True)
            manifest = pack / "pack.json"
            manifest.write_text(json.dumps({"current": "v1"}))
            (extracted / "song.ogg").write_bytes(b"audio")
            card = indexed_music(pack.name)
            original = cov.file_identity
            calls = 0
            def changing(path):
                nonlocal calls
                value = original(path)
                if path == manifest:
                    calls += 1
                    if calls > 1:
                        return (*value[:-1], value[-1] + 1)
                return value
            with mock.patch.object(cov, "file_identity", side_effect=changing):
                self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [card]}, [(pack.name, card, "music")]), [pack.name])

    def test_known_music_pack_cannot_hide_a_track_as_an_effect(self):
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / "abstraction-music-loop-example"
            extracted = pack / "v1" / "extracted"
            extracted.mkdir(parents=True)
            (pack / "pack.json").write_text(json.dumps({"current": "v1"}))
            for name in ("song.ogg", "other.ogg"):
                (extracted / name).write_bytes(b"audio")
            music = indexed_music(pack.name)
            effect = {**sfx_card(), "card_type": "asset", "status": "reviewed", "id": f"t1:{pack.name}/other@v1",
                      "source": {"files": [{"path": "other.ogg", "role": "primary", "sha256": "sha256:" + hashlib.sha256(b"audio").hexdigest()}]}}
            rows = [(pack.name, music, "music"), (pack.name, effect, "sfx")]
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [music]}, rows), [pack.name])

    def test_index_check_rejects_stale_collection_rights(self):
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / "music-pack"
            extracted = pack / "v1" / "extracted"
            extracted.mkdir(parents=True)
            (pack / "pack.json").write_text(json.dumps({"current": "v1", "title": "Music"}))
            (extracted / "song.ogg").write_bytes(b"audio")
            parent = {"id": "t1:music-pack@v1", "status": "tagged", "rights": {"uses": ["vision-input"]}}
            (pack / "collection.card.json").write_text(json.dumps(parent))
            card = {**indexed_music(pack.name), "collection": parent["id"]}
            stale_parent = {**parent, "rights": {"uses": ["in-game"]}}
            index = {"cards": [card], "collections": {parent["id"]: stale_parent}}
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), index, [(pack.name, card, "music")]), [pack.name])
            parent["rights"] = {"uses": ["in-game"]}
            (pack / "collection.card.json").write_text(json.dumps(parent))
            index["collections"][parent["id"]] = parent
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), index, [(pack.name, card, "music")]), [])

    def test_indexed_field_report_excludes_superseded_and_draft_cards(self):
        with tempfile.TemporaryDirectory() as tmp:
            packs = Path(tmp)
            pack = packs / "mixed-pack"
            pack.mkdir()
            (pack / "pack.json").write_text(json.dumps({"current": "v2"}))
            current = {**indexed_music(pack.name, version="v2"), **music_card()}
            old = {**indexed_music(pack.name, version="v1"), **without(music_card(), "describe.moods")}
            draft = {**indexed_music(pack.name, version="v2"), **without(music_card(), "describe.moods"),
                     "id": "t1:mixed-pack/draft@v2", "status": "draft"}
            rows = [(pack.name, current, "music"), (pack.name, old, "music"), (pack.name, draft, "music")]
            selected = cov.indexed_current_rows(packs, {"cards": [current, old, draft]}, rows)
            self.assertEqual([card["id"] for _, card, _ in selected], [current["id"]])
            self.assertEqual(cov.summarise(selected, min_coverage=1)["packs"][pack.name]["short"], [])

    def test_indexed_field_report_excludes_orphaned_sources(self):
        with tempfile.TemporaryDirectory() as tmp:
            packs = Path(tmp)
            pack = packs / "mixed-pack"
            extracted = pack / "v1" / "extracted"
            extracted.mkdir(parents=True)
            (pack / "pack.json").write_text(json.dumps({"current": "v1"}))
            (extracted / "song.ogg").write_bytes(b"audio")
            current = {**indexed_music(pack.name), **music_card()}
            orphan = {**indexed_music(pack.name, filename="missing.ogg"), **without(music_card(), "describe.moods"),
                      "id": "t1:mixed-pack/missing@v1"}
            rows = [(pack.name, current, "music"), (pack.name, orphan, "music")]
            index = {"cards": [current, orphan]}
            accepted = set()
            self.assertEqual(cov.missing_indexed_music_packs(packs, index, rows, accepted), [pack.name])
            self.assertEqual([card["id"] for _, card, _ in cov.indexed_current_rows(packs, index, rows, accepted)], [current["id"]])

    def test_indexed_field_report_excludes_replaced_sources(self):
        with tempfile.TemporaryDirectory() as tmp:
            packs = Path(tmp)
            pack = packs / "mixed-pack"
            extracted = pack / "v1" / "extracted"
            extracted.mkdir(parents=True)
            (pack / "pack.json").write_text(json.dumps({"current": "v1"}))
            (extracted / "song.ogg").write_bytes(b"audio")
            changed = extracted / "other.ogg"
            changed.write_bytes(b"replacement")
            current = {**indexed_music(pack.name), **music_card()}
            stale = {**indexed_music(pack.name, filename="other.ogg"), **music_card(), "id": "t1:mixed-pack/other@v1"}
            rows = [(pack.name, current, "music"), (pack.name, stale, "music")]
            index = {"cards": [current, stale]}
            accepted = set()
            self.assertEqual(cov.missing_indexed_music_packs(packs, index, rows, accepted), [pack.name])
            self.assertEqual([card["id"] for _, card, _ in cov.indexed_current_rows(packs, index, rows, accepted)], [current["id"]])
            changed.write_bytes(b"audio")
            accepted = set()
            self.assertEqual(cov.missing_indexed_music_packs(packs, index, rows, accepted), [])
            self.assertEqual(len(cov.indexed_current_rows(packs, index, rows, accepted)), 2)

    def test_index_check_requires_explicit_alternate_audio_sources(self):
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / "music-pack"
            extracted = pack / "v1" / "extracted"
            extracted.mkdir(parents=True)
            (pack / "pack.json").write_text(json.dumps({"current": "v1"}))
            (extracted / "song.ogg").write_bytes(b"audio")
            (extracted / "song.wav").write_bytes(b"alternate")
            card = indexed_music(pack.name)
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [card]}, [(pack.name, card, "music")]), [pack.name])
            wav_card = indexed_music(pack.name, filename="song.wav", content=b"alternate")
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [wav_card]}, [(pack.name, wav_card, "music")]), [pack.name])
            card["source"]["files"].append({**wav_card["source"]["files"][0], "role": "companion"})
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [card]}, [(pack.name, card, "music")]), [])
            (extracted / "Song.ogg").write_bytes(b"different")
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": [card]}, [(pack.name, card, "music")]), [pack.name])

    def test_index_check_reports_missing_music_extraction(self):
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / "music-pack"
            pack.mkdir()
            (pack / "pack.json").write_text(json.dumps({"current": "v1", "title": "Music", "category": "audio"}))
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": []}), [pack.name])

    def test_music_icon_pack_without_audio_is_not_a_music_pack(self):
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / "icons"
            pack.mkdir()
            (pack / "pack.json").write_text(json.dumps({"current": "v1", "title": "Music Icons", "category": "sprite"}))
            self.assertEqual(cov.missing_indexed_music_packs(Path(tmp), {"cards": []}), [])

    def test_index_check_makes_report_command_fail_for_missing_pack(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            pack = root / "packs" / "abstraction-music-loop-example"
            extracted = pack / "v1" / "extracted"
            extracted.mkdir(parents=True)
            (pack / "pack.json").write_text(json.dumps({"current": "v1"}))
            (extracted / "song.ogg").write_bytes(b"audio")
            cards = pack / "cards"
            cards.mkdir()
            fixture = cov.REPO / "packages/contracts/fixtures/cards/audio-sfx-kenney-rpg-book-open.json"
            shutil.copyfile(fixture, cards / "effect.card.json")
            (cards / "invalid-model.card.json").write_text(json.dumps({"kind": "model"}))
            index = root / "index.json"
            index.write_text(json.dumps({"version": 4, "built": "now", "cards": [], "collections": {}, "soundSets": [], "errors": [],
                                         "inputs": ["packs/abstraction-music-loop-example/cards/effect.card.json", "packs/abstraction-music-loop-example/cards/invalid-model.card.json"]}))
            result = subprocess.run([sys.executable, "-I", cov.__file__, "--packs", str(root / "packs"), "--check-index", str(index)], capture_output=True, text=True)
            self.assertEqual(result.returncode, 1)
            self.assertIn(pack.name, result.stderr)
            self.assertNotIn("audio card validation failed", result.stderr)
            result = subprocess.run([sys.executable, "-I", cov.__file__, "--packs", str(root / "packs"), "--check-index", str(index), "--json"], capture_output=True, text=True)
            self.assertEqual(result.returncode, 1)
            self.assertEqual(json.loads(result.stdout)["incomplete_packs"], [pack.name])
            bad_index = json.loads(index.read_text())
            bad_index["cards"] = [None]
            index.write_text(json.dumps(bad_index))
            result = subprocess.run([sys.executable, "-I", cov.__file__, "--packs", str(root / "packs"), "--check-index", str(index), "--json"], capture_output=True, text=True)
            self.assertEqual(result.returncode, 1)
            self.assertIn("card entries must be objects", json.loads(result.stdout)["error"])
            bad_index["cards"] = []
            index.write_text(json.dumps(bad_index))
            (pack / "pack.json").write_text("[]")
            result = subprocess.run([sys.executable, "-I", cov.__file__, "--packs", str(root / "packs"), "--check-index", str(index), "--json"], capture_output=True, text=True)
            self.assertEqual(result.returncode, 1)
            self.assertIn("invalid pack manifest", json.loads(result.stdout)["error"])
            (pack / "pack.json").write_text(json.dumps({"current": "v1"}))
            (cards / "effect.card.json").write_text(json.dumps({"kind": "audio"}))
            index.write_text(json.dumps(bad_index))
            result = subprocess.run([sys.executable, "-I", cov.__file__, "--packs", str(root / "packs"), "--check-index", str(index), "--json"], capture_output=True, text=True)
            self.assertEqual(result.returncode, 1)
            self.assertIn("audio card validation failed", json.loads(result.stdout)["error"])
            index.write_bytes(b"\xff")
            result = subprocess.run([sys.executable, "-I", cov.__file__, "--packs", str(root / "packs"), "--check-index", str(index), "--json"], capture_output=True, text=True)
            self.assertEqual(result.returncode, 1)
            self.assertIn("stale or invalid", json.loads(result.stdout)["error"])

    def test_index_freshness_checks_version_inputs_and_mtime(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            cards = root / "packs" / "pack" / "cards"
            cards.mkdir(parents=True)
            card = cards / "one.card.json"
            card.write_text("{}")
            path = root / "index.json"
            index = {"version": 4, "built": "now", "cards": [], "collections": {}, "soundSets": [], "errors": [],
                     "inputs": ["packs/pack/cards/one.card.json"]}
            path.write_text(json.dumps(index))
            self.assertTrue(cov.index_is_fresh(root, index, path))
            self.assertFalse(cov.index_is_fresh(root, {**index, "version": 3}, path))
            self.assertFalse(cov.index_is_fresh(root, {**index, "inputs": []}, path))
            later = path.stat().st_mtime_ns + 1_000_000_000
            os.utime(card, ns=(later, later))
            self.assertFalse(cov.index_is_fresh(root, index, path))

    def test_index_freshness_uses_runtime_string_order_for_nested_paths(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            cards = root / "packs" / "pack" / "cards"
            (cards / "a").mkdir(parents=True)
            (cards / "a.card.json").write_text("{}")
            (cards / "a" / "child.card.json").write_text("{}")
            path = root / "index.json"
            index = {"version": 4, "built": "now", "cards": [], "collections": {}, "soundSets": [], "errors": [],
                     "inputs": ["packs/pack/cards/a.card.json", "packs/pack/cards/a/child.card.json"]}
            path.write_text(json.dumps(index))
            self.assertTrue(cov.index_is_fresh(root, index, path))

    def test_command_rejects_index_replaced_during_scan(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            packs = root / "packs"
            packs.mkdir()
            path = root / "index.json"
            payload = json.dumps({"version": 4, "built": "now", "cards": [], "collections": {}, "soundSets": [], "errors": [], "inputs": []})
            path.write_text(payload)
            def replace_index(*_args):
                replacement = root / "replacement.json"
                replacement.write_text(payload)
                replacement.replace(path)
                return []
            output = io.StringIO()
            with mock.patch.object(sys, "argv", ["coverage", "--packs", str(packs), "--check-index", str(path), "--json"]), \
                 mock.patch.object(cov, "validate_audio_inputs"), \
                 mock.patch.object(cov, "load", return_value=[("pack", music_card(), "music")]), \
                 mock.patch.object(cov, "missing_indexed_music_packs", side_effect=replace_index), \
                 contextlib.redirect_stdout(output):
                self.assertEqual(cov.main(), 1)
            self.assertIn("changed during coverage", json.loads(output.getvalue())["error"])

    def test_command_rejects_empty_indexed_music_cohort(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            packs = root / "packs"
            packs.mkdir()
            path = root / "index.json"
            path.write_text(json.dumps({"version": 4, "built": "now", "cards": [], "collections": {}, "soundSets": [], "errors": [], "inputs": []}))
            output = io.StringIO()
            with mock.patch.object(sys, "argv", ["coverage", "--packs", str(packs), "--check-index", str(path), "--json"]), \
                 mock.patch.object(cov, "validate_audio_inputs"), \
                 mock.patch.object(cov, "load", return_value=[("pack", sfx_card(), "sfx")]), \
                 mock.patch.object(cov, "missing_indexed_music_packs", return_value=[]), \
                 contextlib.redirect_stdout(output):
                self.assertEqual(cov.main(), 1)
            self.assertIn("no current indexed music cards", json.loads(output.getvalue())["error"])

    def test_index_version_matches_runtime(self):
        source = (cov.REPO / "packages/asset-cards/src/build.ts").read_text()
        match = re.search(r"export const CARD_INDEX_VERSION = (\d+);", source)
        self.assertIsNotNone(match)
        self.assertEqual(cov.CARD_INDEX_VERSION, int(match.group(1)))


class ReportTests(unittest.TestCase):
    def rows(self, *entries):
        return [(pack, card, cov.kind_of(card)) for pack, card in entries]

    def test_mixed_pack_gates_and_totals_keep_music_and_effects_separate(self):
        rows = self.rows(("mixed", without(music_card(), "previews.clip")), *(("mixed", sfx_card()) for _ in range(9)))
        report = cov.summarise(rows, min_coverage=0.9)
        self.assertIn("music:previews.clip=0.0%", report["packs"]["mixed"]["short"])
        self.assertEqual(report["packs"]["mixed"]["fields"]["previews.clip"]["pct"], 90.0)
        self.assertEqual(cov.totals(report, "music")["fields"]["previews.clip"]["pct"], 0.0)
        self.assertEqual(cov.totals(report, "music")["cards"], 1)
        self.assertEqual(cov.totals(report, "music")["kinds"]["sfx"], 0)
        self.assertEqual(cov.totals(report, "sfx")["fields"]["previews.clip"]["pct"], 100.0)
        inverse = cov.summarise(self.rows(("mixed", music_card()), ("mixed", without(sfx_card(), "previews.clip"))), min_coverage=1)
        self.assertNotIn("music:previews.clip=50.0%", inverse["packs"]["mixed"]["short"])
        self.assertIn("sfx:previews.clip=0.0%", inverse["packs"]["mixed"]["short"])

    def test_coverage_is_counted_per_pack_and_per_field(self):
        """One pack missing a tempo must not lower another pack's number: the report is per pack or it is useless."""
        report = cov.summarise(
            self.rows(
                ("pixabay-music-curated", music_card()),
                ("pixabay-music-curated", music_card()),
                ("abstraction-music-loop-01", without(music_card(), "audio.tempo_bpm")),
            )
        )
        pixabay = report["packs"]["pixabay-music-curated"]
        abstraction = report["packs"]["abstraction-music-loop-01"]
        self.assertEqual(pixabay["fields"]["audio.tempo_bpm"]["pct"], 100.0)
        self.assertEqual(abstraction["fields"]["audio.tempo_bpm"]["pct"], 0.0)
        self.assertEqual(pixabay["kinds"]["music"], 2)
        self.assertEqual(pixabay["cards"], 2)

    def test_the_total_sums_the_packs(self):
        report = cov.summarise(
            self.rows(("a-pack", music_card()), ("b-pack", without(music_card(), "audio.tempo_bpm")))
        )
        self.assertEqual(cov.totals(report)["fields"]["audio.tempo_bpm"]["pct"], 50.0)
        self.assertEqual(cov.totals(report)["cards"], 2)

    def test_a_kind_total_ignores_the_other_kind(self):
        """The audio families ship separately, so an effect pack must not drag the music total down."""
        report = cov.summarise(
            self.rows(("a-music-pack", music_card()), ("an-sfx-pack", without(sfx_card(), "previews.clip")))
        )
        self.assertEqual(cov.totals(report, "music")["fields"]["previews.clip"]["pct"], 100.0)
        self.assertEqual(cov.totals(report, "sfx")["fields"]["previews.clip"]["pct"], 0.0)
        self.assertNotIn("describe.moods", cov.totals(report, "sfx")["fields"])

    def test_required_fields_gate_the_run_and_optional_ones_do_not(self):
        """A clip and searchable tags are what a card needs to be usable; a loop point is not owed by a 2 s impact."""
        card = without(music_card(), "describe.keywords")
        report = cov.summarise(self.rows(("a-pack", card)), min_coverage=0.9)
        self.assertIn("music:describe.keywords=0.0%", report["packs"]["a-pack"]["short"])
        self.assertNotIn("music:describe.instruments=0%", " ".join(report["packs"]["a-pack"]["short"]))

    def test_nothing_is_short_without_a_threshold(self):
        report = cov.summarise(self.rows(("a-pack", without(music_card(), "describe.keywords"))))
        self.assertEqual(report["packs"]["a-pack"]["short"], [])

    def test_loop_packs_require_a_seamless_file_or_internal_loop_points(self):
        """A measured false is a tag, but a loop pack also needs a playable loop."""
        whole_file = without(music_card(), "audio.loop_points")
        whole_file["audio"]["loopable"] = True
        report = cov.summarise(
            self.rows(("abstraction-music-loop-01", whole_file)), min_coverage=0.9
        )
        self.assertEqual(report["packs"]["abstraction-music-loop-01"]["short"], [])
        report = cov.summarise(
            self.rows(("abstraction-music-loop-01", without(music_card(), "audio.loop_points"))), min_coverage=0.9
        )
        self.assertTrue(any(item.startswith("loop-pack:audio.loop_ready=0.0%") for item in report["packs"]["abstraction-music-loop-01"]["short"]))
        invalid = music_card()
        invalid["audio"]["loop_points"] = {"start_s": 8, "end_s": 3}
        report = cov.summarise(self.rows(("abstraction-music-loop-01", invalid)), min_coverage=0.9)
        self.assertTrue(any(item.startswith("loop-pack:audio.loop_ready=0.0%") for item in report["packs"]["abstraction-music-loop-01"]["short"]))
        report = cov.summarise(
            self.rows(("abstraction-music-loop-01", without(music_card(), "audio.loopable"))), min_coverage=0.9
        )
        self.assertIn("music:audio.loopable=0.0%", report["packs"]["abstraction-music-loop-01"]["short"])

    def test_music_tag_fields_are_required(self):
        for field in ("audio.energy", "describe.moods", "describe.genre", "describe.instruments"):
            with self.subTest(field=field):
                report = cov.summarise(self.rows(("music-pack", without(music_card(), field))), min_coverage=1)
                self.assertIn(f"music:{field}=0.0%", report["packs"]["music-pack"]["short"])

    def test_threshold_uses_unrounded_counts(self):
        rows = [("music-pack", music_card(), "music") for _ in range(2000)]
        rows.append(("music-pack", without(music_card(), "describe.instruments"), "music"))
        report = cov.summarise(rows, min_coverage=1)
        self.assertIn("music:describe.instruments=100.0% (2000/2001)", report["packs"]["music-pack"]["short"])

    def test_a_non_loop_pack_is_not_held_to_loop_points(self):
        report = cov.summarise(
            self.rows(("pixabay-music-curated", without(music_card(), "audio.loop_points"))), min_coverage=0.9
        )
        self.assertFalse(any("loop" in entry for entry in report["packs"]["pixabay-music-curated"]["short"]))

    def test_effects_report_the_fields_effects_carry(self):
        """A sound effect has no key or mood to report; its report must not be all zeroes for fields it never has."""
        report = cov.summarise(self.rows(("sonniss-gdc2026-part9-1of5", sfx_card())), min_coverage=0.9)
        fields = report["packs"]["sonniss-gdc2026-part9-1of5"]["fields"]
        self.assertEqual(fields["audio.ucs_cat_id"]["pct"], 100.0)
        self.assertEqual(fields["audio.variation_group"]["pct"], 100.0)
        self.assertNotIn("describe.moods", fields)

    def test_the_table_names_every_pack_and_what_is_short(self):
        report = cov.summarise(
            self.rows(("abstraction-music-loop-01", without(music_card(), "previews.clip"))), min_coverage=0.9
        )
        text = cov.render(report)
        self.assertIn("abstraction-music-loop-01", text)
        self.assertIn("below 90%", text)
        self.assertIn("music:previews.clip=0.0%", text)


class LoadTests(unittest.TestCase):
    def setUp(self):
        self.packs = Path(tempfile.mkdtemp())

    def tearDown(self):
        shutil.rmtree(self.packs, ignore_errors=True)

    def write(self, relative, card):
        path = self.packs / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(card))

    def test_cards_are_found_under_their_pack_and_collections_are_not(self):
        """A collection card lists a pack; counting it as an asset would put a kind-less row in the report."""
        self.write("pack-a/cards/weapons/sword-slice-01.card.json", sfx_card())
        self.write("pack-b/cards/track.card.json", music_card())
        self.write("pack-a/collection.card.json", {"card_type": "collection", "id": "t1:pack-a@v1"})
        rows = cov.load(self.packs)
        self.assertEqual([pack for pack, _, _ in rows], ["pack-a", "pack-b"])
        self.assertEqual([kind for _, _, kind in rows], ["sfx", "music"])

    def test_an_unreadable_card_is_skipped_not_fatal(self):
        """One half-written card must not cost the whole report."""
        self.write("pack-a/cards/track.card.json", music_card())
        broken = self.packs / "pack-a" / "cards" / "broken.card.json"
        broken.write_text("{not json")
        self.assertEqual(len(cov.load(self.packs)), 1)

    def test_non_audio_and_non_object_cards_do_not_affect_audio_coverage(self):
        self.write("pack-a/cards/track.card.json", music_card())
        self.write("pack-b/cards/model.card.json", {"card_type": "asset", "kind": "model"})
        self.write("pack-c/cards/bad.card.json", None)
        self.assertEqual([kind for _, _, kind in cov.load(self.packs)], ["music"])

    def test_an_empty_library_says_so(self):
        self.assertEqual(cov.load(self.packs), [])


class CalibrationTests(unittest.TestCase):
    def test_the_projection_multiplies_the_calibration(self):
        """C3 §13's cost guard: twenty timed files must price the whole run before it starts."""
        self.assertEqual(cov.project_run_hours(30.0, 10800), 90.0)
        self.assertEqual(cov.project_run_hours(0.5, 3600), 0.5)

    def test_no_calibration_is_reported_as_unknown(self):
        self.assertIsNone(cov.project_run_hours(None, 100))
        self.assertIsNone(cov.project_run_hours(1.0, 0))


if __name__ == "__main__":
    unittest.main()
