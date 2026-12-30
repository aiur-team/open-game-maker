"""List every pack and download on disk with the preprocessing steps it still lacks (core #1774).

A pack is up to today's standard when it is in catalog.json and has a tagged collection card and item cards.
Visual packs also need a lineup or contact sheet. World art needs a set or compatible_with in its card. A download is anything under
the download folders that no pack.json or pack id names; an inbox drop is open until it has an intake.json.
A folder holding nothing but a fetch record (sources.json) is not a download. A download triaged without becoming a
pack (installed elsewhere, a duplicate, declined, failed) is listed under "recorded" with the outcome, reason and
ticket from assets-local/download-outcomes.json, and never raises an alert.

Scope coverage (core #2382): with --games <open-games checkout>, each game's `games/<slug>/assets.scope.json` is resolved
against the catalog, and the report lists the packs in its scope and which of those still have gaps. A catalog entry
without the scope tags (`artist`, `styles`, `subpacks` from build_catalog.py) is a `scope-tags` gap: no game scope can
match it. --pack <id> prints the games whose scope takes in that pack (the intake report line).

Run: python3 -I scripts/assets/audit.py [--library assets-local] [--downloads DIR ...] [--games DIR] [--json]
     [--alerts HOURS] [--pack ID]
--alerts prints one line per kind of gap older than HOURS (silent when none), for the hourly health check.
"""
import argparse
import json
import re
import time
from itertools import chain
from pathlib import Path

DEFAULT_LIBRARY = Path(__file__).resolve().parents[2] / "assets-local"
DEFAULT_DOWNLOADS = [Path.home() / "Downloads" / d for d in ("humble-assets", "itch", "profantasy")]
ARCHIVE = re.compile(r"\.(zip|7z|rar|unitypackage|tar|tgz|gz)$", re.I)
VISUAL = {"2d", "3d", "ui", "icons"}
# Installers, manuals, stage/output folders and Unreal working copies (-ue, -ue-x) are not packs.
SKIP_DOWNLOAD = re.compile(r"\.(exe|pdf|deb|msi|log)$|-(stage|out|render)$|(^|-)ue(-x)?(-|$)", re.I)
OUTCOMES = "download-outcomes.json"


def outcomes(library: Path) -> dict:
    """Triage records by download path: {path: {"outcome", "reason", "into"?, "ticket"?}} (~ expands to home)."""
    data = read_json(library / OUTCOMES) or {}
    return {str(Path(o["path"]).expanduser().absolute()): o for o in data.get("downloads", [])
            if isinstance(o, dict) and isinstance(o.get("path"), str) and o.get("outcome")}


def holds_nothing(d: Path) -> bool:
    """An empty folder, or one whose only file is a fetch record (sources.json) that lists no files."""
    try:
        entries = [c for c in d.iterdir() if not c.name.startswith(".")]
    except OSError:
        return False
    if not entries:
        return True
    if [c.name for c in entries] != ["sources.json"]:
        return False
    record = read_json(entries[0])
    return record is not None and not record.get("files")


def norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def read_json(p: Path):
    try:
        data = json.loads(p.read_text())
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def strings(v):
    if isinstance(v, str):
        yield v
    elif isinstance(v, dict):
        for x in v.values():
            yield from strings(x)
    elif isinstance(v, list):
        for x in v:
            yield from strings(x)


def age_h(p: Path, now: float) -> float:
    try:
        return round((now - p.lstat().st_mtime) / 3600, 1)
    except OSError:
        return 0.0


def needs_style_set(card: dict, describe: dict) -> bool:
    """World art needs compatibility metadata. Shared utilities, motion and standalone effects have independent uses."""
    if describe.get("style_family") == "any":
        return False
    roles = describe.get("roles")
    if isinstance(roles, list) and "effect" in roles and all(role in ("effect", "projectile", "feedback") for role in roles):
        return False
    info = card.get("collection_info")
    counts = info.get("counts") if isinstance(info, dict) else None
    return not (isinstance(counts, dict) and counts and all(key.split("/")[0] == "anim" for key in counts))


def audio_item_tags_covered(first: dict, more_cards) -> bool:
    """Pure music packs carry both tag dimensions on each active music card."""
    found_music = False
    found_other_audio = False
    for card in chain((first,), (read_json(path) or {} for path in more_cards)):
        if card.get("kind") != "audio" or card.get("status") in ("quarantined", "rejected"):
            continue
        if not str(card.get("subkind", "")).startswith("music/"):
            found_other_audio = True
            continue
        found_music = True
        describe = card.get("describe")
        if not isinstance(describe, dict) or not describe.get("moods") or not describe.get("genre"):
            return False
    return not found_other_audio if found_music else first.get("status") == "tagged"


