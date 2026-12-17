"""Read the local review relay, decision, worker and page-publish records."""

from __future__ import annotations

import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path


def timestamp(value):
    try:
        result = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return result if result.tzinfo else result.replace(tzinfo=timezone.utc)
    except (AttributeError, TypeError, ValueError):
        return None


def read_json(path):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError, UnicodeError):
        return None


def json_lines(path):
    try:
        with Path(path).open(encoding="utf-8", errors="replace") as stream:
            for line in stream:
                try:
                    row = json.loads(line)
                    if isinstance(row, dict):
                        yield row
                except ValueError:
                    continue
    except OSError:
        return


def load_picks(picks_dir, quality=None):
    """Read a pick directory, including both relay envelopes and older plain records."""
    picks = {}
    path = Path(picks_dir)
    for file in sorted(path.glob("*.json")):
        if quality is not None:
            quality["files"] += 1
        data = read_json(file)
        if isinstance(data, dict) and isinstance(data.get("data"), dict):
            data = data["data"]
        if not isinstance(data, dict):
            if quality is not None:
                quality["invalid"] += 1
            continue
        if (data.get("done") is False and not data.get("final_by")) or ("delivered" in data and "at" not in data):
            # an unfinished pick (the relay finalises idle ones with final_by) or a relay delivery marker
            if quality is not None:
                quality["valid"] += 1
            continue
        try:
            at = datetime.fromtimestamp(float(data["at"]) / 1000, timezone.utc)
        except (KeyError, TypeError, ValueError, OverflowError, OSError):
            if quality is not None:
                quality["invalid"] += 1
            continue
        if quality is not None:
            quality["valid"] += 1
        choice = data.get("label") or data.get("choice") or "answered"
        pick = {"first": at, "last": at, "note": str(data.get("note") or "").strip(), "label": str(choice)}
        if str(data.get("ticket") or "0") != "0":
            pick["source"] = {"repo": repo_name(data.get("repo")), "ticket": str(data["ticket"])}
        # Build Queue per-image picks (<card>--<image>) are one verdict on their card
        key = data["card"] if isinstance(data.get("card"), str) and data["card"] else file.stem
        prior = picks.get(key)
        if prior:
            if prior["last"] > at:
                pick.update(label=prior["label"], note=prior["note"] or pick["note"])
            else:
                pick["note"] = pick["note"] or prior["note"]
            pick["first"], pick["last"] = min(prior["first"], at), max(prior["last"], at)
            if "source" in prior:
                pick.setdefault("source", prior["source"])
        picks[key] = pick
    ledger = path.parent.parent / "review-all-relayed.txt"
    try:
        for line in ledger.read_text(encoding="utf-8", errors="replace").splitlines():
            key, _, at = line.partition("@")
            if key in picks and at.isdigit():
                try:
                    picks[key]["first"] = min(picks[key]["first"], datetime.fromtimestamp(int(at) / 1000, timezone.utc))
                except (ValueError, OverflowError, OSError):
                    continue
    except OSError:
        pass
    return picks


def all_picks(paths, commands, quality=None, cards=None):
    picks = {}
    for path in paths:
        source_quality = {"files": 0, "valid": 0, "invalid": 0} if quality is not None else None
        for key, pick in load_picks(path, source_quality).items():
            prior = picks.get(key)
            if prior:
                if "source" in prior:
                    pick.setdefault("source", prior["source"])
                pick["first"] = min(prior["first"], pick["first"])
                if prior["last"] > pick["last"]:
                    pick.update(last=prior["last"], note=prior["note"], label=prior["label"])
                elif prior["last"] == pick["last"]:
                    pick["note"] = pick["note"] or prior["note"]
                    if pick["label"] == "answered":
                        pick["label"] = prior["label"]
            picks[key] = pick
        if quality is not None:
            for field in ("files", "valid", "invalid"):
                quality[field] += source_quality[field]
            quality.setdefault("paths", {})[str(path)] = source_quality
    cards = cards or {}
    represented_cards = {id(cards[key]) for key in picks if key in cards}
    for key, command in commands.items():
        if key not in picks and command.get("answered") and (key not in cards or id(cards[key]) not in represented_cards):
            at = command["answered"]
            picks[key] = {"first": at, "last": at, "note": "", "label": "answered"}
    return picks


def repo_name(value):
    return "open-games" if "open-games" in str(value) or value == "og" else "core"


