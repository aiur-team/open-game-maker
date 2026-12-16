import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import review_ticket_metrics as TICKETS


SCRIPT = Path(__file__).with_name("review-loop-metric.py")


class TicketMetricsTest(unittest.TestCase):
    def test_pr_to_publish_uses_only_successful_publishes_containing_the_merge(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            repo = root / "game-repo"
            repo.mkdir()
            env = {**os.environ, "HOME": str(root), "GIT_CONFIG_NOSYSTEM": "1"}

            def git(*args):
                return subprocess.run(["git", "-C", str(repo), *args], env=env, check=True,
                                      text=True, capture_output=True).stdout.strip()

            git("init", "-q")
            git("config", "user.name", "Test")
            git("config", "user.email", "test@example.invalid")
            shas = []
            for name in ("base", "first merge", "second merge"):
                git("commit", "--allow-empty", "-qm", name)
                shas.append(git("rev-parse", "HEAD"))

            base = datetime(2026, 12, 15, 12, tzinfo=timezone.utc)
            iso = lambda minute: (base + timedelta(minutes=minute)).isoformat()
            epoch = lambda minute: int((base + timedelta(minutes=minute)).timestamp())
            prs = root / "prs.json"
            prs.write_text(json.dumps([
                {"number": 1, "createdAt": iso(0), "mergedAt": iso(20), "mergeCommit": {"oid": shas[1]},
                 "files": [{"path": "games/alpha/src/game.ts"}]},
                {"number": 2, "createdAt": iso(15), "mergedAt": iso(25), "mergeCommit": {"oid": shas[2]},
                 "files": [{"path": "games/alpha/src/game.ts"}]},
            ]))
            ledger = root / ".local/state/ogm/publishes.ndjson"
            ledger.parent.mkdir(parents=True)
            ledger.write_text("".join(json.dumps(row) + "\n" for row in [
                {"slug": "alpha", "sha": shas[2], "ended": epoch(26), "exit": 1},
                {"slug": "alpha", "sha": shas[0], "ended": epoch(27), "exit": 0},
                {"slug": "alpha", "sha": shas[2], "ended": epoch(28), "exit": 0},
                {"slug": "other", "sha": shas[2], "ended": epoch(28), "exit": 0},
                {"slug": "alpha", "sha": shas[1], "ended": epoch(30), "exit": 0},
                {"slug": "alpha", "sha": shas[2], "ended": epoch(45), "exit": 0},
            ]))
            releases = root / "releases.json"
            releases.write_text(json.dumps([
                {"slug": "alpha", "sha": shas[1], "at": iso(30)},
                {"slug": "alpha", "sha": shas[2], "at": iso(45)},
            ]))
            result = subprocess.run([
                sys.executable, str(SCRIPT), "--hours", "24", "--now", iso(50), "--no-gh",
                "--prs", str(prs), "--game-repo", str(repo),
                "--releases", str(releases),
                "--log", str(root / "missing"),
            ], env=env, text=True, capture_output=True, check=True)
        self.assertIn("PR open -> merged: n=2 median=15.0m", result.stdout)
        self.assertIn("PR merged -> published: n=2 median=15.0m", result.stdout)

    def test_pr_lookup_uses_one_cached_read_per_known_merge(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            repo = root / "repo"
            repo.mkdir()
            env = {**os.environ, "HOME": str(root), "GIT_CONFIG_NOSYSTEM": "1"}
            subprocess.run(["git", "-C", str(repo), "init", "-q"], env=env, check=True)
            subprocess.run(["git", "-C", str(repo), "config", "user.name", "Test"], env=env, check=True)
            subprocess.run(["git", "-C", str(repo), "config", "user.email", "test@example.invalid"], env=env, check=True)
            subprocess.run(["git", "-C", str(repo), "commit", "--allow-empty", "-qm", "Fix alpha (#123)"], env=env, check=True)
            sha = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], env=env, text=True).strip()
            subprocess.run(["git", "-C", str(repo), "update-ref", "refs/remotes/origin/main", sha], env=env, check=True)
            base = datetime.now(timezone.utc).replace(microsecond=0)
            record = root / "pr.json"
            record.write_text(json.dumps({"number": 123, "createdAt": (base - timedelta(minutes=20)).isoformat(),
                                          "mergedAt": (base - timedelta(minutes=10)).isoformat(),
                                          "headRefOid": sha,
                                          "mergeCommit": {"oid": sha}, "files": []}))
            bin_dir = root / "bin"
            bin_dir.mkdir()
            gh = bin_dir / "gh"
            gh.write_text('#!/bin/sh\nprintf "%s\\n" "$*" >> "$GH_TEST_CALLS"\ncat "$GH_TEST_PR"\n')
            gh.chmod(0o755)
            calls = root / "gh-calls"
            env.update(PATH=f"{bin_dir}{os.pathsep}{env['PATH']}", GH_TEST_CALLS=str(calls), GH_TEST_PR=str(record))
            command = [sys.executable, str(SCRIPT), "--hours", "24", "--game-repo", str(repo), "--log", str(root / "missing")]
            first = subprocess.run(command, env=env, text=True, capture_output=True, check=True)
            second = subprocess.run(command, env=env, text=True, capture_output=True, check=True)
            self.assertEqual(len(calls.read_text().splitlines()), 1)
            self.assertEqual(json.loads((root / ".cache/ogm/review-loop-prs.json").read_text())["open-games#123"]["headRefOid"], sha)
        self.assertIn("PR open -> merged: n=1 median=10.0m", first.stdout)
        self.assertIn("PR open -> merged: n=1 median=10.0m", second.stdout)

    def test_shared_change_waits_for_each_game_in_the_recorded_selection(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            repo = root / "repo"
            repo.mkdir()
            env = {**os.environ, "HOME": str(root), "GIT_CONFIG_NOSYSTEM": "1"}
            def git(*args):
                return subprocess.check_output(["git", "-C", str(repo), *args], env=env, text=True).strip()
            git("init", "-q")
            git("config", "user.name", "Test")
            git("config", "user.email", "test@example.invalid")
            git("commit", "--allow-empty", "-qm", "merge")
            sha = git("rev-parse", "HEAD")
            base = datetime(2026, 12, 15, 12, tzinfo=timezone.utc)
            epoch = lambda minute: int((base + timedelta(minutes=minute)).timestamp())
            prs = root / "prs.json"
            prs.write_text(json.dumps([{"number": 9, "createdAt": (base + timedelta(minutes=5)).isoformat(),
                                        "mergedAt": (base + timedelta(minutes=10)).isoformat(),
                                        "headRefOid": sha,
                                        "mergeCommit": {"oid": sha}, "files": [
                                            {"path": "games/alpha/src/main.ts"}, {"path": "vendor/core/index.ts"}]}]))
            ledger = root / ".local/state/ogm/publishes.ndjson"
            ledger.parent.mkdir(parents=True)
            ledger.write_text("".join(json.dumps({"slug": slug, "sha": sha, "ended": epoch(minute), "exit": 0}) + "\n"
                                      for slug, minute in [("alpha", 15), ("beta", 30)]))
            (root / ".og-ci-9.selection").write_text("1\nalpha\nbeta\n")
            (root / ".og-ci-9.sha").write_text(sha + "\n")
            releases = root / "releases.json"
            releases.write_text(json.dumps([{"slug": slug, "sha": sha, "at": (base + timedelta(minutes=minute)).isoformat()}
                                            for slug, minute in [("alpha", 15), ("beta", 30)]]))
            result = subprocess.run([
                sys.executable, str(SCRIPT), "--now", (base + timedelta(minutes=40)).isoformat(), "--no-gh",
                "--prs", str(prs), "--game-repo", str(repo),
                "--releases", str(releases),
                "--selection-dir", str(root), "--log", str(root / "missing"),
            ], env=env, text=True, capture_output=True, check=True)
        self.assertIn("PR merged -> published: n=1 median=20.0m", result.stdout)

    def test_github_timeout_stops_further_pr_lookups_and_reports_incomplete(self):
        result = SimpleNamespace(returncode=0, stdout="First (#1)\nSecond (#2)\n")
        with tempfile.TemporaryDirectory() as directory:
            with patch.object(TICKETS, "git", return_value=result), patch.object(
                TICKETS.subprocess, "run", side_effect=subprocess.TimeoutExpired("gh", 10),
            ) as gh:
                _, complete = TICKETS.collect_prs({"open-games": Path(directory)},
                                                  datetime.now(timezone.utc) - timedelta(days=1),
                                                  Path(directory) / "cache.json", False)
        self.assertFalse(complete)
        self.assertEqual(gh.call_count, 1)

    def test_release_events_require_real_release_not_successful_build(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE games (id TEXT, github_path TEXT, github_owner TEXT, github_repo TEXT);
            CREATE TABLE builds (id TEXT, game_id TEXT, git_sha TEXT);
            CREATE TABLE game_health_release_events (game_id TEXT, game_slug TEXT, build_id TEXT, created_at TEXT);
            CREATE TABLE game_health_events (game_id TEXT, game_slug TEXT, created_at TEXT);
            INSERT INTO games VALUES ('game1', 'games/alpha', 'its-everdred', 'open-games');
            INSERT INTO games VALUES ('fork', 'games/alpha', 'someone-else', 'fork');
            INSERT INTO builds VALUES ('live', 'game1', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
            INSERT INTO builds VALUES ('skipped', 'game1', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
            INSERT INTO builds VALUES ('forkbuild', 'fork', 'cccccccccccccccccccccccccccccccccccccccc');
            INSERT INTO game_health_release_events VALUES ('game1', 'renamed', 'live', '2026-12-15T12:15:00Z');
            INSERT INTO game_health_release_events VALUES ('fork', 'alpha', 'forkbuild', '2026-12-15T12:16:00Z');
        """)
        records = TICKETS.release_events(db)
        self.assertEqual(records, [{"slug": "alpha", "sha": "a" * 40, "at": "2026-12-15T12:15:00Z"}])

    def test_initial_game_availability_without_a_recorded_build_is_unavailable(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE games (id TEXT, github_path TEXT, github_owner TEXT, github_repo TEXT);
            CREATE TABLE builds (id TEXT, game_id TEXT, git_sha TEXT);
            CREATE TABLE game_health_release_events (game_id TEXT, game_slug TEXT, build_id TEXT, created_at TEXT);
            CREATE TABLE game_health_events (game_id TEXT, game_slug TEXT, created_at TEXT);
            INSERT INTO games VALUES ('game1', 'games/alpha', 'its-everdred', 'open-games');
            INSERT INTO game_health_events VALUES ('game1', 'alpha', '2026-12-15T12:20:00Z');
        """)
        start = datetime(2026, 12, 15, 12, tzinfo=timezone.utc)
        pr = {"number": 1, "createdAt": start.isoformat(), "mergedAt": (start + timedelta(minutes=10)).isoformat(),
              "mergeCommit": {"oid": "a" * 40}, "files": [{"path": "games/alpha/src/game.ts"}]}
        with tempfile.TemporaryDirectory() as directory:
            _, published, coverage = TICKETS.ticket_latencies([pr], TICKETS.release_events(db), Path(directory),
                                                              Path(directory), start, start + timedelta(hours=1))
        self.assertEqual(published, [])
        self.assertEqual(coverage["unavailable"], 1)

    def test_unbound_shared_selection_is_not_used(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / ".og-ci-9.selection").write_text("1\nalpha\n")
            (root / ".og-ci-9.sha").write_text("b" * 40)
            pr = {"number": 9, "headRefOid": "a" * 40, "files": [{"path": "vendor/core/index.ts"}]}
            with patch.object(TICKETS.subprocess, "run", side_effect=OSError("selector unavailable")):
                self.assertIsNone(TICKETS.affected_games(pr, root, root, "a" * 40))

    def test_release_with_unknown_sha_is_unavailable(self):
        start = datetime(2026, 12, 15, 12, tzinfo=timezone.utc)
        pr = {"number": 1, "createdAt": start.isoformat(), "mergedAt": (start + timedelta(minutes=1)).isoformat(),
              "mergeCommit": {"oid": "a" * 40}, "files": [{"path": "games/alpha/src/game.ts"}]}
        releases = [{"slug": "alpha", "sha": "unknown", "at": (start + timedelta(minutes=3)).isoformat()}]
        with tempfile.TemporaryDirectory() as directory:
            _, _, coverage = TICKETS.ticket_latencies([pr], releases, Path(directory), Path(directory), start, start + timedelta(hours=1))
        self.assertEqual(coverage["unavailable"], 1)

    def test_unavailable_game_takes_precedence_over_missing_release_for_another(self):
        start = datetime(2026, 12, 15, 12, tzinfo=timezone.utc)
        pr = {"number": 1, "createdAt": start.isoformat(), "mergedAt": (start + timedelta(minutes=1)).isoformat(),
              "mergeCommit": {"oid": "a" * 40}, "files": [{"path": "games/alpha/src/game.ts"}]}
        releases = [{"slug": "beta", "sha": "unknown", "at": (start + timedelta(minutes=3)).isoformat()}]
        with tempfile.TemporaryDirectory() as directory, patch.object(TICKETS, "affected_games", return_value=["alpha", "beta"]):
            _, _, coverage = TICKETS.ticket_latencies([pr], releases, Path(directory), Path(directory), start, start + timedelta(hours=1))
        self.assertEqual(coverage["unavailable"], 1)
        self.assertEqual(coverage["pending"], 0)

    def test_release_database_uses_configured_data_directory(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {}, clear=True):
            root = Path(directory)
            env_dir = root / ".config/ogm/env"
            env_dir.mkdir(parents=True)
            (env_dir / "api.env").write_text('OGM_DATA_DIR="/srv/example-data"\n')
            self.assertEqual(TICKETS.release_database_path(root), Path("/srv/example-data/ogm.sqlite3"))

    def test_missing_git_objects_are_unavailable_not_pending(self):
        start = datetime(2026, 12, 15, 12, tzinfo=timezone.utc)
        pr = {"number": 1, "createdAt": start.isoformat(), "mergedAt": (start + timedelta(minutes=1)).isoformat(),
              "mergeCommit": {"oid": "a" * 40}, "files": [{"path": "games/alpha/src/game.ts"}]}
        releases = [{"slug": "alpha", "sha": "b" * 40, "at": (start + timedelta(minutes=3)).isoformat()}]
        with tempfile.TemporaryDirectory() as directory, patch.object(TICKETS, "git", return_value=SimpleNamespace(returncode=128)):
            _, _, coverage = TICKETS.ticket_latencies([pr], releases, Path(directory), Path(directory), start, start + timedelta(hours=1))
        self.assertEqual(coverage["pending"], 0)
        self.assertEqual(coverage["unavailable"], 1)


if __name__ == "__main__":
    unittest.main()
