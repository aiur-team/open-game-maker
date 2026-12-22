"""Measure PR merge and game publication times from PR records and the publish ledger."""

from __future__ import annotations

import json
import os
import re
import sqlite3
import statistics
import subprocess
import sys
from contextlib import closing
from pathlib import Path

from review_loop_records import read_json, timestamp


def git(repo, *args):
    try:
        return subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.SubprocessError):
        return None


def collect_prs(repositories, start, cache_path, no_gh):
    cache = read_json(cache_path)
    if not isinstance(cache, dict):
        cache = {}
    changed = False
    complete = True
    failed = False
    for name, repo in repositories.items():
        if failed:
            break
        result = git(repo, "log", "--first-parent", f"--since={start.isoformat()}", "--format=%s", "origin/main")
        if not result or result.returncode:
            complete = False
            continue
        numbers = set()
        for subject in result.stdout.splitlines():
            match = re.search(r"(?:Merge pull request #|\(#)(\d+)(?:\)|\b)", subject)
            if match:
                numbers.add(match[1])
        for number in sorted(numbers, key=int):
            key = f"{name}#{number}"
            if key in cache:
                continue
            if no_gh:
                complete = False
                continue
            try:
                result = subprocess.run([
                    "gh", "pr", "view", number, "-R", f"its-everdred/{name}", "--json",
                    "number,title,body,headRefName,headRefOid,baseRefName,mergeable,files,comments,reviews,createdAt,mergedAt,mergeCommit",
                ], capture_output=True, text=True, timeout=10, check=True)
                pr = json.loads(result.stdout)
                if isinstance(pr, dict) and pr.get("mergedAt"):
                    cache[key] = {key: pr.get(key) for key in ("number", "createdAt", "mergedAt", "mergeCommit", "headRefOid", "files")}
                    cache[key]["repository"] = name
                    changed = True
                else:
                    complete = False
            except (OSError, ValueError, subprocess.SubprocessError):
                print(f"note: could not read {name} PR #{number}", file=sys.stderr)
                complete = False
                failed = True
                break
    if changed:
        try:
            cache_path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            temporary = cache_path.with_suffix(".tmp")
            temporary.write_text(json.dumps(cache), encoding="utf-8")
            temporary.chmod(0o600)
            temporary.replace(cache_path)
        except OSError:
            print("note: could not save the PR metric cache", file=sys.stderr)
    return list(cache.values()), complete


def release_events(db):
    """Release-pointer events are proof of publication; successful builds alone are not."""
    rows = db.execute("""
        SELECT CASE WHEN g.github_path LIKE 'games/%' THEN substr(g.github_path, 7) ELSE e.game_slug END,
               b.git_sha, e.created_at, g.github_owner, g.github_repo
        FROM game_health_release_events e
        LEFT JOIN builds b ON b.id = e.build_id AND b.game_id = e.game_id
        LEFT JOIN games g ON g.id = e.game_id
    """)
    records = []
    for slug, sha, at, owner, repo in rows:
        if owner and repo and (owner.lower(), repo.lower()) != ("its-everdred", "open-games"):
            continue
        records.append({"slug": slug, "sha": sha if owner and repo else None, "at": at})
    activations = db.execute("""
        SELECT CASE WHEN g.github_path LIKE 'games/%' THEN substr(g.github_path, 7) ELSE e.game_slug END,
               e.created_at, g.github_owner, g.github_repo
        FROM game_health_events e LEFT JOIN games g ON g.id = e.game_id
    """)
    for slug, at, owner, repo in activations:
        if owner and repo and (owner.lower(), repo.lower()) != ("its-everdred", "open-games"):
            continue
        records.append({"slug": slug, "sha": None, "at": at})
    return records


def release_database_path(home):
    data_dir = os.environ.get("OGM_DATA_DIR")
    if not data_dir:
        env_dir = Path(os.environ.get("OGM_ENV_DIR") or home / ".config/ogm/env")
        try:
            for line in (env_dir / "api.env").read_text(encoding="utf-8").splitlines():
                key, separator, value = line.partition("=")
                if separator and key.strip() == "OGM_DATA_DIR":
                    data_dir = value.strip().strip('"\'')
                    break
        except OSError:
            pass
    return Path(data_dir).expanduser() / "ogm.sqlite3" if data_dir else home / ".local/share/ogm/data/ogm.sqlite3"


