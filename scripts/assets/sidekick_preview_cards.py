"""Stage cards for the collection-only SIDEKICK Goblin Fighters pack.

A rendered model keeps its existing file-only catalogue ID. Stage all supported
sources together: a single real card claims the whole Synty vendor directory,
so the 10 existing image entries need cards before the new directory is indexed.
The originals, collection card and the shared catalogue index stay untouched.
"""
import argparse
import hashlib
import json
import re
import shutil
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from smallscaleint import card_path, png_info, source

PACK = "synty-sidekick-goblin-fighters"
TOOL = "sidekick-preview-cards@0.1"
METADATA_EXTENSIONS = {".asset", ".sk", ".prefab", ".mat", ".cs", ".shadergraph", ".unity"}


def read_pack(pack: Path) -> tuple[dict, Path, dict]:
    manifest_path = pack / "pack.json"
    collection_path = pack / "collection.card.json"
    if any(path.is_symlink() for path in (pack, manifest_path, collection_path)):
        raise ValueError("pack and collection paths must not be symlinks")
    manifest = json.loads(manifest_path.read_text())
    collection = json.loads(collection_path.read_text())
    version = manifest["current"]
    if (manifest["id"] != PACK or pack.name != PACK or
            not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", version)):
        raise ValueError("this reader only handles SIDEKICK Goblin Fighters")
    if collection["id"] != f"t1:{PACK}@{version}" or collection["collection_info"]["version"] != version:
        raise ValueError("collection does not match the current pack version")
    if collection["status"] in ("quarantined", "rejected") or "in-game" not in collection["rights"]["uses"]:
        raise ValueError("collection does not allow an in-game preview")
    extracted = pack / version / "extracted"
    if (pack / version).is_symlink() or extracted.is_symlink() or not extracted.is_dir():
        raise ValueError("missing or unsafe extracted directory")
    if (pack / "cards").exists() or (pack / "cards").is_symlink():
        raise ValueError("item cards already exist; refusing to replace them")
    return collection, extracted, manifest["versions"][version]["file_types"]


def build_cards(pack: Path) -> tuple[list[dict], list[tuple[Path, str]], list[str]]:
    collection, extracted, expected_counts = read_pack(pack)
    version = collection["collection_info"]["version"]
    paths = {".fbx": [], ".png": []}
    for path in sorted(extracted.rglob("*")):
        if path.is_symlink():
            raise ValueError(f"symlink inside extracted pack: {path.relative_to(extracted)}")
        if not path.is_file():
            continue
        extension = path.suffix.lower()
        if extension in paths:
            paths[extension].append(path)
        elif extension not in METADATA_EXTENSIONS:
            raise ValueError(f"unhandled source: {path.relative_to(extracted)}")
    for extension, files in paths.items():
        if len(files) != expected_counts[extension[1:]]:
            raise ValueError(f"{extension} source count differs from manifest")
    model_names = {path.stem.lower() for path in paths[".fbx"]}
    if len(model_names) != len(paths[".fbx"]):
        raise ValueError("model thumbnail names collide")
    thumbnails = pack / "thumbnails"
    if thumbnails.is_symlink():
        raise ValueError("thumbnail directory must not be a symlink")

    cards, images, missing = [], [], []
    now = datetime.now().astimezone().isoformat(timespec="seconds")
    for extension, files in paths.items():
        for path in files:
            original = source(extracted, path, True)
            key = hashlib.sha256(original["path"].encode("utf-8")).hexdigest()[:24]
            model = extension == ".fbx"
            card = {
                "schema": collection["schema"], "vocab": collection["vocab"],
                "id": f"t1:{PACK}/file-{key}@{version}", "card_type": "asset",
                "status": "draft" if model else "measured",
                "title": re.sub(r"[_-]+", " ", path.stem).strip(),
                "kind": "model" if model else "sprite", "subkind": "character" if model else "prop",
                "collection": collection["id"],
                "source": {"files": [original], "content_hash": original["sha256"]},
                "provenance": {"*": {"by": "code", "tool": TOOL, "at": now,
                                      "input": "vendor source file and local preview"}},
            }
            name = f"{path.stem.lower()}.png" if model else f"texture-{key}.png"
            preview = thumbnails / name
            if model and (preview.is_symlink() or not preview.is_file()):
                missing.append(original["path"])
                card["flags"] = ["missing-preview"]
            else:
                width, height, alpha = png_info(preview if model else path)
                card["previews"] = {"thumb": f"packs/{PACK}/thumbnails/{name}"}
                if not model:
                    # The existing uncarded catalogue entries display these small
                    # PNG colour maps as sprites. Keep their ID, kind and picture.
                    card["image"] = {"width_px": width, "height_px": height, "has_alpha": alpha}
                    card["sprite"] = {"drawn_view": "none"}
                    images.append((path, name))
            cards.append(card)
    return cards, images, missing


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pack", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True, help="new staging directory outside the pack")
    parser.add_argument("--allow-missing", action="store_true", help="stage named missing models without previews")
    args = parser.parse_args(argv)
    if args.out.resolve().is_relative_to(args.pack.resolve()):
        raise ValueError("stage cards outside the pack directory")
    cards, images, missing = build_cards(args.pack)
    for path in missing:
        print(f"missing preview: {path}", file=sys.stderr)
    if missing and not args.allow_missing:
        return 1
    args.out.mkdir(parents=True, exist_ok=False)
    (args.out / "cards").mkdir()
    (args.out / "thumbnails").mkdir()
    for card in cards:
        card_path(args.out, card).write_text(json.dumps(card, indent=2) + "\n")
    for path, name in images:
        shutil.copyfile(path, args.out / "thumbnails" / name)
    print(f"{len(cards)} cards staged; {len(missing)} model previews missing")
    return 0


if __name__ == "__main__":
    sys.exit(main())