def pack_missing(d: Path, entry, card) -> list:
    missing = []
    if entry is None:
        missing.append("catalog")
    elif "artist" not in entry:
        missing.append("scope-tags")
    if card is None:
        return missing + ["card"]
    cards = d / "cards"
    items = cards.rglob("*.card.json")
    item = next(items, None)
    category = (entry or {}).get("category")
    if card.get("status") != "tagged":
        first = (read_json(item) or {}) if item is not None else {}
        covered = audio_item_tags_covered(first, items) if category == "audio" else first.get("status") == "tagged"
        if not covered:
            missing.append("tags")
    if item is None:
        missing.append("item-cards")
    if category in VISUAL:
        if not (card.get("previews") or (d / "lineup.png").exists() or next(d.glob("*contact*"), None)
                or (d / "sheets").is_dir()):
            missing.append("lineup")
        describe = card.get("describe") if isinstance(card.get("describe"), dict) else {}
        if needs_style_set(card, describe) and not (describe.get("set") or describe.get("compatible_with")):
            missing.append("set")
    return missing


def scope_packs(scope: dict, entries: dict) -> list:
    """Pack ids a game's asset scope takes in, whole or through a sub-pack. Same rule as resolveAssetScope in
    packages/contracts/src/asset-scope.ts: excludes win; a pack is in when listed, when one of its sub-packs is listed,
    or when it matches every non-empty one of artists and styles; nothing included means every pack."""
    inc, exc = scope.get("include") or {}, scope.get("exclude") or {}
    get = lambda rules, key: set(rules.get(key) or [])
    artists, styles, packs, subpacks = (get(inc, k) for k in ("artists", "styles", "packs", "subpacks"))
    open_scope = not (artists or styles or packs or subpacks)
    out = []
    for pid, e in sorted(entries.items()):
        artist = e.get("artist") or norm(e.get("vendor") or "") or None
        tags = set(e.get("styles") or [])
        if pid in get(exc, "packs") or (artist and artist in get(exc, "artists")) or tags & get(exc, "styles"):
            continue
        whole = open_scope or pid in packs or ((artists or styles) and (not artists or artist in artists)
                                                and (not styles or bool(tags & styles)))
        if whole or any(s.split("/", 1)[0] == pid for s in subpacks):
            out.append(pid)
    return out


def scopes(games: Path, entries: dict, packs: list) -> list:
    missing = {p["id"]: p for p in packs}
    out = []
    for f in sorted(games.glob("games/*/assets.scope.json")):
        scope = read_json(f)
        if scope is None:
            out.append({"game": f.parent.name, "packs": [], "gaps": [], "error": "unreadable", "age_h": 0.0})
            continue
        ids = scope_packs(scope, entries)
        gaps = [i for i in ids if missing.get(i, {}).get("missing")]
        empty = not ids and any((scope.get("include") or {}).values())
        out.append({"game": f.parent.name, "packs": ids, "gaps": gaps, **({"error": "no pack in scope"} if empty else {}),
                    "age_h": max([missing[i]["age_h"] for i in gaps if i in missing], default=0.0)})
    return out


def audit(library: Path, downloads: list, now: float | None = None, games: Path | None = None) -> dict:
    now = time.time() if now is None else now
    catalog = read_json(library / "catalog.json") or {}
    entries = {p["id"]: p for p in catalog.get("packs", []) if isinstance(p, dict) and "id" in p}
    packs, tokens = [], set()
    for pj in sorted((library / "packs").glob("*/pack.json")) + sorted((library / "inspiration").glob("*/pack.json")):
        d = pj.parent
        # Exact names only: each path part of every string a pack.json records (folders, archives), and the pack id.
        tokens.update(part for v in strings(read_json(pj)) for part in re.split(r"[/\\]", v.lower()) if part)
        tokens.update({d.name, norm(d.name)})
        tokens.update(f.name.lower() for f in d.glob("*/originals/*"))
        if d.parent.name == "packs":
            missing = pack_missing(d, entries.get(d.name), read_json(d / "collection.card.json"))
            packs.append({"id": d.name, "missing": missing, "age_h": age_h(pj, now)})
    found, recorded, triaged = [], [], outcomes(library)
    for root in downloads:
        if not root.is_dir():
            continue
        for child in sorted(root.iterdir()):
            if child.name.startswith(".") or SKIP_DOWNLOAD.search(child.name):
                continue
            try:
                # A bundle folder of pack folders (Humble's game-audio-collection) is listed pack by pack.
                subs = [c for c in child.iterdir() if not c.name.startswith(".")] if child.is_dir() else []
                items = subs if subs and all(c.is_dir() for c in subs) else [child]
            except OSError:
                found.append({"path": str(child), "missing": ["unreadable"], "age_h": age_h(child, now)})
                continue
            for item in items:
                if item.is_dir() and holds_nothing(item):
                    continue
                # A pack records its download by folder name or by the archive names in its originals.
                try:
                    files = [f.name.lower() for f in item.iterdir() if ARCHIVE.search(f.name)] if item.is_dir() else []
                except OSError:
                    found.append({"path": str(item), "missing": ["unreadable"], "age_h": age_h(item, now)})
                    continue
                names = {item.name.lower(), norm(item.stem)} - {""}
                if names & tokens or tokens.intersection(files) or {norm(n) for n in names} & tokens:
                    continue
                record = triaged.get(str(item.absolute()))
                if record:
                    recorded.append({"path": str(item), **{k: record[k] for k in ("outcome", "reason", "into", "ticket")
                                                          if k in record}})
                    continue
                found.append({"path": str(item), "missing": ["intake"], "age_h": age_h(item, now)})
    inbox = []
    queue = library / "inbox" / "queue.jsonl"
    if queue.exists():
        for line in queue.read_text(errors="replace").splitlines():
            try:
                q = json.loads(line)
            except ValueError:
                continue
            if not isinstance(q, dict):
                continue
            manifest = library / "inbox" / str(q.get("manifest", ""))
            if q.get("manifest") and not (manifest.parent / "intake.json").exists():
                inbox.append({"manifest": q["manifest"], "missing": ["intake"],
                              "age_h": age_h(manifest if manifest.exists() else queue, now)})
    report = {"packs": packs, "downloads": found, "recorded": recorded, "inbox": inbox}
    if games is not None:
        report["scopes"] = scopes(games, entries, packs)
    return report


