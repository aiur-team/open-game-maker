"""Coverage per pack and per field: what a pre-processing run actually put on the cards.

The searchability plan (`docs/research/asset-searchability-2026-11-05.md` §6) asks a pre-processing run to report
"coverage per pack and per field, not per file". A per-file list of ten thousand sound effects answers nothing; the
question an operator has is whether every pack came out with the fields an agent will search on — duration, key,
tempo, energy, loop points, previews, tags — and which pack is short and of what.

Fields that a card may legitimately lack are printed too but are not required: a one-second impact has no loop points
and a single gunshot belongs to no variation set. The distinction is in `REQUIRED` below, and `--min` gates on it.

usage: python3 -I card_coverage.py [--packs DIR] [--json] [--min FRACTION] [--check-index FILE]
reads  packs/<id>/cards/**/*.card.json
prints one row per pack and a totals row, or the same report as JSON.
With --check-index, also fail when a music pack has no indexed music asset or an audio file has not been
classified as music or another audio kind. Classification comes from cards, analysis, pack metadata and known names.
"""
import argparse
import hashlib
import json
import math
import os
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import name_tags  # noqa: E402  (the worker's own module, resolved from this file's directory)
import audio_rights  # noqa: E402

REPO = HERE.parents[2]
ROOT = REPO / "assets-local"
# Keep in sync with CARD_INDEX_VERSION in packages/asset-cards/src/build.ts.
CARD_INDEX_VERSION = 4
SEARCHABLE_FIELDS = ("kind", "subkind", "status", "title", "describe", "audio", "source", "rights", "collection", "provenance", "previews")

# Every field the ticket asks a card to carry, by kind. Reported whether or not it is present.
FIELDS = {
    "music": (
        "audio.duration_s",
        "audio.tempo_bpm",
        "audio.key",
        "audio.energy",
        "audio.loopable",
        "audio.loop_ready",
        "audio.loop_points",
        "previews.clip",
        "describe.moods",
        "describe.genre",
        "describe.instruments",
        "describe.keywords",
    ),
    "sfx": (
        "audio.duration_s",
        "audio.ucs_cat_id",
        "audio.variation_group",
        "previews.clip",
        "describe.objects",
        "describe.keywords",
    ),
}

# What a card of each kind must carry for search and music-round selection without opening the file.
# Loop points are optional when the complete file can loop; loop packs need one or the other.
REQUIRED = {
    "music": ("audio.duration_s", "audio.energy", "audio.loopable", "previews.clip", "describe.moods",
              "describe.genre", "describe.instruments", "describe.keywords"),
    "sfx": ("audio.duration_s", "previews.clip", "describe.keywords"),
}

def kind_of(card):
    """Music or sound effect, from the card's own subkind rather than the pack name it came from."""
    return "music" if str(card.get("subkind", "")).startswith("music/") else "sfx"


def present(card, path):
    """True when the field carries a value. An empty string, list or object is not coverage: `moods: []` tells a search
    nothing, and counting it would hide a pack the model never reached."""
    if path == "audio.loop_ready":
        audio = card.get("audio")
        if not isinstance(audio, dict):
            return False
        if audio.get("loopable") is True:
            return True
        points, duration = audio.get("loop_points"), audio.get("duration_s")
        if not isinstance(points, dict):
            return False
        start, end = points.get("start_s"), points.get("end_s")
        values = (start, end, duration)
        return (all(isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) for value in values)
                and 0 <= start < end <= duration)
    node = card
    for part in path.split("."):
        if not isinstance(node, dict) or part not in node:
            return False
        node = node[part]
    if node is None:
        return False
    if isinstance(node, (str, list, dict, tuple)):
        return len(node) > 0
    return True


