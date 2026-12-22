"""Apply collection tag rows to existing cards without rebuilding intake metadata."""
import argparse
import fnmatch
import json
import os
import stat
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_collection_cards import NOW, REPO, TAGS, dump, validate
from collection_describe import merge_describe


def replace_card(path, original, content):
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as file:
        temporary = Path(file.name)
        try:
            os.fchmod(file.fileno(), stat.S_IMODE(path.stat().st_mode))
            file.write(content)
            file.close()
            if path.is_symlink() or path.read_bytes() != original:
                raise ValueError("collection card changed during the merge")
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def merge_cards(root, rows, *, write=False):
    built, original, failures = {}, {}, {}
    paths = {path.parent.name: path for path in (root / "packs").glob("*/collection.card.json")}
    for pid, row in sorted(rows.items()):
        try:
            if pid not in paths:
                raise ValueError("installed collection card is missing")
            path = paths[pid]
            manifest_path = path.with_name("pack.json")
            if any(candidate.is_symlink() for candidate in (path.parent, path, manifest_path)):
                raise ValueError("pack metadata must not use symlinks")
            manifest = json.loads(manifest_path.read_text())
            data = path.read_bytes()
            card = json.loads(data)
            if (manifest.get("id") != pid or card.get("card_type") != "collection"
                    or card.get("id") != f"t1:{pid}@{manifest['current']}"):
                raise ValueError("collection card does not match the installed pack")
            updated = merge_describe(card, row, NOW)
            if updated != card:
                built[pid], original[pid] = updated, data
        except (OSError, ValueError, KeyError) as error:
            failures[pid] = [str(error)]
    if built:
        failures.update(validate(built))
    changed = []
    for pid, card in built.items():
        if pid in failures:
            continue
        try:
            if write:
                replace_card(paths[pid], original[pid], dump(pid, card))
            changed.append(pid)
        except (OSError, ValueError) as error:
            failures[pid] = [str(error)]
    return changed, failures


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=REPO / "assets-local")
    parser.add_argument("--only", action="append", required=True, help="pack id or glob, repeat for more packs")
    parser.add_argument("--write", action="store_true", help="apply the validated changes")
    args = parser.parse_args()
    rows = {row["id"]: row for row in map(json.loads, TAGS.read_text().splitlines())
            if any(fnmatch.fnmatchcase(row["id"], pattern) for pattern in args.only)}
    if not rows:
        parser.error("no collection tag rows match --only")
    changed, failures = merge_cards(args.root, rows, write=args.write)
    print(json.dumps({"written" if args.write else "would_write": changed, "failures": failures}, indent=2))
    return bool(failures)


if __name__ == "__main__":
    sys.exit(main())