def load_commands(paths, quality=None):
    commands = {}
    for path in paths:
        data = read_json(path)
        entries = data.get("decisions", []) if isinstance(data, dict) else []
        if quality is not None:
            if isinstance(data, dict) and isinstance(data.get("decisions"), (dict, list)):
                quality["valid"] += 1
            else:
                quality["invalid"] += 1
        if isinstance(entries, dict):
            entries = entries.values()
        elif not isinstance(entries, list):
            continue
        repo = repo_name(path)
        for entry in entries:
            if (not isinstance(entry, dict) or entry.get("route_policy") not in (None, "human_only")
                    or entry.get("audience") not in (None, "creator")):
                continue
            ticket = entry.get("ticket") or {}
            ticket = ticket.get("identifier") if isinstance(ticket, dict) else ticket
            created = timestamp(entry.get("created_at"))
            answer = entry.get("answer") or {}
            if not entry.get("decision_id") or not ticket or not created:
                continue
            commands[entry["decision_id"]] = {
                "repo": repo, "ticket": str(ticket), "created": created,
                "answered": timestamp(answer.get("accepted_at")) if isinstance(answer, dict) else None,
                "delivered": [],
            }
        for event in json_lines(Path(path).with_name("decisions.ndjson")):
            command = commands.get(event.get("decision_id"))
            delivered = timestamp(event.get("occurred_at"))
            if command and delivered and event.get("event_type") == "delivered":
                command["delivered"].append(delivered)
    return commands


def load_cards(paths):
    cards = {}
    for path in paths:
        data = read_json(path)
        if not isinstance(data, dict):
            continue
        tickets = data.get("tickets") if isinstance(data.get("tickets"), list) else []
        tickets = {str(t) for t in [*tickets, data.get("ticket")] if t and str(t) != "0"}
        if not tickets:
            continue
        slug = re.sub(r"[^\w-]", "-", Path(path).parent.name)[:80]
        link = re.search(r"github\.com/([^/]+/[^/]+)/pull/\d+", str(data.get("link") or ""))
        prefix = "pr-look-" if data.get("pr") or link else "pack-renders-"
        parents = Path(path).resolve().parents
        rekeys = read_json(parents[2] / "rekey.json") if len(parents) > 2 else None
        key = prefix + slug
        if isinstance(rekeys, dict):
            key = rekeys.get(key, key)
        key = str(data.get("key") or key)
        try:
            created = datetime.fromtimestamp(Path(path).stat().st_mtime, timezone.utc)
        except OSError:
            continue
        cards[key] = {"repo": repo_name(data.get("repo") or (link[1] if link else "")),
                      "tickets": sorted(tickets), "created": created}
        aliases = data.get("answers") if isinstance(data.get("answers"), list) else data.get("aliases", [])
        for alias in aliases if isinstance(aliases, list) else []:
            cards[str(alias)] = cards[key]
    return cards


def load_page_publishes(paths):
    events = []
    for path in paths:
        try:
            lines = Path(path).read_text(encoding="utf-8", errors="replace").splitlines()
            day = datetime.fromtimestamp(Path(path).stat().st_mtime).date()
        except OSError:
            continue
        later = None
        for line in reversed(lines):
            match = re.match(r"(\d\d):(\d\d) published v(\S*).*?keys=(.*)$", line.strip())
            if not match:
                continue
            hour, minute = int(match[1]), int(match[2])
            epoch = re.match(r"(\d{10})-", match[3])
            if hour > 23 or minute > 59:
                continue
            if epoch:
                at = datetime.fromtimestamp(int(epoch[1]), timezone.utc)
                day = at.astimezone().date()
            else:
                hm = hour * 60 + minute
                if later is not None and hm > later:
                    day -= timedelta(days=1)
                at = datetime(day.year, day.month, day.day, hour, minute).astimezone().astimezone(timezone.utc)
            later = hour * 60 + minute
            events.append((at, set(match[4].split())))
    return sorted(events, key=lambda event: event[0])