def load(packs):
    """(pack id, card, kind) for every asset card under a packs directory, in a stable order."""
    out = []
    for path in sorted(packs.glob("*/cards/**/*.card.json")):
        try:
            card = json.loads(path.read_text())
        except (OSError, UnicodeError, json.JSONDecodeError) as error:
            print(f"skipping unreadable card {path}: {error}", file=sys.stderr)
            continue
        if not isinstance(card, dict) or card.get("card_type") != "asset" or card.get("kind") != "audio":
            continue
        out.append((path.relative_to(packs).parts[0], card, kind_of(card)))
    return out


def hint_words(value):
    if isinstance(value, str):
        return re.findall(r"[a-z0-9]+", value.lower())
    if isinstance(value, dict):
        return [word for child in value.values() for word in hint_words(child)]
    if isinstance(value, (list, tuple)):
        return [word for child in value for word in hint_words(child)]
    return []


def file_identity(path):
    try:
        stat = path.stat()
        return stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns
    except OSError:
        return None


def observed_files(root, pack, observed):
    """Walk without following directory symlinks, recording directory identities for change detection."""
    observed.append((pack, root, file_identity(root)))
    try:
        root.stat()
    except FileNotFoundError:
        return
    def fail(error):
        raise error
    for directory, dirs, files in os.walk(root, followlinks=False, onerror=fail):
        base = Path(directory)
        if base != root:
            observed.append((pack, base, file_identity(base)))
        for name in dirs:
            if (base / name).is_symlink():
                raise ValueError(f"collection directory symlink is not allowed: {base / name}")
        for name in files:
            yield base / name


def index_is_fresh(root, index, index_path):
    """Mirror the card index reader's version, input inventory and modification-time checks."""
    if (not isinstance(index, dict) or index.get("version") != CARD_INDEX_VERSION or not isinstance(index.get("built"), str)
            or not isinstance(index.get("cards"), list) or not isinstance(index.get("collections"), dict)
            or not isinstance(index.get("soundSets"), list) or not isinstance(index.get("errors"), list)
            or not isinstance(index.get("inputs"), list)):
        return False
    try:
        built = index_path.stat().st_mtime_ns
        paths = []
        for top in ("packs", "inspiration", "sets"):
            directory = root / top
            if not directory.is_dir():
                continue
            for entry in sorted(directory.iterdir(), key=lambda path: path.name.encode("utf-16-be", "surrogatepass")):
                if not entry.is_dir():
                    continue
                collection = entry / "collection.card.json"
                if collection.is_file():
                    paths.append(collection.relative_to(root).as_posix())
                cards = entry / "cards"
                if cards.is_dir():
                    if cards.stat().st_mtime_ns > built:
                        return False
                    if not (cards / ".indexignore").exists():
                        nested = (path.relative_to(root).as_posix() for path in cards.rglob("*.card.json"))
                        paths.extend(sorted(nested, key=lambda path: path.encode("utf-16-be", "surrogatepass")))
        if paths != index["inputs"]:
            return False
        return all((root / path).stat().st_mtime_ns <= built for path in paths)
    except OSError:
        return False


def validate_audio_inputs(packs):
    """Validate audio cards and their collections without gating on unrelated asset types."""
    paths, collections = [], set()
    for path in sorted(packs.glob("*/cards/**/*.card.json")):
        if path.is_symlink():
            raise ValueError(f"card symlink is not allowed: {path}")
        try:
            card = json.loads(path.read_text())
        except (OSError, UnicodeError, json.JSONDecodeError):
            continue  # unreadable cards never provide classification evidence
        if isinstance(card, dict) and card.get("kind") == "audio":
            paths.append(str(path))
            collections.add(path.relative_to(packs).parts[0])
    for pack in sorted(collections):
        collection = packs / pack / "collection.card.json"
        if collection.is_symlink():
            raise ValueError(f"collection card symlink is not allowed: {collection}")
        if collection.is_file():
            paths.append(str(collection))
    if paths:
        validator = REPO / "packages/contracts/bin/validate-cards.mjs"
        result = subprocess.run(["node", str(validator), "--paths-stdin"], input=json.dumps(paths), capture_output=True, text=True)
        if result.returncode:
            raise ValueError("audio card validation failed: " + (result.stderr or result.stdout)[-3000:])


