"""The deterministic half of the weekly pack watch (skill `gm-pack-watch`): who we own packs from, which findings are
new, and what was already surfaced.

The agent reads store pages and writes the dated report. This module lists owned sources, records source checks,
and selects reviews: updates to owned packs with themed sets of five or more pieces, and active multi-pack sales.
New releases and single-pack sales stay in the report. Each queued review has a deduplication key.

    python3 -I scripts/assets/pack_watch.py owned <assets-local>
    python3 -I scripts/assets/pack_watch.py fresh <state.json> <findings.json> [--library <assets-local>]
    python3 -I scripts/assets/pack_watch.py review <ticket-findings.json> [--library <assets-local>]
    python3 -I scripts/assets/pack_watch.py record <state.json> [<queued-reviews.json>] [--checked <source>=<YYYY-MM-DD>] ...
    python3 -I scripts/assets/pack_watch.py last <state.json> [<source>]
    python3 -I scripts/assets/pack_watch.py pending <assets-local> <state.json> [--since <YYYY-MM-DD>]

`pending` prints, one per line, every owned source (the `owned` artist keys) not recorded as checked on or after
`--since` (default today): the runner's measure of how much of the sweep is left.

`findings.json` contains `update`, `bundle-sale`, `new-pack` and `single-pack-sale` findings. Reviews require
`artist`, `title`, `url`, `price`, `licence` and `change`. Updates also require `pack` (owned id), `version` or
`released`, and `sets` (name, 5+ items and preview for each set). Bundle sales require `packs` (included pack
names) and `ends` (YYYY-MM-DD). `review` filters a filed ticket without hiding reviews already recorded in state.
The state file is private (mode 0600) and holds no download links: store pages only.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
from datetime import date, datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

REVIEW_KINDS = ("update", "bundle-sale")
REPORT_ONLY_KINDS = ("new-pack", "single-pack-sale")
MIN_SET_ITEMS = 5
PACK_PAGES = Path(__file__).resolve().parent / "version-watch" / "pack-pages.json"
DEFAULT_LIBRARY = Path(__file__).resolve().parents[2] / "assets-local"


def _read(path: Path) -> dict:
    try:
        value = json.loads(path.read_text())
    except (OSError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


def _text(value: object) -> str | None:
    return value.strip() if isinstance(value, str) and value.strip() else None


def store_page(value: object) -> str | None:
    """A public https store page with no query, credentials or download/purchase path; None otherwise."""
    raw = _text(value)
    if not raw:
        return None
    try:
        parts = urlsplit(raw)
        port = parts.port
    except ValueError:
        return None
    if parts.scheme != "https" or not parts.hostname or parts.username or parts.password or port:
        return None
    if re.search(r"/(?:download|purchase)(?:/|$)", parts.path, re.IGNORECASE):
        return None
    return urlunsplit(("https", parts.hostname.lower(), parts.path.rstrip("/") or "/", "", ""))


def version_key(value: str) -> str:
    """3.8, 3.8.0 and v3.8 are one release."""
    normalized = value.strip().lstrip("vV")
    if not re.fullmatch(r"\d+(?:\.\d+)*", normalized):
        return normalized
    parts = [part.lstrip("0") or "0" for part in normalized.split(".")]
    while len(parts) > 1 and parts[-1] == "0":
        parts.pop()
    return ".".join(parts)


def owned(root: Path) -> dict[str, list[dict]]:
    """Owned packs grouped by artist. The artist is the card's or pack's `artist` tag, else the pack's vendor."""
    pages = _read(PACK_PAGES)
    artists: dict[str, list[dict]] = {}
    packs = root / "packs"
    for folder in sorted(packs.iterdir()) if packs.is_dir() else []:
        manifest = _read(folder / "pack.json")
        if not folder.is_dir() or not manifest:
            continue
        card = _read(folder / "collection.card.json")
        info = card.get("collection_info") if isinstance(card.get("collection_info"), dict) else {}
        pack_id = _text(manifest.get("id")) or folder.name
        artist = (
            _text(card.get("artist"))
            or _text(manifest.get("artist"))
            or _text(manifest.get("vendor"))
            or _text(info.get("vendor"))
            or pack_id.split("-", 1)[0]
        )
        current = _text(manifest.get("current"))
        versions = manifest.get("versions") if isinstance(manifest.get("versions"), dict) else {}
        version = versions.get(current or "") if isinstance(versions.get(current or ""), dict) else {}
        sources = [
            (version.get("source") or {}).get("official") if isinstance(version.get("source"), dict) else None,
            (manifest.get("source") or {}).get("url") if isinstance(manifest.get("source"), dict) else None,
            (card.get("source") or {}).get("url") if isinstance(card.get("source"), dict) else None,
            pages.get(pack_id),
        ]
        url = next((page for page in map(store_page, sources) if page), None)
        artists.setdefault(artist.lower(), []).append(
            {
                "id": pack_id,
                "title": _text(manifest.get("title")) or _text(card.get("title")) or pack_id,
                "version": current or _text(info.get("version")),
                "url": url,
            }
        )
    return dict(sorted(artists.items()))


