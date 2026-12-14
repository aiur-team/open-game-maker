"""Rebuild catalog.json from every packs/*/pack.json and the inspiration collections.

One line per pack so tools (and a future `gm packs` CLI) can search without walking 100k files. Each entry also points at
its C3 collection card and counts the asset cards written under it (C3 §9: the catalog stays a pack list until `gm assets`).
Each pack also carries the tags game asset scopes filter on (core #2382): `artist` (the vendor, slugged), `styles` (its
style family from packages/asset-cards/data/style-families.json plus the curated styles in pack-styles.json) and
`subpacks` (`<pack>/<folder>` for each top-level folder of its asset cards).
Run: python3 -I scripts/assets/build_catalog.py [--root assets-local]
"""
import argparse
import json
import re
from collections import Counter
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
DEFAULT_ROOT = REPO / "assets-local"
STYLE_FAMILIES_JSON = REPO / "packages" / "asset-cards" / "data" / "style-families.json"
PACK_STYLES_JSON = Path(__file__).with_name("pack-styles.json")


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def family_by_pack(path: Path = STYLE_FAMILIES_JSON) -> dict:
    out = {}
    for family in json.loads(path.read_text()):
        packs = family["packs"]["primary"] + family["packs"]["extras"]
        packs += [p["id"] for s in family["sets"] for p in s["packs"]]
        for pack in packs:
            out[pack] = family["id"]
    return out


def scope_tags(d: Path, meta: dict, category, families: dict, styles: list) -> dict:
    """Artist, styles and sub-packs a game's asset scope matches this pack on (core #2382)."""
    vendor = slug(meta.get("artist") or meta["vendor"])
    tags = [families[meta["id"]]] if meta["id"] in families else []
    tags += [s["id"] for s in styles
             if slug(s["vendor"]) == vendor and (s.get("category") is None or s["category"] == category)]
    cards = d / "cards"
    folders = sorted(f.name for f in cards.iterdir() if f.is_dir() and any(f.rglob("*.card.json"))) if cards.is_dir() else []
    return {"artist": vendor, "styles": sorted(set(tags)), "subpacks": [f"{meta['id']}/{f}" for f in folders]}


def card_info(d: Path, root: Path):
    cc = d / "collection.card.json"
    if not cc.exists():
        return {"card": None, "card_status": None, "asset_cards": 0}
    c = json.loads(cc.read_text())
    return {"card": cc.relative_to(root).as_posix(), "card_status": c["status"], "card_id": c["id"],
            "rights_uses": c["rights"]["uses"], "asset_cards": sum(1 for _ in (d / "cards").rglob("*.card.json")) if (d / "cards").exists() else 0}


def build(root: Path, families_path: Path = STYLE_FAMILIES_JSON, styles_path: Path = PACK_STYLES_JSON) -> dict:
    families = family_by_pack(families_path)
    styles = json.loads(styles_path.read_text())["styles"]
    packs = []
    for pj in sorted((root / "packs").glob("*/pack.json")):
        m = json.loads(pj.read_text())
        v = m["versions"][m["current"]]
        ext = pj.parent / m["current"] / "extracted"
        ft = v.get("file_types") or dict(Counter(f.suffix.lower().lstrip(".") for f in ext.rglob("*") if f.is_file()).most_common())
        category = m.get("category") or ("audio" if m["vendor"] == "sidetrax" else None)
        packs.append({
            "id": m["id"],
            "vendor": m["vendor"],
            "title": m["title"],
            "category": category,
            "license": m["license"],
            "version": m["current"],
            "path": f"packs/{m['id']}/{m['current']}/extracted",
            "icon": f"packs/{m['id']}/icon.png" if (pj.parent / "icon.png").exists() else None,
            "files": v["extracted_files"],
            "file_types": ft,
            "requires": m.get("requires", []),
            **card_info(pj.parent, root),
            **scope_tags(pj.parent, m, category, families, styles),
        })

    inspiration = []
    for cc in sorted((root / "inspiration").glob("*/collection.card.json")):
        inspiration.append({"id": cc.parent.name, "path": cc.parent.relative_to(root).as_posix(), **card_info(cc.parent, root)})
    return {"packs": packs, "inspiration": inspiration}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=DEFAULT_ROOT)
    args = parser.parse_args(argv)
    root = args.root.resolve()
    if not (root / "packs").is_dir():
        parser.error(f"asset root must contain an existing packs directory: {root / 'packs'}")
    catalog = build(root)
    (root / "catalog.json").write_text(json.dumps(catalog, indent=1) + "\n")
    rows = catalog["packs"] + catalog["inspiration"]
    print(f"{len(catalog['packs'])} packs, {len(catalog['inspiration'])} inspiration collections, "
          f"{sum(row['asset_cards'] for row in rows)} asset cards -> {root / 'catalog.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