def missing_indexed_music_packs(packs, index, rows=(), accepted=None):
    """Fail closed on unclassified, stale, or unindexed current music sources."""
    if not isinstance(index, dict) or not isinstance(index.get("cards"), list):
        raise ValueError("invalid card index: cards must be a list")
    local_cards = {}
    draft_music = {}
    for pack, card, _ in rows:
        subkind = card.get("subkind", "")
        if (card.get("card_type") == "asset" and card.get("kind") == "audio"
                and card.get("status") == "draft" and isinstance(subkind, str) and subkind.startswith("music/")):
            draft_music.setdefault(pack, []).append(card)
        if (card.get("card_type") == "asset" and card.get("kind") == "audio"
                and card.get("status") in ("measured", "tagged", "reviewed") and isinstance(subkind, str)
                and (subkind in ("ambience", "voice") or subkind.startswith(("sfx/", "music/")))):
            local_cards.setdefault(pack, []).append(card)
    indexed = {}
    collections = index.get("collections", {})
    if not isinstance(collections, dict) or any(not isinstance(value, dict) for value in collections.values()):
        raise ValueError("invalid card index: collections must contain objects")
    for card in index["cards"]:
        if not isinstance(card, dict):
            raise ValueError("invalid card index: card entries must be objects")
        if (card.get("card_type") != "asset" or card.get("kind") != "audio"
                or card.get("status") not in ("measured", "tagged", "reviewed")
                or not str(card.get("subkind", "")).startswith("music/")):
            continue
        collection_id = card.get("collection")
        if collection_id is not None and not isinstance(collection_id, str):
            raise ValueError("invalid card index: collection id must be a string")
        if collections.get(collection_id, {}).get("status") == "quarantined":
            continue
        root = card.get("library_root", "")
        if not isinstance(root, str) or not isinstance(card.get("id"), str):
            raise ValueError("invalid card index: music card id and library root must be strings")
        if root.startswith("packs/"):
            indexed.setdefault(root.removeprefix("packs/"), []).append(card)

    incomplete = set()
    observed = []
    packs_before = file_identity(packs)
    extensions = (".ogg", ".wav", ".flac", ".aiff", ".aif", ".mp3", ".m4a")
    for pack in packs.iterdir():
        if pack.is_symlink():
            raise ValueError(f"collection symlink is not allowed: {pack}")
        if pack.is_dir() and not (pack / "pack.json").exists():
            for path in observed_files(pack, pack.name, observed):
                if path.suffix.lower() in extensions and path.is_file():
                    incomplete.add(pack.name)
                    break
    for manifest in sorted(packs.glob("*/pack.json")):
        pack = manifest.parent
        if pack.is_symlink() or manifest.is_symlink():
            raise ValueError(f"collection symlink is not allowed: {pack}")
        observed.append((pack.name, manifest, file_identity(manifest)))
        data = json.loads(manifest.read_text())
        if not isinstance(data, dict):
            raise ValueError(f"invalid pack manifest: {manifest}")
        version = data.get("current")
        extracted = audio_rights.extracted_root(pack, version)
        collection = pack / "collection.card.json"
        if collection.is_symlink():
            raise ValueError(f"collection card symlink is not allowed: {pack}")
        current_collection = None
        if collection.is_file():
            current_collection = json.loads(collection.read_text())
            if not isinstance(current_collection, dict) or not isinstance(current_collection.get("collection_info", {}), dict):
                raise ValueError(f"invalid collection card: {collection}")
            counts = current_collection.get("collection_info", {}).get("counts", {})
            if not isinstance(counts, dict):
                raise ValueError(f"invalid collection counts: {collection}")
        else:
            counts = {}
        hints = hint_words([data.get("title"), data.get("category"), data.get("hints")])
        music_hint = bool({"music", "soundtrack", "chiptune", "song"}.intersection(hints))
        sources, source_paths = {}, set()
        for source in observed_files(extracted, pack.name, observed):
            if source.suffix.lower() in extensions and not source.name.startswith("._") and source.is_file():
                if source.resolve() != source or not source.resolve().is_relative_to(extracted):
                    raise ValueError(f"audio source escapes collection: {source}")
                observed.append((pack.name, source, file_identity(source)))
                relative = source.relative_to(extracted).as_posix()
                sources[relative] = source
                source_paths.add(relative)
        expected = name_tags.is_music(pack.name) or (music_hint and not sources and data.get("category") in ("audio", "music"))
        expected |= any(k.startswith("audio/music") and isinstance(v, (int, float)) and v > 0 for k, v in counts.items())
        expected |= any(str(card.get("id", "")).rsplit("@", 1)[-1] == version for card in draft_music.get(pack.name, []))
        hashes = {}

        def matches(path, digest):
            if not isinstance(path, str) or not path or "\\" in path or path.startswith("/") or any(part in ("", ".", "..") for part in path.split("/")):
                return False
            if path not in sources or not isinstance(digest, str):
                return False
            if path not in hashes:
                h = hashlib.sha256()
                with sources[path].open("rb") as stream:
                    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                        h.update(chunk)
                hashes[path] = h.hexdigest()
            return hashes[path] == digest.removeprefix("sha256:")

        classified, music, found = set(), set(), set()
        if name_tags.is_music(pack.name):
            music.update(source_paths)
        def add_cards(cards, target, music_only=False):
            nonlocal expected
            for card in cards:
                if str(card.get("id", "")).rsplit("@", 1)[-1] != version:
                    continue
                is_music = str(card.get("subkind", "")).startswith("music/")
                if music_only and not is_music:
                    continue
                # The analyzer defaults unknown audio to SFX. Only a human-reviewed non-music card is positive
                # evidence that the source is not music; an automatic SFX guess must remain unclassified.
                if not is_music and card.get("status") != "reviewed":
                    continue
                files = card.get("source", {}).get("files", [])
                eligible = [source for source in files if source.get("role") in (None, "primary", "texture", "companion")]
                primary = next((source for source in eligible if source.get("role") == "primary"),
                               next((source for source in eligible if source.get("role") is None), None))
                audio_files = [source for source in eligible if isinstance(source.get("path"), str)
                               and Path(source["path"]).suffix.lower() in extensions]
                if (primary is None or not matches(primary.get("path"), primary.get("sha256"))
                        or any(not matches(source.get("path"), source.get("sha256")) for source in audio_files)):
                    if is_music:
                        incomplete.add(pack.name)
                    continue
                if music_only and accepted is not None:
                    accepted.add((card["id"], json.dumps(card.get("source"), sort_keys=True)))
                for source in audio_files:
                    path = source.get("path")
                    if matches(path, source.get("sha256")):
                        target.add(path)
                        if is_music:
                            music.add(path)
                            expected = True

        current_cards = local_cards.get(pack.name, [])
        add_cards(current_cards, classified)
        by_id = {card.get("id"): card for card in current_cards}
        def collection_is_current(card):
            collection_id = card.get("collection")
            if not collection_id:
                return True
            saved = collections.get(collection_id)
            return (current_collection is not None and current_collection.get("id") == collection_id
                    and isinstance(saved, dict)
                    and all(saved.get(field) == current_collection.get(field) for field in ("status", "rights", "describe")))
        fresh = [card for card in indexed.get(pack.name, []) if card.get("id") in by_id
                 and collection_is_current(card)
                 and all(card.get(field) == by_id[card["id"]].get(field) for field in SEARCHABLE_FIELDS)]
        add_cards(fresh, found, music_only=True)
        analysis = pack / version / "analysis"
        if analysis.is_symlink() or not analysis.resolve().is_relative_to(pack.resolve()):
            raise ValueError(f"analysis directory escapes collection: {pack}")
        for sidecar in observed_files(analysis, pack.name, observed):
            if not sidecar.name.endswith(".analysis.json"):
                continue
            if sidecar.is_symlink() or not sidecar.resolve().is_relative_to(analysis.resolve()):
                raise ValueError(f"analysis sidecar escapes collection: {sidecar}")
            observed.append((pack.name, sidecar, file_identity(sidecar)))
            info = json.loads(sidecar.read_text())
            if not isinstance(info, dict):
                raise ValueError(f"invalid audio sidecar: {sidecar}")
            path = info.get("file")
            sidecar_stem = sidecar.relative_to(analysis).as_posix().removesuffix(".analysis.json")
            if (info.get("music") is True and isinstance(path, str)
                    and Path(path).with_suffix("").as_posix() == sidecar_stem
                    and matches(path, info.get("sha256"))):
                classified.add(path)
                music.add(path)
                expected = True
        if source_paths - classified or music - found or (expected and not found):
            incomplete.add(pack.name)
    if file_identity(packs) != packs_before:
        raise ValueError("audio pack inventory changed during coverage; rerun the check")
    for pack, path, identity in observed:
        if file_identity(path) != identity:
            incomplete.add(pack)
    return sorted(incomplete)


