"""Synthetic coverage for the weekly pack watch's state, keys, artists and card shape.

Run: python3 -I scripts/assets/test_pack_watch.py -v
"""

from __future__ import annotations

import io
import json
import stat
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import pack_watch  # noqa: E402

SET = {"name": "mine shaft set", "items": ["rails", "cart", "ore", "supports", "ladder"], "preview": "sets/mine.png"}


def finding(**overrides: object) -> dict:
    base = {
        "kind": "update",
        "artist": "Kenney",
        "title": "Mini Shop",
        "url": "https://kenney.nl/assets/mini-shop",
        "price": "free",
        "licence": "CC0-1.0",
        "change": "30 new models",
        "pack": "kenney-mini-shop",
        "version": "2.1",
        "sets": [SET],
    }
    return {**base, **overrides}


def bundle(**overrides: object) -> dict:
    return {
        "kind": "bundle-sale",
        "artist": "Humble Bundle",
        "title": "Landscape bundle",
        "url": "https://www.humblebundle.com/software/landscape",
        "price": "$20",
        "licence": "unknown",
        "change": "Two packs discounted together",
        "ends": "2099-12-20",
        "packs": ["Forest props", "Cave props"],
        **overrides,
    }


def library(root: Path) -> Path:
    pack = root / "packs" / "kenney-mini-shop"
    pack.mkdir(parents=True)
    (pack / "pack.json").write_text(json.dumps({"id": "kenney-mini-shop", "vendor": "kenney"}))
    return root


class CardShapeTest(unittest.TestCase):
    def test_a_themed_set_of_five_is_a_card(self) -> None:
        self.assertEqual(pack_watch.problems(finding()), [])

    def test_single_items_or_small_sets_never_reach_a_card(self) -> None:
        small = {**SET, "items": ["rails", "cart", "ore", "ore", "ladder"]}
        self.assertIn("mine shaft set has 4 pieces; a set needs 5+", pack_watch.problems(finding(sets=[small])))
        self.assertTrue(pack_watch.problems(finding(sets=[])))
        self.assertIn("set 1 has no name", pack_watch.problems(finding(sets=[{**SET, "name": ""}])))
        self.assertIn("mine shaft set has no preview image", pack_watch.problems(finding(sets=[{**SET, "preview": ""}])))

    def test_download_links_and_missing_terms_are_refused(self) -> None:
        errors = pack_watch.problems(finding(url="https://kenney.itch.io/x/download/abc", licence=""))
        self.assertIn("licence is missing", errors)
        self.assertIn("url must be a public https store page (no download link)", errors)
        self.assertTrue(pack_watch.problems(finding(url="http://kenney.nl/assets/mini-shop")))

    def test_an_update_names_its_pack_and_release(self) -> None:
        errors = pack_watch.problems(finding(pack=None, version=None))
        self.assertIn("an update names the owned pack id", errors)
        self.assertIn("an update names its version or release date", errors)

    def test_a_bundle_sale_needs_price_end_date_and_multiple_packs(self) -> None:
        self.assertEqual(pack_watch.problems(bundle()), [])
        self.assertIn("price is missing", pack_watch.problems(bundle(price="")))
        self.assertIn("a bundle sale names its advertised price", pack_watch.problems(bundle(price="unknown")))
        self.assertTrue(pack_watch.problems(bundle(ends="2099-02-30")))
        self.assertTrue(pack_watch.problems(bundle(packs=["Forest props", " forest props "])))