def load_worker_messages(paths, start):
    messages = []
    for path in paths:
        repo = ticket = None
        try:
            if datetime.fromtimestamp(Path(path).stat().st_mtime, timezone.utc) < start:
                continue
            stream = Path(path).open(encoding="utf-8", errors="replace")
        except OSError:
            continue
        with stream:
            for index, line in enumerate(stream):
                if not repo and (index >= 10 or '"session_meta"' not in line):
                    if index >= 10:
                        break
                    continue
                if repo and ('"role"' not in line or '"user"' not in line):
                    continue
                try:
                    row = json.loads(line)
                except ValueError:
                    continue
                payload = row.get("payload") if isinstance(row, dict) else None
                if not isinstance(payload, dict):
                    continue
                if row.get("type") == "session_meta":
                    cwd = str(payload.get("cwd") or "")
                    match = re.search(r"/(open-game-maker|open-games)/(\d+)(?:/|$)", cwd)
                    if not match:
                        match = re.search(r"/(open-game-maker|open-games)-worktrees/(?:pc-|ogm-|pr-)?(\d+)(?:[-/]|$)", cwd)
                    if match:
                        repo, ticket = repo_name(match[1]), match[2]
                    else:
                        match = re.search(r"/ogm-codex/w/(\d+)(?:/|$)", cwd)
                        if not match:
                            break
                        repo, ticket = "core", match[1]
                    continue
                at = timestamp(row.get("timestamp"))
                if repo and ticket and at and at >= start and payload.get("role") == "user":
                    content = payload.get("content")
                    if isinstance(content, list):
                        text = "\n".join(str(part.get("text") or "") for part in content if isinstance(part, dict))
                    else:
                        text = str(content or "")
                    messages.append((repo, ticket, at, text))
    return messages


def source_tickets(source):
    if not source:
        return set()
    return {(source["repo"], str(ticket)) for ticket in source.get("tickets", [source.get("ticket")]) if ticket}


def review_rows(picks, commands, cards, publishes, messages, start, now):
    selected = [(key, pick) for key, pick in picks.items() if start <= pick["first"] <= now]
    rows = []
    source_of = lambda name, item: commands.get(name) or cards.get(name) or item.get("source")
    for key, pick in sorted(selected, key=lambda item: item[1]["first"]):
        source = source_of(key, pick)
        at = pick["first"]
        needles = [key] + ([pick["note"]] if len(pick["note"]) >= 8 else [f"his words: {pick['label']}"])
        possible = source_tickets(source)
        aliases = [name for name, card in cards.items() if source is card]
        if len(possible) > 1:
            next_pick = min((p["first"] for k, p in selected if p["first"] > at and
                             possible & source_tickets(source_of(k, p))),
                            default=now + timedelta(microseconds=1))
            matched = {(repo, number) for repo, number, t, text in messages
                       if (repo, number) in possible and at <= t < next_pick and any(needle in text for needle in needles)}
            for name in aliases:
                command = commands.get(name, {})
                if any(at <= t < next_pick for t in command.get("delivered", [])):
                    matched.update(possible & source_tickets(command))
            possible = matched
        ticket = next(iter(possible)) if len(possible) == 1 else None
        following = [p["first"] for k, p in selected if p["first"] > at and
                     ticket and ticket in source_tickets(source_of(k, p))]
        end = min(following, default=now + timedelta(microseconds=1))
        received = [t for repo, number, t, text in messages if ticket == (repo, number) and at <= t < end
                    and any(needle in text for needle in needles)]
        for name in {key, *aliases}:
            command = commands.get(name, {})
            if ticket and ticket in source_tickets(command):
                received.extend(t for t in command.get("delivered", []) if at <= t < end)
        worker = min(received, default=None)
        candidates = list(commands.items()) + [(name, item) for name, item in cards.items()
                                               if name != key and item is not cards.get(key)]
        previously_shown = {name for t, keys in publishes if t <= at for name in keys}
        has_prior_page = any(t <= at for t, _ in publishes)
        eligible = [(name, item["created"]) for name, item in candidates
                    if ticket and ticket in source_tickets(item) and worker and worker < item["created"] < end
                    and (name in commands or (has_prior_page and name not in previously_shown))]
        shown = [(t, created, name) for name, created in eligible for t, keys in publishes
                 if name in keys and created <= t < end and t <= now]
        if shown:
            visible, created, name = min(shown)
            next_round = (name, created)
        else:
            visible = None
            next_round = min(eligible, key=lambda item: item[1], default=None)
        rows.append({"key": key, "ticket": ticket, "pick": at, "worker": worker,
                     "round": next_round[1] if next_round else None, "visible": visible})
    return rows