def indexed_current_rows(packs, index, rows, accepted=None):
    """Select the current indexed audio cohort; the index check separately reports missing or stale sources."""
    collections = index.get("collections", {})
    indexed = {}
    for card in index["cards"]:
        if (isinstance(card, dict) and isinstance(card.get("id"), str) and card.get("card_type") == "asset"
                and card.get("kind") == "audio" and card.get("status") in ("measured", "tagged", "reviewed")
                and (card.get("collection") is None or isinstance(card.get("collection"), str))
                and collections.get(card.get("collection"), {}).get("status") != "quarantined"):
            indexed.setdefault(card["id"], []).append(card)
    versions, result = {}, []
    for pack, card, kind in rows:
        if pack not in versions:
            try:
                versions[pack] = json.loads((packs / pack / "pack.json").read_text()).get("current")
            except (OSError, UnicodeError, json.JSONDecodeError, AttributeError):
                versions[pack] = None
        card_id = card.get("id")
        candidates = indexed.get(card_id, []) if isinstance(card_id, str) else []
        accepted_key = (card_id, json.dumps(card.get("source"), sort_keys=True))
        if (kind == "music" and (accepted is None or accepted_key in accepted)
                and versions[pack] is not None and isinstance(card_id, str) and card_id.rsplit("@", 1)[-1] == versions[pack]
                and any(saved.get("library_root") == f"packs/{pack}"
                        and all(saved.get(field) == card.get(field) for field in SEARCHABLE_FIELDS) for saved in candidates)):
            result.append((pack, card, kind))
    return result


