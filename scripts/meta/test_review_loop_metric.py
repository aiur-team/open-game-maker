import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path


MODULE_PATH = Path(__file__).with_name("review-loop-metric.py")
SPEC = importlib.util.spec_from_file_location("review_loop_metric", MODULE_PATH)
assert SPEC and SPEC.loader
METRIC = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(METRIC)


class ReviewLoopMetricTest(unittest.TestCase):
    def test_uses_first_feed_refresh_after_publish_even_if_log_writes_arrive_out_of_order(self):
        published = datetime.now(timezone.utc) - timedelta(seconds=60)
        refresh = published + timedelta(seconds=20)
        item = {"ticket": "42", "id": "round-1", "postedAt": published.isoformat()}
        rows = [
            {"timestamp": refresh.isoformat(), "event": "feed_refresh", "source": "rounds", "gameId": "g1", "items": [item]},
            {"timestamp": published.isoformat(), "event": "publish", "source": "rounds", "gameId": "g1", "items": [item]},
        ]
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "review-publishes.log"
            path.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")
            observations = METRIC.read_observations(path, datetime.now(timezone.utc) - timedelta(hours=1))
        self.assertEqual(observations, [("42", 20.0)])

    def test_pick_loader_reads_envelopes_any_key_and_ignores_unfinished_picks(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            (path / "dec_1.json").write_text(json.dumps({"id": "dec_1", "version": 2, "data": {
                "at": 1765800000000, "choice": "Needs changes", "done": True,
            }}))
            (path / "pr-look-foo.json").write_text(json.dumps({"at": 1765800060000, "choice": "Approve"}))
            (path / "other-key.json").write_text(json.dumps({"at": 1765800120000, "done": False}))
            (path / "bad.json").write_text('{"at":')
            picks = METRIC.load_picks(str(path))
        self.assertEqual(set(picks), {"dec_1", "pr-look-foo"})
        self.assertEqual(picks["dec_1"]["label"], "Needs changes")
        self.assertEqual(picks["dec_1"]["first"].timestamp(), 1765800000)

    def test_bad_bytes_in_relay_ledger_do_not_discard_valid_picks(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            picks = root / "review/picks-in/picks"
            picks.mkdir(parents=True)
            (picks / "dec_1.json").write_text(json.dumps({"at": 1765800000000}))
            (root / "review/review-all-relayed.txt").write_bytes(b"\xff\n")
            self.assertIn("dec_1", METRIC.load_picks(picks))

    def test_cli_reports_decision_and_card_loops_and_keeps_feed_report(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            durable = root / ".local/state/ogm/review/picks-in/picks"
            session = root / ".local/state/ogm/scratch/picks-live/picks"
            durable.mkdir(parents=True)
            session.mkdir(parents=True)
            base = datetime(2026, 12, 15, 12, tzinfo=timezone.utc)
            stamp = lambda minutes: (base + timedelta(minutes=minutes)).isoformat()
            pick = lambda minutes: int((base + timedelta(minutes=minutes)).timestamp() * 1000)
            (durable / "dec_1.json").write_text(json.dumps({"data": {"at": pick(10), "choice": "Needs changes"}}))
            (session / "dec_1.json").write_text(json.dumps({"at": pick(10), "choice": "Needs changes"}))
            (session / "pr-look-round.json").write_text(json.dumps({"at": pick(30), "choice": "Needs changes", "note": "make the edges softer"}))
            commands = root / "decisions.json"
            commands.write_text(json.dumps({"decisions": [
                {"decision_id": "dec_1", "ticket": {"identifier": "42"}, "route_policy": "human_only", "created_at": stamp(1), "answer": {"accepted_at": stamp(11)}},
                {"decision_id": "dec_2", "ticket": {"identifier": "42"}, "route_policy": "human_only", "created_at": stamp(20)},
                {"decision_id": "dec_3", "ticket": {"identifier": "42"}, "route_policy": "human_only", "created_at": stamp(40)},
            ]}))
            (root / "decisions.ndjson").write_text(json.dumps({"decision_id": "dec_1", "event_type": "delivered", "occurred_at": stamp(12)}) + "\n")
            card = root / "pack-renders/round/card.json"
            card.parent.mkdir(parents=True)
            card.write_text(json.dumps({"ticket": 42, "repo": "core", "pr": 123}))
            page = root / "review-publish-log.txt"
            page.write_text("".join(f"12:{minute:02} published v{int((base + timedelta(minutes=minute)).timestamp())}-abc keys={key}\n" for minute, key in [(24, "dec_2"), (45, "dec_3")]))
            rollout = root / "rollout.jsonl"
            rollout.write_text("\n".join(json.dumps(row) for row in [
                {"timestamp": stamp(0), "type": "session_meta", "payload": {"cwd": "/work/its-everdred/open-game-maker/42"}},
                {"timestamp": stamp(32), "type": "response_item", "payload": {"role": "user", "content": [{"text": "make the edges softer"}]}},
            ]) + "\n")
            feed = root / "feed.log"
            item = {"ticket": "42", "id": "round-1", "postedAt": stamp(2)}
            feed.write_text("".join(json.dumps(row) + "\n" for row in [
                {"timestamp": stamp(2), "event": "publish", "source": "rounds", "gameId": "g1", "items": [item]},
                {"timestamp": stamp(3), "event": "feed_refresh", "source": "rounds", "gameId": "g1", "items": [item]},
            ]))
            env = {**os.environ, "HOME": str(root)}
            result = subprocess.run([
                sys.executable, str(MODULE_PATH), "--hours", "24", "--rows", "--now", stamp(50),
                "--picks", str(durable), "--picks", str(session), "--commands", str(commands),
                "--cards", str(card), "--page-log", str(page), "--rollouts", str(rollout),
                "--log", str(feed), "--no-gh",
            ], env=env, text=True, capture_output=True, check=True)
        self.assertIn("2 verdicts, 2 closed loops", result.stdout)
        self.assertIn("dec_1", result.stdout)
        self.assertIn("pr-look-round", result.stdout)
        self.assertIn("verdict->worker=2.0m", result.stdout)
        self.assertIn("worker->round=8.0m", result.stdout)
        self.assertIn("round->visible=4.0m", result.stdout)
        self.assertIn("S6 first feed refresh: 1 rounds; median 60.0s", result.stdout)

    def test_unmatched_pick_is_reported_open_without_guessing_a_ticket(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "pr-look-lost.json").write_text(json.dumps({"at": 1765800000000, "choice": "Needs changes"}))
            result = subprocess.run([
                sys.executable, str(MODULE_PATH), "--hours", "24", "--rows", "--now", "2025-12-15T20:00:00Z",
                "--picks", str(root), "--no-gh", "--log", str(root / "missing"),
            ], env={**os.environ, "HOME": str(root)}, text=True, capture_output=True, check=True)
        self.assertIn("1 verdicts, 0 closed loops, 0 open, 1 unknown", result.stdout)
        self.assertIn("pr-look-lost", result.stdout)
        self.assertIn("ticket=?", result.stdout)
        self.assertIn("status=partial", result.stdout)

    def test_next_card_closes_loop_and_later_delivery_is_not_masked_by_an_earlier_event(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            base = datetime(2026, 12, 15, 12, tzinfo=timezone.utc)
            at = lambda minute: base + timedelta(minutes=minute)
            commands = root / "decisions.json"
            commands.write_text(json.dumps({"decisions": [{
                "decision_id": "dec_1", "ticket": {"identifier": "42"}, "created_at": at(0).isoformat(),
            }]}))
            (root / "decisions.ndjson").write_text("".join(json.dumps({
                "decision_id": "dec_1", "event_type": "delivered", "occurred_at": at(minute).isoformat(),
            }) + "\n" for minute in (5, 12)))
            card = root / "pack-renders/new-round/card.json"
            card.parent.mkdir(parents=True)
            card.write_text(json.dumps({"ticket": 42, "repo": "core", "pr": 123}))
            os.utime(card, (at(20).timestamp(), at(20).timestamp()))
            picks = {"dec_1": {"first": at(10), "note": "", "label": "Needs changes"}}
            rows = METRIC.review_rows(picks, METRIC.load_commands([commands]), METRIC.load_cards([card]),
                                      [(at(9), {"dec_1"}), (at(24), {"pr-look-new-round"})], [], at(0), at(50))
        self.assertEqual(rows[0]["worker"], at(12))
        self.assertEqual(rows[0]["round"], at(20))
        self.assertEqual(rows[0]["visible"], at(24))

    def test_duplicate_pick_keeps_note_when_timestamp_ties(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            one, two = root / "one", root / "two"
            one.mkdir()
            two.mkdir()
            (one / "pr-look-x.json").write_text(json.dumps({"at": 1765800000000, "note": "make the edges softer"}))
            (two / "pr-look-x.json").write_text(json.dumps({"at": 1765800000000}))
            picks = METRIC.all_picks([one, two], {})
            (one / "pr-look-y.json").write_text(json.dumps({"at": 1765800000000, "repo": "og", "ticket": 7}))
            (two / "pr-look-y.json").write_text(json.dumps({"at": 1765800060000}))
            later = METRIC.all_picks([one, two], {})
        self.assertEqual(picks["pr-look-x"]["note"], "make the edges softer")
        # a later copy without ticket fields keeps the ticket an earlier copy named
        self.assertEqual(later["pr-look-y"]["source"], {"repo": "open-games", "ticket": "7"})

    def test_rekeyed_multi_ticket_card_matches_worker_and_first_visible_round(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            scratch = root / "scratch"
            card = scratch / "pack-renders/round/card.json"
            card.parent.mkdir(parents=True)
            card.write_text(json.dumps({"link": "https://github.com/its-everdred/open-game-maker/pull/123",
                                        "ticket": 42, "tickets": [42, 43], "answers": ["dec_answer"]}))
            (scratch / "rekey.json").write_text(json.dumps({"pr-look-round": "pr-look-round-v2"}))
            base = datetime(2026, 12, 15, 12, tzinfo=timezone.utc)
            at = lambda minute: base + timedelta(minutes=minute)
            rollout = root / "rollout.jsonl"
            rollout.write_text("\n".join(json.dumps(row) for row in [
                {"timestamp": at(0).isoformat(), "type": "session_meta",
                 "payload": {"cwd": "/home/user/github/everdred/open-game-maker-worktrees/42"}},
                {"timestamp": at(12).isoformat(), "payload": {"role": "user", "content": [{"text": "his words: Needs changes"}]}},
            ]) + "\n")
            cards = METRIC.load_cards([card])
            self.assertIn("pr-look-round-v2", cards)
            self.assertIn("dec_answer", cards)
            picks = {"pr-look-round-v2": {"first": at(10), "note": "", "label": "Needs changes"}}
            commands = {
                "dec_2": {"repo": "core", "ticket": "42", "created": at(15)},
                "dec_3": {"repo": "core", "ticket": "42", "created": at(20)},
            }
            rows = METRIC.review_rows(picks, commands, cards, [(at(24), {"dec_3"})],
                                      METRIC.load_worker_messages([rollout], at(0)), at(0), at(50))
        self.assertEqual(rows[0]["worker"], at(12))
        self.assertEqual(rows[0]["round"], at(20))
        self.assertEqual(rows[0]["visible"], at(24))

    def test_missing_or_corrupt_picks_are_reported_unavailable(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            picks = root / "picks"
            picks.mkdir()
            (picks / "dec_corrupt.json").write_text('{"data":')
            result = subprocess.run([
                sys.executable, str(MODULE_PATH), "--picks", str(picks), "--no-gh", "--log", str(root / "missing"),
            ], env={**os.environ, "HOME": str(root)}, text=True, capture_output=True, check=True)
        self.assertIn("pick records unavailable", result.stdout)
        self.assertIn("n=na open=na", result.stdout)

    def test_answered_command_alias_does_not_duplicate_a_card_verdict(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            picks = root / "picks"
            picks.mkdir()
            (picks / "pr-look-round.json").write_text(json.dumps({"at": 1765800000000, "choice": "Needs changes"}))
            card = root / "pack-renders/round/card.json"
            card.parent.mkdir(parents=True)
            card.write_text(json.dumps({"ticket": 42, "pr": 123, "answers": ["dec_1"]}))
            commands = {"dec_1": {"answered": datetime.fromtimestamp(1765800060, timezone.utc)}}
            results = METRIC.all_picks([picks], commands, cards=METRIC.load_cards([card]))
        self.assertEqual(set(results), {"pr-look-round"})

    def test_old_session_picks_do_not_hide_an_empty_durable_source(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            durable = root / ".local/state/ogm/review/picks-in/picks"
            session = root / ".local/state/ogm/scratch/picks-live/picks"
            durable.mkdir(parents=True)
            session.mkdir(parents=True)
            (session / "dec_old.json").write_text(json.dumps({"at": 1700000000000}))
            commands = root / "decisions.json"
            commands.write_text('{"decisions": []}')
            result = subprocess.run([
                sys.executable, str(MODULE_PATH), "--now", "2026-12-15T12:00:00Z", "--no-gh",
                "--commands", str(commands), "--log", str(root / "missing"),
            ], env={**os.environ, "HOME": str(root)}, text=True, capture_output=True, check=True)
        self.assertIn("durable pick source is empty", result.stdout.lower())
        self.assertIn("status=partial", result.stdout)

    def test_card_uses_delivery_event_from_its_aliased_command(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            card = root / "pack-renders/round/card.json"
            card.parent.mkdir(parents=True)
            card.write_text(json.dumps({"ticket": 42, "pr": 123, "answers": ["dec_1"]}))
            base = datetime(2026, 12, 15, 12, tzinfo=timezone.utc)
            at = lambda minute: base + timedelta(minutes=minute)
            picks = {"pr-look-round": {"first": at(10), "note": "", "label": "Needs changes"}}
            commands = {
                "dec_1": {"repo": "core", "ticket": "42", "created": at(0), "delivered": [at(12)]},
                "dec_2": {"repo": "core", "ticket": "42", "created": at(20), "delivered": []},
            }
            rows = METRIC.review_rows(picks, commands, METRIC.load_cards([card]),
                                      [(at(24), {"dec_2"})], [], at(0), at(50))
        self.assertEqual(rows[0]["worker"], at(12))
        self.assertEqual(rows[0]["visible"], at(24))

    def test_stale_page_and_worker_records_cannot_mark_current_metrics_complete(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            picks = root / "picks"
            picks.mkdir()
            now = datetime(2026, 12, 15, 12, tzinfo=timezone.utc)
            (picks / "dec_1.json").write_text(json.dumps({"at": int((now - timedelta(minutes=20)).timestamp() * 1000)}))
            commands = root / "decisions.json"
            commands.write_text(json.dumps({"decisions": [{"decision_id": "dec_1", "ticket": {"identifier": "42"},
                                                            "created_at": (now - timedelta(days=3)).isoformat()}]}))
            (root / "decisions.ndjson").write_text(json.dumps({"decision_id": "dec_1", "event_type": "delivered",
                                                               "occurred_at": (now - timedelta(days=2)).isoformat()}) + "\n")
            page = root / "page.log"
            page.write_text(f"12:00 published v{int((now - timedelta(days=2)).timestamp())}-a keys=dec_1\n")
            result = subprocess.run([
                sys.executable, str(MODULE_PATH), "--now", now.isoformat(), "--no-gh", "--picks", str(picks),
                "--commands", str(commands), "--page-log", str(page), "--log", str(root / "missing"),
            ], env={**os.environ, "HOME": str(root)}, text=True, capture_output=True, check=True)
        self.assertIn("status=partial", result.stdout)
        self.assertIn("publish records unavailable", result.stdout)
        self.assertIn("worker delivery records unavailable", result.stdout)

    def test_relative_card_path_is_supported(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "card.json").write_text(json.dumps({"key": "pr-look-example", "ticket": 42, "pr": 123}))
            result = subprocess.run([
                sys.executable, str(MODULE_PATH), "--no-gh", "--cards", "card.json", "--log", str(root / "missing"),
            ], cwd=root, env={**os.environ, "HOME": str(root)}, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_republished_old_card_is_not_a_new_round(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            card = root / "pack-renders/old/card.json"
            card.parent.mkdir(parents=True)
            card.write_text(json.dumps({"ticket": 42, "pr": 123}))
            base = datetime(2026, 12, 15, 12, tzinfo=timezone.utc)
            at = lambda minute: base + timedelta(minutes=minute)
            os.utime(card, (at(20).timestamp(), at(20).timestamp()))
            picks = {"dec_1": {"first": at(10), "note": "", "label": "Needs changes"}}
            commands = {"dec_1": {"repo": "core", "ticket": "42", "created": at(0), "delivered": [at(12)]}}
            rows = METRIC.review_rows(picks, commands, METRIC.load_cards([card]),
                                      [(at(5), {"pr-look-old"}), (at(25), {"pr-look-old"})], [], at(0), at(50))
        self.assertIsNone(rows[0]["visible"])

    def test_card_mtime_does_not_prove_new_round_when_page_history_is_missing(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            card = root / "pack-renders/old/card.json"
            card.parent.mkdir(parents=True)
            card.write_text(json.dumps({"ticket": 42, "pr": 123}))
            base = datetime(2026, 12, 15, 12, tzinfo=timezone.utc)
            at = lambda minute: base + timedelta(minutes=minute)
            os.utime(card, (at(20).timestamp(), at(20).timestamp()))
            picks = {"dec_1": {"first": at(10), "note": "", "label": "Needs changes"}}
            commands = {"dec_1": {"repo": "core", "ticket": "42", "created": at(0), "delivered": [at(12)]}}
            rows = METRIC.review_rows(picks, commands, METRIC.load_cards([card]),
                                      [(at(25), {"pr-look-old"})], [], at(0), at(50))
        self.assertIsNone(rows[0]["visible"])

    def test_multiticket_card_can_use_a_uniquely_matched_alias_delivery(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            card = root / "pack-renders/round/card.json"
            card.parent.mkdir(parents=True)
            card.write_text(json.dumps({"ticket": 42, "tickets": [42, 43], "pr": 123, "answers": ["dec_43"]}))
            base = datetime(2026, 12, 15, 12, tzinfo=timezone.utc)
            at = lambda minute: base + timedelta(minutes=minute)
            picks = {"pr-look-round": {"first": at(10), "note": "", "label": "Needs changes"}}
            commands = {
                "dec_43": {"repo": "core", "ticket": "43", "created": at(0), "delivered": [at(12)]},
                "dec_next": {"repo": "core", "ticket": "43", "created": at(20), "delivered": []},
            }
            rows = METRIC.review_rows(picks, commands, METRIC.load_cards([card]),
                                      [(at(24), {"dec_next"})], [], at(0), at(50))
        self.assertEqual(rows[0]["ticket"], ("core", "43"))
        self.assertEqual(rows[0]["visible"], at(24))

    # 2026-12-17: the relay moved to the Build Queue page; a sample of that day's pick records lives in FIXTURE.
    FIXTURE = Path(__file__).with_name("fixtures") / "picks-2026-12-17"

    def test_build_queue_picks_are_one_verdict_per_card_and_markers_are_not_invalid(self):
        quality = {"files": 0, "valid": 0, "invalid": 0}
        picks = METRIC.load_picks(self.FIXTURE, quality)
        # A delivery marker or an unfinished pick is not a verdict, but neither is an unreadable record:
        # counting them invalid marked every report "partial" and hid the loop numbers.
        self.assertEqual(quality["invalid"], 0)
        self.assertNotIn("pr-look-og-goblin-cellar-1905-combat-damage", picks)
        self.assertNotIn("ogm-proto-12-pending", picks)
        # Per-image picks finalised by the idle timer are one verdict on their card, timed from the first image.
        self.assertNotIn("pr-look-core-3183-combo-r6--tablet-portrait", picks)
        combo = picks["pr-look-core-3183-combo-r6"]
        self.assertEqual(combo["first"].timestamp(), 1797482779.524)
        self.assertEqual(combo["last"].timestamp(), 1797482789.524)
        self.assertEqual(combo["label"], "Needs changes")
        self.assertEqual(combo["note"], "full bar is purple, a regression")
        self.assertIn("core-2844-catalogue-filter-design-r6", picks)
        # Older shapes still read: an envelope with no top-level "at", a card-level record with no ticket.
        self.assertEqual(picks["rd-core-2159-design-r2"]["source"], {"repo": "core", "ticket": "2159"})
        self.assertNotIn("source", picks["pr-look-core-3049-logo"])
        # The record's own repo and ticket name the ticket; "og" is Open Games.
        self.assertEqual(picks["dec_3a260289b6e2080b"]["source"], {"repo": "open-games", "ticket": "1831"})
        self.assertEqual(picks["og-1769-both-shared-well"]["source"], {"repo": "open-games", "ticket": "1769"})

    def test_cli_reports_loop_times_and_slowest_stage_from_build_queue_picks(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            picks = root / "picks"
            picks.mkdir()
            for file in self.FIXTURE.glob("*.json"):
                (picks / file.name).write_bytes(file.read_bytes())
            verdict = datetime.fromtimestamp(1797482779.524, timezone.utc)
            at = lambda minutes: verdict + timedelta(minutes=minutes)
            cards = []
            for name, minute in (("combo-r6", -30), ("combo-r7", 40)):
                card = root / f"pr-looks/core-3183-{name}/card.json"
                card.parent.mkdir(parents=True)
                card.write_text(json.dumps({"key": f"pr-look-core-3183-{name}", "repo": "its-everdred/open-game-maker",
                                            "ticket": 3183}))
                os.utime(card, (at(minute).timestamp(), at(minute).timestamp()))
                cards += ["--cards", str(card)]
            rollout = root / "rollout.jsonl"
            rollout.write_text("\n".join(json.dumps(row) for row in [
                {"timestamp": at(-60).isoformat(), "type": "session_meta",
                 "payload": {"cwd": "/work/its-everdred/open-game-maker/3183"}},
                {"timestamp": at(5).isoformat(), "payload": {"role": "user", "content": [
                    {"text": "Kevin on pr-look-core-3183-combo-r6: full bar is purple, a regression"}]}},
            ]) + "\n")
            commands = root / "decisions.json"
            commands.write_text(json.dumps({"decisions": []}))
            empty = root / "empty.json"
            empty.write_text("[]")
            page = root / "review-publish-log.txt"
            page.write_text("".join(f"{t:%H:%M} published v{int(t.timestamp())}-abc keys={keys}\n" for t, keys in [
                (at(-20), "pr-look-core-3183-combo-r6"), (at(50), "pr-look-core-3183-combo-r7")]))
            result = subprocess.run([
                sys.executable, str(MODULE_PATH), "--hours", "24", "--rows", "--now", at(60).isoformat(),
                "--picks", str(picks), "--commands", str(commands), *cards, "--page-log", str(page),
                "--rollouts", str(rollout), "--log", str(root / "missing"), "--no-gh", "--prs", str(empty),
                "--releases", str(empty),
            ], env={**os.environ, "HOME": str(root)}, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("pr-look-core-3183-combo-r6 ticket=core#3183 closed verdict->worker=5.0m "
                      "worker->round=35.0m round->visible=10.0m", result.stdout)
        self.assertIn("median_min=50 worst_min=50", result.stdout)
        self.assertIn('slowest_stage="worker->round" slowest_median_min=35', result.stdout)

    def test_next_verdict_named_only_by_its_record_bounds_the_earlier_loop(self):
        # Two Build Queue verdicts on one ticket, each naming the ticket only in its own record: the round
        # that answers the second verdict must not also close the first (one round counted as two loops).
        base = datetime(2026, 12, 17, 4, tzinfo=timezone.utc)
        at = lambda minute: base + timedelta(minutes=minute)
        source = {"repo": "core", "ticket": "2159"}
        picks = {"rd-core-2159-design-r2": {"first": at(0), "note": "", "label": "Looks good", "source": source},
                 "rd-core-2159-design-r3": {"first": at(60), "note": "", "label": "Looks good", "source": source}}
        with tempfile.TemporaryDirectory() as directory:
            card = Path(directory) / "pack-renders/round/card.json"
            card.parent.mkdir(parents=True)
            card.write_text(json.dumps({"key": "pr-look-core-2159-r4", "ticket": 2159, "repo": "core"}))
            os.utime(card, (at(90).timestamp(), at(90).timestamp()))
            cards = METRIC.load_cards([card])
        messages = [("core", "2159", at(5), "his words: Looks good rd-core-2159-design-r2"),
                    ("core", "2159", at(65), "his words: Looks good rd-core-2159-design-r3")]
        rows = METRIC.review_rows(picks, {}, cards, [(at(-1), set()), (at(100), {"pr-look-core-2159-r4"})],
                                  messages, at(-10), at(120))
        first, second = rows
        self.assertEqual(first["worker"], at(5))
        self.assertIsNone(first["visible"])
        self.assertEqual(second["visible"], at(100))

    def test_default_discovery_reads_build_queue_mirror_once_and_pr_look_cards(self):
        # Real host scratchpads (/tmp/claude-*) are also read by default, so this test uses a key they cannot hold.
        # With no --picks/--cards the script must find the Build Queue mirror (also linked from scratch) and the
        # PR-look cards; a wrong default path silently reports every verdict as unknown again.
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            mirror = root / ".local/state/ogm/review/picks-live/picks"
            mirror.mkdir(parents=True)
            (root / ".local/state/ogm/scratch").mkdir(parents=True)
            (root / ".local/state/ogm/scratch/picks-live").symlink_to(mirror.parent)
            verdict = datetime(2030, 1, 2, 12, tzinfo=timezone.utc)
            (mirror / "pr-look-core-99999-discovery-r1--meter.json").write_text(json.dumps({
                "at": int(verdict.timestamp() * 1000), "card": "pr-look-core-99999-discovery-r1", "choice": "needs-changes",
                "repo": "core", "ticket": 0, "done": False, "final_by": "idle-20min"}))
            card = root / "games/open-game-maker-2000/assets-local/review/pr-looks/core-99999-discovery-r1/card.json"
            card.parent.mkdir(parents=True)
            card.write_text(json.dumps({"key": "pr-look-core-99999-discovery-r1", "repo": "its-everdred/open-game-maker",
                                        "ticket": 99999}))
            empty = root / "empty.json"
            empty.write_text("[]")
            result = subprocess.run([
                sys.executable, str(MODULE_PATH), "--hours", "1", "--rows", "--now",
                (verdict + timedelta(minutes=5)).isoformat(), "--commands", str(empty), "--rollouts", str(empty),
                "--log", str(root / "missing"), "--no-gh", "--prs", str(empty), "--releases", str(empty),
            ], env={**os.environ, "HOME": str(root)}, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("Durable pick source is empty", result.stdout)
        self.assertIn("last 1 h: 1 verdicts", result.stdout)
        self.assertIn("pr-look-core-99999-discovery-r1 ticket=core#99999", result.stdout)


if __name__ == "__main__":
    unittest.main()