def read_release_database(path):
    try:
        with closing(sqlite3.connect(f"{Path(path).resolve().as_uri()}?mode=ro", uri=True, timeout=2)) as db:
            return release_events(db)
    except (OSError, sqlite3.Error):
        return None


def publish_records(rows, now):
    records = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        at = timestamp(row.get("at"))
        if row.get("slug") and at and at <= now:
            records.append((str(row["slug"]), str(row["sha"]) if row.get("sha") else None, at))
    return sorted(records, key=lambda item: item[2])


def affected_games(pr, game_repo, selection_dir, sha):
    number = str(pr.get("number") or "")
    if number.isdigit():
        try:
            lines = (selection_dir / f".og-ci-{number}.selection").read_text(encoding="utf-8").splitlines()
            tested_head = (selection_dir / f".og-ci-{number}.sha").read_text(encoding="utf-8").strip()
            if (tested_head and tested_head == pr.get("headRefOid") and lines and lines[0] in ("0", "1")
                    and all(re.fullmatch(r"[A-Za-z0-9_-]+", line) for line in lines[1:])):
                return set(lines[1:])
        except OSError:
            pass
    files = pr.get("files") or []
    paths = [str(file.get("path") or "") for file in files if isinstance(file, dict)]
    if not paths:
        return None
    games = {parts[1] for path in paths if len(parts := path.split("/")) >= 3 and parts[0] == "games"}
    shared = any(path in ("package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.base.json")
                 or path.startswith(("packages/", "vendor/")) for path in paths)
    if not shared:
        return games
    selector = Path(__file__).resolve().parents[2] / "ops/patches/og-affected-games.ts"
    env = dict(os.environ)
    env.setdefault("NODE_PATH", str(Path.home() / "ogm-stack/packages/gm-cli/node_modules"))
    try:
        result = subprocess.run(["node", str(selector), str(game_repo), f"{sha}^", sha],
                                capture_output=True, text=True, env=env, timeout=30, check=True)
        lines = result.stdout.splitlines()
        if lines and lines[0] in ("0", "1") and all(re.fullmatch(r"[A-Za-z0-9_-]+", line) for line in lines[1:]):
            return set(lines[1:])
    except (OSError, subprocess.SubprocessError):
        pass
    return None


def ticket_latencies(prs, releases, game_repo, selection_dir, start, now):
    merged, published = [], []
    coverage = {"pending": 0, "unavailable": 0}
    records = publish_records(releases, now) if releases is not None else []
    ancestors = {}
    for pr in prs:
        if not isinstance(pr, dict):
            continue
        opened, merge = timestamp(pr.get("createdAt")), timestamp(pr.get("mergedAt"))
        if not opened or not merge or not (start <= merge <= now) or opened > merge:
            continue
        merged.append((merge - opened).total_seconds() / 60)
        if pr.get("repository", "open-games") not in ("open-games", "its-everdred/open-games"):
            continue
        sha = (pr.get("mergeCommit") or {}).get("oid")
        if not isinstance(sha, str) or not re.fullmatch(r"[0-9a-f]{40}", sha):
            coverage["unavailable"] += 1
            continue
        games = affected_games(pr, game_repo, selection_dir, sha)
        if games is None:
            coverage["unavailable"] += 1
            continue
        if not games:
            continue
        if releases is None:
            coverage["unavailable"] += 1
            continue
        times = []
        uncertain = False
        for game in games:
            first = None
            for slug, revision, ended in records:
                if slug != game or ended < merge:
                    continue
                if not revision or not re.fullmatch(r"[0-9a-f]{40}", revision):
                    uncertain = True
                    break
                pair = (sha, revision)
                if pair not in ancestors:
                    result = git(game_repo, "merge-base", "--is-ancestor", sha, revision)
                    ancestors[pair] = result.returncode if result else None
                if ancestors[pair] == 0:
                    first = ended
                    break
                if ancestors[pair] != 1:
                    uncertain = True
                    break
            if first is not None:
                times.append(first)
        if len(times) == len(games):
            published.append((max(times) - merge).total_seconds() / 60)
        elif uncertain:
            coverage["unavailable"] += 1
        else:
            coverage["pending"] += 1
    return merged, published, coverage


def print_ticket_latencies(merged, published, coverage):
    for name, values in (("PR open -> merged", merged), ("PR merged -> published", published)):
        median = f"{statistics.median(values):.1f}m" if values else "na"
        print(f"{name}: n={len(values)} median={median}")
    print(f"Game PR publication coverage: no_release_record={coverage['pending']} unavailable={coverage['unavailable']}")