def summarise(rows, min_coverage=0.0):
    """Per pack and per kind: how many cards carry each field, and which of the required ones fall short."""
    packs = {}
    for pack, card, kind in rows:
        entry = packs.setdefault(pack, {"cards": 0, "kinds": {"music": 0, "sfx": 0}, "fields": {},
                                        "fields_by_kind": {"music": {}, "sfx": {}}})
        entry["cards"] += 1
        entry["kinds"][kind] += 1
        for path in FIELDS[kind]:
            has_field = present(card, path)
            for fields in (entry["fields"], entry["fields_by_kind"][kind]):
                seen = fields.setdefault(path, {"n": 0, "of": 0})
                seen["of"] += 1
                seen["n"] += 1 if has_field else 0
    def percentages(fields):
        return {path: {**counts, "pct": round(100.0 * counts["n"] / counts["of"], 1) if counts["of"] else None}
                for path, counts in fields.items()}
    for pack, entry in packs.items():
        entry["fields"] = percentages(entry["fields"])
        entry["fields_by_kind"] = {kind: percentages(fields) for kind, fields in entry["fields_by_kind"].items()}
        entry["short"] = short_fields(pack, entry, min_coverage)
    return {"packs": dict(sorted(packs.items())), "min": min_coverage}


def short_fields(pack, entry, min_coverage=0.0):
    """The required fields of a pack that are below `min_coverage`, spelled out so a report says what to fix."""
    short = []
    for kind, required in REQUIRED.items():
        if not entry["kinds"][kind]:
            continue
        for path in required:
            counts = entry["fields_by_kind"][kind].get(path)
            if counts and counts["of"] and counts["n"] / counts["of"] < min_coverage:
                fraction = f" ({counts['n']}/{counts['of']})" if counts["pct"] >= min_coverage * 100 else ""
                short.append(f"{kind}:{path}={counts['pct']}%{fraction}")
    if name_tags.is_loop_pack(pack) and entry["kinds"]["music"]:
        counts = entry["fields_by_kind"]["music"].get("audio.loop_ready")
        if counts and counts["of"] and counts["n"] / counts["of"] < min_coverage:
            short.append(f"loop-pack:audio.loop_ready={counts['pct']}% ({counts['n']}/{counts['of']})")
    return short


