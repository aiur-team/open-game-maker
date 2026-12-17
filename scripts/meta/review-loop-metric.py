#!/usr/bin/env python3
"""Report review-loop, feed-refresh, PR merge and game publication latency."""

from __future__ import annotations

import argparse
import json
import math
import statistics
from datetime import datetime, timedelta, timezone
from pathlib import Path

from review_loop_records import (
    all_picks, load_cards, load_commands, load_page_publishes, load_picks,
    load_worker_messages, read_json, review_rows, timestamp,
)
from review_ticket_metrics import collect_prs, print_ticket_latencies, read_release_database, release_database_path, ticket_latencies


def read_observations(path: Path, cutoff: datetime, until: datetime | None = None) -> list[tuple[str, float]]:
    published: dict[tuple[str, str, str], tuple[str, datetime]] = {}
    refreshes: dict[tuple[str, str, str], list[datetime]] = {}
    if not path.exists():
        return []
    with path.open(encoding="utf-8") as stream:
        for line in stream:
            try:
                row = json.loads(line)
                timestamp = datetime.fromisoformat(row["timestamp"].replace("Z", "+00:00"))
                if timestamp < cutoff or (until and timestamp > until):
                    continue
                source = str(row["source"])
                game = str(row["gameId"])
                items = row.get("items", [])
                if not isinstance(items, list):
                    continue
                if row.get("event") == "publish":
                    for item in items:
                        if isinstance(item, dict):
                            key = (source, game, str(item["id"]))
                            published[key] = (str(item["ticket"]), timestamp)
                    continue
                if row.get("event") != "feed_refresh":
                    continue
                for item in items:
                    if not isinstance(item, dict):
                        continue
                    key = (source, game, str(item["id"]))
                    refreshes.setdefault(key, []).append(timestamp)
            except (KeyError, TypeError, ValueError, json.JSONDecodeError):
                continue
    observations = []
    for key, (ticket, posted) in published.items():
        first_refresh = min((timestamp for timestamp in refreshes.get(key, []) if timestamp >= posted), default=None)
        if first_refresh is not None:
            observations.append((ticket, (first_refresh - posted).total_seconds()))
    return observations


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hours", type=float, default=24)
    parser.add_argument("--rows", action="store_true", help="print individual verdicts and feed observations")
    parser.add_argument("--now", help="ISO time to evaluate at (default: now)")
    parser.add_argument("--no-gh", action="store_true", help="use only locally cached or supplied PR records")
    parser.add_argument("--picks", action="append", type=Path, help="pick directory; repeatable")
    parser.add_argument("--commands", action="append", type=Path, help="decision store; repeatable")
    parser.add_argument("--cards", action="append", type=Path, help="card.json; repeatable")
    parser.add_argument("--page-log", "--publish-log", action="append", type=Path, help="review page publish log; repeatable")
    parser.add_argument("--rollouts", action="append", type=Path, help="worker rollout JSONL file; repeatable")
    parser.add_argument("--prs", type=Path, help="JSON array of merged PR records instead of GitHub lookups")
    parser.add_argument("--release-db", type=Path, default=release_database_path(Path.home()),
                        help="read-only game release event database")
    parser.add_argument("--releases", type=Path, help="JSON array of release events instead of the database")
    parser.add_argument("--game-repo", type=Path, default=Path.home() / "games/open-games")
    parser.add_argument("--selection-dir", type=Path, default=Path.home() / ".aiur/repo/its-everdred/open-game-maker-2000/executor")
    parser.add_argument(
        "--log",
        type=Path,
        default=Path.home() / ".local/state/ogm/review-publishes.log",
        help="feed log path (defaults to ~/.local/state/ogm/review-publishes.log)",
    )
    args = parser.parse_args()
    if not math.isfinite(args.hours) or args.hours <= 0:
        parser.error("--hours must be greater than zero")
    now = timestamp(args.now) if args.now else datetime.now(timezone.utc)
    if now is None:
        parser.error("--now must be an ISO timestamp")
    start = now - timedelta(hours=args.hours)
    home = Path.home()
    scratch = [home / ".local/state/ogm/scratch", *Path("/tmp").glob("claude-*/*/*/scratchpad")]
    # picks-in holds hand relays; picks-live mirrors the Build Queue page's picks (scratch/picks-live links to it)
    durable = [home / ".local/state/ogm/review/picks-in/picks", home / ".local/state/ogm/review/picks-live/picks"]
    picks = args.picks
    if picks is None:
        unique = {}
        for path in [*durable, *[p / "picks-live/picks" for p in scratch]]:
            unique.setdefault(path.resolve(), path)
        picks = list(unique.values())
    commands = args.commands if args.commands is not None else list((home / ".config/aiur").glob("*/*/decisions.json"))
    commands = [p for p in commands if args.commands is not None or p.parent.name in ("open-game-maker", "open-games")]
    cards = args.cards if args.cards is not None else [
        *[file for root in scratch for file in root.glob("pack-renders/*/card.json")],
        *(home / "games/open-game-maker-2000/assets-local/review/pr-looks").glob("*/card.json")]
    page_logs = args.page_log if args.page_log is not None else [home / ".local/state/ogm/review/review-publish-log.txt", *[p / "review-publish-log.txt" for p in scratch]]
    rollouts = args.rollouts if args.rollouts is not None else list((home / ".aiur/accounts/codex").glob("*/sessions/*/*/*/rollout-*.jsonl"))
    pick_quality = {"files": 0, "valid": 0, "invalid": 0}
    command_quality = {"valid": 0, "invalid": 0}
    command_data = load_commands(commands, command_quality)
    card_data = load_cards(cards)
    page_data = load_page_publishes(page_logs)
    worker_data = load_worker_messages(rollouts, start - timedelta(hours=1))
    verdicts = review_rows(all_picks(picks, command_data, pick_quality, card_data), command_data, card_data,
                           page_data, worker_data, start, now)
    done = [row for row in verdicts if row["visible"]]
    incomplete = False
    if not pick_quality["valid"]:
        print("Review pick records unavailable: no readable pick files; verdict counts may be incomplete.")
    elif pick_quality["invalid"]:
        print(f"Review pick records incomplete: {pick_quality['invalid']} unreadable or invalid files.")
        incomplete = True
    if args.picks is None and not any(pick_quality.get("paths", {}).get(str(p), {}).get("valid") for p in durable):
        print("Durable pick source is empty or unreadable; recent verdicts may be missing.")
        incomplete = True
    if not command_quality["valid"] or command_quality["invalid"]:
        print("Review decision records incomplete or unavailable; worker and round times may be missing.")
        incomplete = True
    if not any(start <= at <= now for at, _ in page_data):
        print("Review page publish records unavailable; closed loops may be missing.")
        incomplete = True
    if not any(start <= at <= now for _, _, at, _ in worker_data) and not any(
        start <= at <= now for command in command_data.values() for at in command["delivered"]
    ):
        print("Review worker delivery records unavailable; worker times may be missing.")
        incomplete = True
    def row_state(row):
        if row["visible"]:
            return "closed"
        if not row["ticket"] or not row["worker"] or not command_quality["valid"]:
            return "unknown"
        if not card_data or not any(row["pick"] <= at <= now for at, _ in page_data):
            return "unknown"
        if row["round"] and not any(row["round"] <= at <= now for at, _ in page_data):
            return "unknown"
        return "open"

    unknown = [row for row in verdicts if row_state(row) == "unknown"]
    opened = [row for row in verdicts if row_state(row) == "open"]
    if unknown:
        print(f"Review evidence is incomplete for {len(unknown)} verdicts.")
        incomplete = True
    if not verdicts:
        incomplete = True
    print(f"Review loop, last {args.hours:g} h: {len(verdicts)} verdicts, {len(done)} closed loops, "
          f"{len(opened)} open, {len(unknown)} unknown")
    medians = {}
    for label, first, last in (("verdict->worker", "pick", "worker"), ("worker->round", "worker", "round"),
                               ("round->visible", "round", "visible"), ("verdict->visible", "pick", "visible")):
        values = [(row[last] - row[first]).total_seconds() / 60 for row in verdicts if row[first] and row[last]]
        if values:
            medians[label] = statistics.median(values)
            print(f"  {label}: n={len(values)} median={medians[label]:.1f}m worst={max(values):.1f}m")
    if args.rows:
        def duration(first, last):
            return f"{(last - first).total_seconds() / 60:.1f}m" if first and last else "?"
        for row in verdicts:
            ticket = f"{row['ticket'][0]}#{row['ticket'][1]}" if row["ticket"] else "?"
            state = row_state(row)
            print(f"  {row['key']} ticket={ticket} {state} "
                  f"verdict->worker={duration(row['pick'], row['worker'])} "
                  f"worker->round={duration(row['worker'], row['round'])} "
                  f"round->visible={duration(row['round'], row['visible'])}")
    loops = [(row["visible"] - row["pick"]).total_seconds() / 60 for row in done]
    open_ages = [(now - row["pick"]).total_seconds() / 60 for row in opened]
    stages = {key: value for key, value in medians.items() if key != "verdict->visible"}
    slowest = max(stages, key=stages.get) if stages else "none"
    median = f"{statistics.median(loops):.0f}" if loops else "na"
    worst = f"{max(loops):.0f}" if loops else "na"
    if not pick_quality["valid"]:
        print(f"REVIEW_LOOP hours={args.hours:g} n=na open=na median_min=na worst_min=na status=unavailable")
    else:
        status = "partial" if incomplete else "complete"
        print(f"REVIEW_LOOP hours={args.hours:g} n={len(done)} open={len(open_ages)} "
              f"unknown={len(unknown)} "
              f"median_min={median} worst_min={worst} open_worst_min={max(open_ages, default=0):.0f} "
              f"slowest_stage=\"{slowest}\" "
              f"slowest_median_min={stages.get(slowest, 0):.0f} target_median_min=15 status={status}")
    rows = read_observations(args.log, start, now)
    if not rows:
        print("No review feed observations in the selected window.")
    else:
        seconds = [elapsed for _, elapsed in rows]
        print(f"S6 first feed refresh: {len(rows)} rounds; median {statistics.median(seconds):.1f}s; worst {max(seconds):.1f}s")
        if args.rows:
            for ticket, elapsed in rows:
                print(f"ticket {ticket}: {elapsed:.1f}s")
    if args.prs:
        prs = read_json(args.prs)
        if not isinstance(prs, list):
            parser.error("--prs must be a JSON array")
    else:
        prs, complete = collect_prs({"open-games": args.game_repo, "open-game-maker": home / "games/open-game-maker-2000"},
                                   start, home / ".cache/ogm/review-loop-prs.json", args.no_gh)
        print("PR discovery uses local origin/main; stale refs can omit recent merges.")
        if not complete:
            print("PR discovery incomplete: a checkout or GitHub record was unavailable.")
    releases = read_json(args.releases) if args.releases else read_release_database(args.release_db)
    if releases is not None and not isinstance(releases, list):
        parser.error("--releases must be a JSON array")
    if releases is None:
        print("Game release events unavailable; successful builds alone do not prove publication.")
    print_ticket_latencies(*ticket_latencies(prs, releases, args.game_repo, args.selection_dir, start, now))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