def finding_key(finding: dict) -> str:
    """An update once per release, or a bundle sale once for its store page and advertised end date."""
    url = store_page(finding.get("url")) or ""
    if finding["kind"] == "bundle-sale":
        return f"bundle-sale|{url}|{_text(finding.get('ends'))}"
    version = version_key(_text(finding.get("version")) or "")
    return f"update|{url}|{version}|{_text(finding.get('released')) or ''}"


def bundle_end(finding: dict) -> date | None:
    value = _text(finding.get("ends"))
    if value is None:
        return None
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        return None
    return parsed if parsed.isoformat() == value else None


def problems(finding: object) -> list[str]:
    """Why a finding cannot become a card; empty when it can."""
    if not isinstance(finding, dict):
        return ["finding is not an object"]
    errors: list[str] = []
    kind = finding.get("kind")
    if kind not in REVIEW_KINDS:
        return [f"kind must be one of {', '.join(REVIEW_KINDS + REPORT_ONLY_KINDS)}"]
    for field in ("artist", "title", "price", "licence", "change"):
        if not _text(finding.get(field)):
            errors.append(f"{field} is missing")
    if not store_page(finding.get("url")):
        errors.append("url must be a public https store page (no download link)")
    if kind == "bundle-sale":
        price = _text(finding.get("price"))
        if price and price.casefold() != "free" and not re.search(r"\d", price):
            errors.append("a bundle sale names its advertised price")
        packs = finding.get("packs")
        distinct = {name.casefold() for pack in packs if (name := _text(pack))} if isinstance(packs, list) else set()
        if len(distinct) < 2:
            errors.append("a bundle sale names at least two distinct asset packs")
        if bundle_end(finding) is None:
            errors.append("a bundle sale names a valid end date (YYYY-MM-DD)")
        return errors
    if not _text(finding.get("pack")):
        errors.append("an update names the owned pack id")
    if not (_text(finding.get("version")) or _text(finding.get("released"))):
        errors.append("an update names its version or release date")
    sets = finding.get("sets")
    if not isinstance(sets, list) or not sets:
        errors.append(f"a card offers themed sets of {MIN_SET_ITEMS}+ pieces, not single items")
        return errors
    for index, entry in enumerate(sets):
        name = _text(entry.get("name")) if isinstance(entry, dict) else None
        items = entry.get("items") if isinstance(entry, dict) else None
        distinct = {item.strip().lower() for item in items if _text(item)} if isinstance(items, list) else set()
        label = name or f"set {index + 1}"
        if not name:
            errors.append(f"{label} has no name")
        if len(distinct) < MIN_SET_ITEMS:
            errors.append(f"{label} has {len(distinct)} pieces; a set needs {MIN_SET_ITEMS}+")
        if not isinstance(entry, dict) or not _text(entry.get("preview")):
            errors.append(f"{label} has no preview image")
    return errors


def load_state(path: Path) -> dict:
    state = _read(path)
    surfaced = state.get("surfaced") if isinstance(state.get("surfaced"), dict) else {}
    sources = state.get("sources") if isinstance(state.get("sources"), dict) else {}
    return {"surfaced": surfaced, "sources": sources}