def totals(report, kind=None):
    """The same field counts summed over every pack, so one number answers "is this family ready".

    With `kind`, only packs holding that kind contribute and only that kind's fields appear: a music total that counted
    an effect pack's missing key would understate readiness, and the two families are shipped separately anyway.
    """
    out = {"cards": 0, "kinds": {"music": 0, "sfx": 0}, "fields": {}}
    for entry in report["packs"].values():
        if kind and not entry["kinds"][kind]:
            continue
        out["cards"] += entry["kinds"][kind] if kind else entry["cards"]
        for name in out["kinds"]:
            if not kind or name == kind:
                out["kinds"][name] += entry["kinds"][name]
        fields = entry["fields_by_kind"][kind] if kind else entry["fields"]
        for path in fields:
            counts = fields[path]
            if not counts:
                continue
            seen = out["fields"].setdefault(path, {"n": 0, "of": 0})
            seen["n"] += counts["n"]
            seen["of"] += counts["of"]
    out["fields"] = {
        path: {**counts, "pct": round(100.0 * counts["n"] / counts["of"], 1) if counts["of"] else None}
        for path, counts in out["fields"].items()
    }
    return out


def label(path):
    """The column name of a field path: the last segment, which is unambiguous within a kind's list."""
    return path.rsplit(".", 1)[-1]


def cell(counts):
    """One percentage cell, or a dash where the kind has no cards carrying that field."""
    pct = (counts or {}).get("pct")
    return f"{pct:>9}" if pct is not None else f"{'-':>9}"


def render(report):
    """A table per kind, one row per pack plus a totals row; only the fields that kind of card can carry."""
    lines = []
    for kind in ("music", "sfx"):
        paths = list(FIELDS[kind])
        rows = [(pack, entry) for pack, entry in report["packs"].items() if entry["kinds"][kind]]
        if not rows:
            continue
        every = totals(report, kind)
        width = max([len("pack")] + [len(pack) for pack, _ in rows] + [len("TOTAL")])
        header = f"{'pack':<{width}}  cards  " + "  ".join(f"{label(p):>9}" for p in paths)
        lines.append(f"{kind}: {len(rows)} packs")
        lines.append(header)
        for pack, entry in rows:
            cells = "  ".join(cell(entry["fields_by_kind"][kind].get(path)) for path in paths)
            lines.append(f"{pack:<{width}}  {entry['kinds'][kind]:>5}  {cells}")
        cells = "  ".join(cell(every["fields"].get(path)) for path in paths)
        lines.append(f"{'TOTAL':<{width}}  {every['kinds'][kind]:>5}  {cells}")
        lines.append("")
    short = [(pack, entry["short"]) for pack, entry in report["packs"].items() if entry["short"]]
    if short:
        lines.append(f"below {report['min'] * 100:.0f}%:")
        lines.extend(f"  {pack}: {', '.join(fields)}" for pack, fields in short)
    else:
        lines.append(f"every required field is at or above {report['min'] * 100:.0f}%")
    return "\n".join(lines)


