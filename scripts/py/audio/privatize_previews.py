"""Move audio previews of non-public sources from `previews/` to `private/previews/` (#1870).

Cards built before the private-preview rule kept clip and waveform keys under the public `previews/` prefix even when
the source's effective rights are private. This copies each such derivative to `private/previews/<same path>`, rewrites
the card and analysis-sidecar keys, and leaves rights untouched. Reviewed and locked cards are included: preview keys are
derivative paths, not curated metadata. Public copies are only listed (`--manifest`), never deleted here.

    python3 -I scripts/py/audio/privatize_previews.py --root assets-local [--only 'leartes-*'] [--apply] [--manifest out.json]
"""
import argparse
import fnmatch
import hashlib
import json
import os
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import audio_rights

PUBLIC = "previews/"
PRIVATE = "private/previews/"


def _public_keys(value: object) -> list[str]:
    if not isinstance(value, dict):
        return []
    return [key for key in value.values() if isinstance(key, str) and key.startswith(PUBLIC)]


def _digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _rewrite(path: Path, keys: list[str], field: str) -> str:
    """Swap each `"previews/…"` key token for its private twin; the file keeps its own formatting."""
    text = path.read_text()
    for key in keys:
        text = text.replace(json.dumps(key), json.dumps("private/" + key))
    data = json.loads(text)
    if _public_keys(data.get(field)):
        raise ValueError(f"public preview key left in {path}")
    return text


def plan(root: Path, only: list[str] | None = None) -> dict:
    """Every non-public audio card and sidecar that still names a public preview key."""
    packs = root / "packs"
    files: dict[Path, tuple[str, list[str]]] = {}
    for pack in sorted(p for p in packs.iterdir() if p.is_dir() and not p.is_symlink()):
        if not any(fnmatch.fnmatch(pack.name, pattern) for pattern in only or ["*"]):
            continue
        if not (pack / "collection.card.json").is_file() or not (pack / "cards").is_dir():
            continue
        collection = audio_rights.collection_rights(pack)
        by_stem = audio_rights.source_cards(pack)
        for card_path in sorted((pack / "cards").rglob("*.card.json")):
            card = json.loads(card_path.read_text())
            keys = _public_keys(card.get("previews"))
            grants = [collection] + ([card["rights"]] if card.get("rights") is not None else [])
            if card.get("kind") == "audio" and keys and not all(audio_rights.public_preview(g) for g in grants):
                files[card_path] = ("previews", keys)
        for sidecar in sorted(pack.rglob("*.analysis.json")):
            data = json.loads(sidecar.read_text())
            keys = _public_keys(data.get("preview"))
            if not keys or not isinstance(data.get("file"), str):
                continue
            cards = audio_rights.cards_for_stem(by_stem, data["file"])
            grants = [collection] + [c["rights"] for c in cards if c.get("rights") is not None]
            if not all(audio_rights.public_preview(g) for g in grants):
                files[sidecar] = ("preview", keys)
    moves = sorted({key for _, keys in files.values() for key in keys})
    return {"files": files, "moves": moves}


def apply(root: Path, planned: dict) -> None:
    for key in planned["moves"]:
        source, target = root / key, root / ("private/" + key)
        if not audio_rights.preview_allowed("private/" + key, "private/previews"):
            raise ValueError(f"unsafe preview key: {key}")
        if not source.is_file():
            if target.is_file():
                continue
            raise FileNotFoundError(f"missing preview: {source}")
        if target.exists():
            if _digest(target) != _digest(source):
                raise ValueError(f"private preview differs from its public copy: {target}")
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        staged = target.with_name(f".{target.name}.{os.getpid()}.tmp")
        shutil.copyfile(source, staged)
        os.replace(staged, target)
    for path, (field, keys) in planned["files"].items():
        text = _rewrite(path, keys, field)
        staged = path.with_name(f".{path.name}.{os.getpid()}.tmp")
        staged.write_text(text)
        os.replace(staged, path)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--root", type=Path, required=True, help="library root (assets-local)")
    parser.add_argument("--only", action="append", help="pack directory glob; repeatable")
    parser.add_argument("--apply", action="store_true", help="copy previews and rewrite keys (default: dry run)")
    parser.add_argument("--manifest", type=Path, help="write the public copies left behind to this JSON file")
    args = parser.parse_args(argv)
    root = args.root.resolve()
    planned = plan(root, args.only)
    cards = sum(1 for _, (field, _) in planned["files"].items() if field == "previews")
    if args.apply:
        apply(root, planned)
    if args.manifest:
        args.manifest.write_text(json.dumps({"public_copies": planned["moves"]}, indent=1) + "\n")
    print(json.dumps({"applied": args.apply, "cards": cards, "sidecars": len(planned["files"]) - cards,
                      "previews": len(planned["moves"])}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