def alerts(report: dict, hours: float) -> list:
    lines = []
    by_step = {}
    for p in report["packs"]:
        if p["missing"] and p["age_h"] > hours:
            for step in p["missing"]:
                by_step.setdefault(step, []).append(p["id"])
    for step, ids in sorted(by_step.items()):
        lines.append(f"ASSET-GAP {step}: {len(ids)} packs over {hours:g} h, e.g. {', '.join(ids[:3])}")
    for s in report.get("scopes", []):
        if s.get("error"):
            # A scope that takes in nothing hides every asset from the game's workers (2026-12-11: a catalog rebuilt
            # with a stale build_catalog.py dropped the tags and Goblin Cellar's Kenney scope matched no pack).
            lines.append(f"ASSET-GAP scope {s['game']}: {s['error']}")
        elif s["gaps"] and s["age_h"] > hours:
            lines.append(f"ASSET-GAP scope {s['game']}: {len(s['gaps'])} of its {len(s['packs'])} packs have gaps, "
                         f"e.g. {', '.join(s['gaps'][:3])}")
    old = [d["path"] for d in report["downloads"] if d["age_h"] > hours]
    if old:
        lines.append(f"ASSET-GAP download not in library: {len(old)} over {hours:g} h, e.g. {', '.join(Path(p).name for p in old[:3])}")
    old = [i["manifest"] for i in report["inbox"] if i["age_h"] > hours]
    if old:
        lines.append(f"ASSET-GAP inbox drop without intake.json: {len(old)} over {hours:g} h, e.g. {', '.join(old[:3])}")
    return lines


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--library", type=Path, default=DEFAULT_LIBRARY)
    ap.add_argument("--downloads", type=Path, nargs="*", default=DEFAULT_DOWNLOADS)
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--alerts", type=float, metavar="HOURS")
    ap.add_argument("--games", type=Path, help="an open-games checkout: report each game's asset scope coverage")
    ap.add_argument("--pack", help="print the games whose asset scope takes in this pack (needs --games)")
    a = ap.parse_args()
    if a.pack and a.games is None:
        ap.error("--pack needs --games")
    report = audit(a.library, a.downloads, games=a.games)
    if a.pack:
        names = [s["game"] for s in report["scopes"] if a.pack in s["packs"]]
        print(f"scope\t{a.pack}\t{', '.join(names) if names else 'no game scope'}")
    elif a.alerts is not None:
        for line in alerts(report, a.alerts):
            print(line)
    elif a.json:
        print(json.dumps(report, indent=1))
    else:
        for p in report["packs"]:
            print(f"pack\t{p['id']}\t{'ok' if not p['missing'] else 'missing ' + ','.join(p['missing'])}")
        for d in report["downloads"]:
            print(f"download\t{d['path']}\tmissing intake")
        for d in report["recorded"]:
            print(f"download\t{d['path']}\t{d['outcome']}: {d.get('reason', '')}"
                  + (f" ({d['ticket']})" if d.get("ticket") else ""))
        for i in report["inbox"]:
            print(f"inbox\t{i['manifest']}\tmissing intake")
        for s in report.get("scopes", []):
            gaps = f"{len(s['gaps'])} with gaps" + (f": {', '.join(s['gaps'])}" if s["gaps"] else "")
            print(f"scope\t{s['game']}\t{s.get('error') or str(len(s['packs'])) + ' packs in scope, ' + gaps}")
        gaps = sum(1 for p in report["packs"] if p["missing"])
        print(f"# {len(report['packs'])} packs, {gaps} with gaps; {len(report['downloads'])} downloads and "
              f"{len(report['inbox'])} inbox drops not in the library")


if __name__ == "__main__":
    main()