def project_run_hours(per_file_secs, files):
    """Extrapolate a calibrated run: time a handful of files, multiply by the files still to do.

    C3 §13's cost guard, and the one number a long run cannot give until it is over. Rounded to one decimal, because a
    calibration of twenty files should not look more precise than it is.
    """
    if not files or per_file_secs is None:
        return None
    return round(float(per_file_secs) * float(files) / 3600.0, 1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--packs", type=Path, default=ROOT / "packs")
    ap.add_argument("--json", action="store_true", help="print the report as JSON instead of tables")
    ap.add_argument("--min", type=float, default=0.0, help="fraction (0-1) every required field must reach; exits 1 when one does not")
    ap.add_argument("--check-index", type=Path, help="fail for missing indexed music packs or unclassified audio")
    args = ap.parse_args()
    if not 0.0 <= args.min <= 1.0:
        ap.error(f"--min takes a fraction between 0 and 1, not {args.min}")
    if args.check_index:
        index_before = file_identity(args.check_index)
        try:
            index = json.loads(args.check_index.read_text())
        except (OSError, UnicodeError, json.JSONDecodeError):
            index = None
        if file_identity(args.check_index) != index_before or not index_is_fresh(args.packs.parent, index, args.check_index):
            error = "card index is stale or invalid; rebuild it before checking coverage"
            print(json.dumps({"error": error}) if args.json else error, file=sys.stdout if args.json else sys.stderr)
            return 1
        try:
            validate_audio_inputs(args.packs)
        except (OSError, ValueError) as error:
            print(json.dumps({"error": str(error)}) if args.json else str(error), file=sys.stdout if args.json else sys.stderr)
            return 1
    rows = load(args.packs)
    try:
        accepted = set()
        missing = missing_indexed_music_packs(args.packs, index, rows, accepted) if args.check_index else []
    except (OSError, ValueError) as error:
        print(json.dumps({"error": str(error)}) if args.json else str(error), file=sys.stdout if args.json else sys.stderr)
        return 1
    if args.check_index and (file_identity(args.check_index) != index_before or not index_is_fresh(args.packs.parent, index, args.check_index)):
        error = "card index or its inputs changed during coverage; rerun the check"
        print(json.dumps({"error": error}) if args.json else error, file=sys.stdout if args.json else sys.stderr)
        return 1
    if missing:
        print("music coverage incomplete (missing index or unclassified audio): " + ", ".join(missing), file=sys.stderr)
    if not rows:
        result = {"packs": {}, "min": args.min, "error": f"no cards under {args.packs}"}
        if args.check_index:
            result["incomplete_packs"] = missing
        print(json.dumps(result))
        return 1
    report_rows = indexed_current_rows(args.packs, index, rows, accepted) if args.check_index else rows
    if args.check_index and not report_rows:
        error = "no current indexed music cards with verified sources; check the library and index"
        result = {"error": error, "incomplete_packs": missing}
        print(json.dumps(result) if args.json else error, file=sys.stdout if args.json else sys.stderr)
        return 1
    report = summarise(report_rows, args.min)
    result = {**report, "total": totals(report)}
    if args.check_index:
        result["incomplete_packs"] = missing
        result["selection"] = "current indexed music cards with verified sources"
    print(json.dumps(result, indent=1) if args.json else render(report))
    return 1 if missing or any(entry["short"] for entry in report["packs"].values()) else 0


if __name__ == "__main__":
    sys.exit(main())