class StateTest(unittest.TestCase):
    def test_a_surfaced_finding_is_never_carded_again(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            state_path = Path(tmp) / "state" / "state.json"
            first = [finding()]
            new, invalid = pack_watch.fresh(pack_watch.load_state(state_path), first)
            self.assertEqual((len(new), invalid), (1, {}))
            pack_watch.save_state(
                state_path,
                pack_watch.record(pack_watch.load_state(state_path), first, {"kenney": "2026-12-14"}, "2026-12-14"),
            )
            self.assertEqual(stat.S_IMODE(state_path.stat().st_mode), 0o600)
            again = [finding(url="https://KENNEY.nl/assets/mini-shop/?ref=x")]
            new, _ = pack_watch.fresh(pack_watch.load_state(state_path), again)
            self.assertEqual(new, [])
            self.assertEqual(pack_watch.load_state(state_path)["sources"], {"kenney": "2026-12-14"})

    def test_an_update_is_new_once_per_release(self) -> None:
        state = {"surfaced": {}, "sources": {}}
        update = finding(kind="update", pack="kenney-watercraft-pack", version="2.1")
        pack_watch.record(state, [update], {}, "2026-12-14")
        self.assertEqual(pack_watch.fresh(state, [finding(kind="update", pack="p", version="v2.1.0")])[0], [])
        self.assertEqual(len(pack_watch.fresh(state, [finding(kind="update", pack="p", version="2.2")])[0]), 1)
        added = finding(kind="update", pack="p", version="2.1", released="2026-12-12")
        self.assertEqual(len(pack_watch.fresh(state, [added])[0]), 1)

    def test_pending_lists_owned_sources_not_checked_this_run(self) -> None:
        # The runner judges a sweep by this list, not by the agent's own word (Codex reported 25 passes of progress
        # on 2026-12-11 without recording one source as checked).
        sources = {"kenney": "2026-12-14", "kaykit": "2026-12-07"}
        artists = ["kaykit", "kenney", "quaternius"]
        self.assertEqual(pack_watch.pending(sources, artists, "2026-12-14"), ["kaykit", "quaternius"])
        self.assertEqual(pack_watch.pending(sources, artists, "2026-12-07"), ["quaternius"])

    def test_duplicates_within_one_run_make_one_card_and_invalid_ones_are_reported(self) -> None:
        new, invalid = pack_watch.fresh({"surfaced": {}, "sources": {}}, [finding(), finding(), finding(sets=[])])
        self.assertEqual(len(new), 1)
        self.assertEqual(list(invalid), ["Mini Shop"])

    def test_record_skips_invalid_findings(self) -> None:
        state = pack_watch.record({"surfaced": {}, "sources": {}}, [finding(sets=[])], {}, "2026-12-14")
        self.assertEqual(state["surfaced"], {})

    def test_weekly_cli_only_queues_and_records_eligible_reviews(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            state_path = Path(tmp) / "state.json"
            findings_path = Path(tmp) / "findings.json"
            review_path = Path(tmp) / "reviews.json"
            owned_library = str(library(Path(tmp) / "library"))
            findings = [
                finding(),
                bundle(url="https://www.humblebundle.com/software/landscape/?ref=sample#terms"),
                finding(kind="new-pack"),
                finding(kind="single-pack-sale"),
                bundle(ends="2000-01-01"),
            ]
            findings_path.write_text(json.dumps(findings))

            # Source checks during the sweep must leave the eventual ticket candidates fresh.
            self.assertEqual(pack_watch.main(["record", str(state_path), "--checked", "kenney=2026-12-14"]), 0)
            self.assertEqual(pack_watch.load_state(state_path), {"surfaced": {}, "sources": {"kenney": "2026-12-14"}})
            with redirect_stdout(io.StringIO()) as output:
                self.assertEqual(pack_watch.main(["fresh", str(state_path), str(findings_path), "--library", owned_library]), 0)
            reviews = json.loads(output.getvalue())
            self.assertEqual([row["kind"] for row in reviews], ["update", "bundle-sale"])
            self.assertEqual(reviews[1]["url"], "https://www.humblebundle.com/software/landscape")
            self.assertEqual(json.loads(findings_path.read_text()), findings)

            review_path.write_text(json.dumps(reviews))
            self.assertEqual(pack_watch.main(["record", str(state_path), str(review_path)]), 0)
            state = pack_watch.load_state(state_path)
            self.assertEqual(set(state["surfaced"]), {row["key"] for row in reviews})
            self.assertEqual(pack_watch.fresh(state, findings), ([], {}))

    def test_card_creation_refilters_existing_tickets_without_deduping_filed_reviews(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            findings_path = Path(tmp) / "ticket.json"
            owned_library = str(library(Path(tmp) / "library"))
            findings_path.write_text(json.dumps([
                finding(), bundle(), finding(kind="new-pack", key="new-pack|legacy"),
                finding(title="Unowned pack", pack="unowned-pack"),
            ]))
            for command in (["review"], ["fresh", str(Path(tmp) / "state.json")]):
                with self.subTest(command=command[0]):
                    with redirect_stdout(io.StringIO()) as output, redirect_stderr(io.StringIO()) as errors:
                        self.assertEqual(pack_watch.main([*command, str(findings_path), "--library", owned_library]), 1)
                    self.assertEqual([row["kind"] for row in json.loads(output.getvalue())], ["update", "bundle-sale"])
                    self.assertIn("the update's pack id is not in the owned library", errors.getvalue())


class OwnedTest(unittest.TestCase):
    def test_artists_come_from_tags_then_vendor(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            tagged = root / "packs" / "kaykit-dungeon-pack"
            plain = root / "packs" / "kenney-mini-market"
            for folder in (tagged, plain):
                folder.mkdir(parents=True)
            (tagged / "pack.json").write_text(json.dumps({"id": "kaykit-dungeon-pack", "vendor": "kaykit", "current": "1.0"}))
            (tagged / "collection.card.json").write_text(json.dumps({"artist": "Kay Lousberg"}))
            (plain / "pack.json").write_text(
                json.dumps(
                    {
                        "id": "kenney-mini-market",
                        "vendor": "kenney",
                        "title": "Mini Market",
                        "current": "1.0",
                        "versions": {"1.0": {"source": {"official": "https://kenney.nl/assets/mini-market?x=1"}}},
                    }
                )
            )
            artists = pack_watch.owned(root)
            self.assertEqual(sorted(artists), ["kay lousberg", "kenney"])
            self.assertEqual(
                artists["kenney"],
                [{"id": "kenney-mini-market", "title": "Mini Market", "version": "1.0", "url": "https://kenney.nl/assets/mini-market"}],
            )
            self.assertEqual(artists["kay lousberg"][0]["url"], "https://kaylousberg.itch.io/kaykit-dungeon-pack")


if __name__ == "__main__":
    unittest.main()