def save_state(path: Path, state: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temp = tempfile.mkstemp(dir=path.parent, prefix=".pack-watch-", suffix=".tmp")
    try:
        with os.fdopen(handle, "w") as out:
            json.dump(state, out, indent=2, sort_keys=True)
            out.write("\n")
        os.chmod(temp, 0o600)
        os.replace(temp, path)
    except BaseException:
        Path(temp).unlink(missing_ok=True)
        raise


def fresh(state: dict, findings: list, *, owned_ids: set[str] | None = None) -> tuple[list[dict], dict[str, list[str]]]:
    """Select eligible, unqueued reviews and flag malformed candidates."""
    out: list[dict] = []
    invalid: dict[str, list[str]] = {}
    seen = set(state["surfaced"])
    today = datetime.now(timezone.utc).date()
    for index, finding in enumerate(findings):
        if isinstance(finding, dict) and finding.get("kind") in REPORT_ONLY_KINDS:
            continue
        errors = problems(finding)
        if (
            not errors
            and finding["kind"] == "update"
            and owned_ids is not None
            and _text(finding["pack"]) not in owned_ids
        ):
            errors.append("the update's pack id is not in the owned library")
        if errors:
            title = _text(finding.get("title")) if isinstance(finding, dict) else None
            invalid[title or f"finding {index + 1}"] = errors
            continue
        if finding["kind"] == "bundle-sale":
            end = bundle_end(finding)
            if end is not None and end < today:
                continue
        key = finding_key(finding)
        if key in seen:
            continue
        seen.add(key)
        out.append({**finding, "url": store_page(finding["url"]), "key": key})
    return out, invalid


def record(state: dict, findings: list, checked: dict[str, str], today: str) -> dict:
    queued, _ = fresh(state, findings)
    for finding in queued:
        state["surfaced"][finding["key"]] = {"date": today, "title": finding["title"], "artist": finding["artist"]}
    state["sources"].update(checked)
    return state


def pending(sources: dict[str, str], artists: list[str], since: str) -> list[str]:
    """Owned sources whose last check is missing or before `since` (ISO dates compare as text)."""
    return [artist for artist in artists if sources.get(artist, "") < since]


def _checked(values: list[str]) -> dict[str, str]:
    out: dict[str, str] = {}
    for value in values:
        source, _, when = value.partition("=")
        if not source.strip() or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", when.strip()):
            raise SystemExit(f"--checked wants <source>=<YYYY-MM-DD>, got {value!r}")
        out[source.strip().lower()] = when.strip()
    return out


def _findings(path: Path) -> list:
    try:
        value = json.loads(path.read_text())
    except (OSError, ValueError) as error:
        raise SystemExit(f"cannot read findings: {error}") from error
    if not isinstance(value, list):
        raise SystemExit("findings must be a JSON list")
    return value


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("owned").add_argument("assets_local", type=Path)
    fresh_cmd = sub.add_parser("fresh")
    fresh_cmd.add_argument("state", type=Path)
    review_cmd = sub.add_parser("review")
    for select_cmd in (fresh_cmd, review_cmd):
        select_cmd.add_argument("findings", type=Path)
        select_cmd.add_argument("--library", type=Path, default=DEFAULT_LIBRARY)
    record_cmd = sub.add_parser("record")
    record_cmd.add_argument("state", type=Path)
    record_cmd.add_argument("findings", type=Path, nargs="?")
    record_cmd.add_argument("--checked", action="append", default=[], help="<source>=<YYYY-MM-DD>")
    record_cmd.add_argument("--today", default=datetime.now(timezone.utc).date().isoformat())
    last_cmd = sub.add_parser("last")
    last_cmd.add_argument("state", type=Path)
    last_cmd.add_argument("source", nargs="?")
    pending_cmd = sub.add_parser("pending")
    pending_cmd.add_argument("assets_local", type=Path)
    pending_cmd.add_argument("state", type=Path)
    pending_cmd.add_argument("--since", default=datetime.now(timezone.utc).date().isoformat())
    args = parser.parse_args(argv)

    if args.command == "pending":
        for source in pending(load_state(args.state)["sources"], list(owned(args.assets_local)), args.since):
            print(source)
        return 0
    if args.command == "owned":
        print(json.dumps(owned(args.assets_local), indent=2))
        return 0
    state = {"surfaced": {}} if args.command == "review" else load_state(args.state)
    if args.command == "last":
        if args.source:
            print(state["sources"].get(args.source.lower(), ""))
        else:
            print(json.dumps(state["sources"], indent=2, sort_keys=True))
        return 0
    findings = _findings(args.findings) if args.findings is not None else []
    if args.command in ("fresh", "review"):
        owned_ids = {pack["id"] for packs in owned(args.library).values() for pack in packs}
        new, invalid = fresh(state, findings, owned_ids=owned_ids)
        for title, errors in invalid.items():
            print(f"not a card: {title}: {'; '.join(errors)}", file=sys.stderr)
        print(json.dumps(new, indent=2))
        return 1 if invalid else 0
    save_state(args.state, record(state, findings, _checked(args.checked), args.today))
    return 0


if __name__ == "__main__":
    sys.exit(main())
