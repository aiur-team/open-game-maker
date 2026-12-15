"""What each SmallScaleInt tile shows, from its vendor code, so a plain-word search finds it.

SmallScaleInt tiles are titled with the vendor's code ("Flora B10", "Ground G4", "Object12"). Nothing in that says
bush, ledge or rock, so `gm assets search bush --set smallscaleint` found nothing (core #1665). This table maps every
vendor family (and the families that mix kinds, by piece number) to the nouns a worker would type, a tile layer and
search keywords: the look (flat-shaded 16-bit or HD rendered), colour or season, and what the piece is for.

The table is a judgement made from the contact sheets of the 2026-11-29 SmallScaleInt variety audit
(`docs/research/2026-11-29-ssi-variety/01-inventory.md` on the research branch). It reads vendor names only: no pack
image is processed. Where the audit did not split a mixed family by number, the card lists every noun the family
holds rather than guess one per piece.

    python3 scripts/assets/smallscaleint_subjects.py apply [--root assets-local] [--dry-run]

`apply` adds the fields to the tile cards already on disk, in place, and leaves everything else on the card alone
(previews and other passes' fields included). New card builds get them from `measured_card`.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
from datetime import datetime
from pathlib import Path

TOOL = "smallscaleint-subjects@0.1"
INPUT = "vendor family table (2026-11-29 SmallScaleInt variety audit, 01-inventory.md)"
REPO = Path(__file__).resolve().parents[2]
CONTENT_RULES = json.loads((REPO / 'packages/asset-cards/data/smallscaleint-content.v1.json').read_text())['rules']


def content_for(pack_id: str, path: str) -> str | None:
    matches = {rule['subkind'] for rule in CONTENT_RULES
               if pack_id in rule['packs'] and re.search(rule['pattern'], path, re.IGNORECASE)}
    return next(iter(matches)) if len(matches) == 1 else None

# Packs whose tiles this table describes, by the scheme their vendor names follow.
SCHEMES = {
    "smallscaleint-fantasy-tileset-2d-isometric": "fantasy",
    "smallscaleint-2d-desert-fantasy-tileset": "desert",
    "smallscaleint-2d-hd-zombie-rural-tileset": "rural",
    "smallscaleint-2d-hd-zombie-interior-tiles": "interior",
}
# Two looks share the set tag: the flat-shaded 16-bit tilesets (256x256) and the HD rendered ones (128x256).
LOOK = {"fantasy": "flat-shaded", "desert": "flat-shaded", "rural": "hd-rendered", "interior": "hd-rendered"}

TITLE = re.compile(r"^(?P<family>[A-Za-z]+(?: [A-Za-z]+)*?)(?: ?(?P<letter>[A-Z]))?(?P<num>\d+)?$")

# (family, first, last) -> (objects, layer, keywords). None bounds cover the whole family. Earlier rows win, so
# piece ranges come before their family's default.
Rule = tuple[str, int | None, int | None, list[str], str, list[str]]

FANTASY: list[Rule] = [
    ("Tree A", 1, 3, ["tree", "broadleaf"], "decor", ["round", "green"]),
    ("Tree A", 4, 4, ["stump", "tree"], "decor", []),
    ("Tree B", 1, 1, ["bush"], "decor", ["round", "green"]),
    ("Tree B", None, None, ["hedge", "bush"], "decor", ["green"]),
    ("Tree C", None, None, ["tree", "broadleaf"], "decor", ["autumn"]),
    ("Tree D", None, None, ["tree", "pine", "conifer"], "decor", ["green"]),
    ("Tree E", None, None, ["tree", "dead-tree", "log"], "decor", ["bare", "fallen"]),
    ("Flora A", None, None, ["creeper", "ground-cover", "foliage"], "overlay", ["light-green"]),
    ("Flora B", None, None, ["grass", "fern", "plant"], "decor", ["tall", "dark-green"]),
    ("WallFlora A", None, None, ["ivy", "vine", "foliage"], "wall", ["wall-overlay", "green"]),
    ("Ground A", 1, 1, ["ground", "dirt"], "ground", []),
    ("Ground A", 2, 9, ["grass", "ground"], "ground", ["green", "scatter"]),
    ("Ground A", 10, 12, ["creeper", "ground-cover", "foliage"], "overlay", ["green"]),
    ("Ground A", 14, 17, ["ground", "dirt", "sand", "transition"], "ground", []),
    ("Ground A", 18, 21, ["bush", "foliage"], "overlay", ["dark-green", "patch"]),
    ("Ground A", 22, 24, ["flower", "plant"], "overlay", ["white", "patch"]),
    ("Ground A", None, None, ["ground"], "ground", []),
    ("Ground B", None, None, ["ground", "dirt", "rock"], "ground", ["rocky"]),
    ("Ground C", None, None, ["ground", "dirt", "transition"], "ground", ["two-tone"]),
    ("Ground D", None, None, ["ground", "stone", "floor"], "ground", ["block"]),
    ("Ground E", None, None, ["path", "cobblestone", "pebble"], "overlay", []),
    ("Ground F", None, None, ["floor", "plank", "pit"], "ground", ["wood"]),
    ("Ground G", 1, 11, ["ramp", "slope", "ledge"], "ground", ["elevation", "dirt", "cobble"]),
    ("Ground G", 12, 22, ["cliff", "ledge", "rock"], "ground", ["elevation", "cliff-face"]),
    ("Ground H", None, None, ["floor", "flagstone", "ground"], "ground", ["broken-edge"]),
    ("Ground I", None, None, ["ground", "dirt", "path", "transition"], "ground", ["worn"]),
    ("Ground J", None, None, ["grass", "ground"], "ground", ["yellow", "dry"]),
    ("Stone A", 4, 5, ["gravestone", "pillar", "stone"], "decor", ["graveyard"]),
    ("Stone A", 13, 15, ["gravestone", "pillar", "stone"], "decor", ["graveyard"]),
    ("Stone A", 6, 8, ["well", "stone"], "decor", ["town"]),
    ("Stone A", 16, 16, ["rock", "crystal"], "decor", ["cave"]),
    ("Stone A", 21, 22, ["rock", "crystal"], "decor", ["cave"]),
    ("Stone A", None, None, ["rock", "boulder", "stone"], "decor", ["ore", "rubble"]),
    ("Misc E", None, None, ["hay", "wheat", "field"], "decor", ["farm", "dry-grass"]),
    ("Misc", None, None, ["prop"], "decor", ["clutter", "town"]),
    ("Chest", None, None, ["chest", "prop"], "decor", ["loot"]),
    ("Door", None, None, ["door", "gate"], "wall", ["building"]),
    ("Roof", None, None, ["roof"], "wall", ["building"]),
    ("Wall B", 7, 11, ["fence", "wall"], "wall", ["wood"]),
    ("Wall B", None, None, ["palisade", "wall"], "wall", ["wood"]),
    ("Wall E", 15, 18, ["fence", "wall"], "wall", []),
    ("HalfWall", None, None, ["wall", "half-wall"], "wall", ["building"]),
    ("Wall", None, None, ["wall"], "wall", ["building"]),
    ("Shadow", None, None, ["shadow"], "overlay", ["helper"]),
]

# Desert is the fantasy shapes redrawn in a desert palette, plus new families.
DESERT: list[Rule] = [
    ("Tree A", None, None, ["tree", "palm"], "decor", ["desert"]),
    ("Tree B", None, None, ["hedge", "bush"], "decor", ["red"]),
    ("Tree C", None, None, ["tree", "cypress"], "decor", ["green"]),
    ("Tree D", None, None, ["cactus", "plant"], "decor", ["desert"]),
    ("Tree E", None, None, ["tree", "bush", "log", "sapling"], "decor", ["green", "small"]),
    ("Flora A", None, None, ["creeper", "ground-cover", "foliage"], "overlay", ["teal"]),
    ("Flora B", None, None, ["grass", "plant"], "decor", ["orange", "tall"]),
    ("Flora C", None, None, ["grass", "tuft", "plant"], "decor", ["green", "leafy"]),
    ("WallFlora A", None, None, ["ivy", "vine", "foliage"], "wall", ["wall-overlay", "red"]),
    ("Ground A", 22, 24, ["flower", "plant"], "overlay", ["red", "patch"]),
    ("Ground A", 25, 26, ["ground", "sand"], "overlay", ["patch"]),
    ("Ground J", None, None, ["grass", "ground", "root"], "ground", ["green", "scatter"]),
    ("Ground K", None, None, ["ground", "sand", "crack", "crater"], "ground", []),
    ("Ground W", None, None, ["water", "shore", "transition"], "ground", ["sand"]),
    ("Foam A", None, None, ["water", "foam"], "overlay", ["ripple"]),
    ("Stone A", 23, 24, ["statue", "obelisk"], "decor", []),
    ("Stone B", None, None, ["rock", "stone", "formation"], "decor", ["sandstone", "cairn", "dune"]),
    *FANTASY,
]

RURAL: list[Rule] = [
    ("Tree A", 12, 12, ["stump", "tree"], "decor", []),
    ("Tree A", None, None, ["tree", "pine", "conifer"], "decor", ["spruce", "fir", "green"]),
    ("Tree B", None, None, ["tree"], "decor", ["autumn", "orange"]),
    ("Tree C", None, None, ["tree"], "decor", ["red", "autumn"]),
    ("Flora A", 1, 2, ["grass", "tuft"], "decor", ["green"]),
    ("Flora A", 15, 17, ["grass", "tuft"], "decor", ["green"]),
    ("Flora A", 8, 9, ["plant", "flower", "bush"], "decor", ["leafy"]),
    ("Flora A", 11, 12, ["plant", "flower", "bush"], "decor", ["leafy"]),
    ("Flora A", 18, 18, ["plant", "flower", "bush"], "decor", ["leafy"]),
    ("Flora A", 19, 20, ["leaves", "foliage"], "overlay", ["fallen", "autumn"]),
    ("Flora A", None, None, ["plant", "weed", "shrub"], "decor", ["small"]),
    ("Flora B", None, None, ["creeper", "ground-cover", "foliage"], "overlay", ["green"]),
    ("Flora D", None, None, ["ivy", "vine", "foliage"], "wall", ["wall-overlay", "green"]),
    ("Flora E", None, None, ["creeper", "ground-cover", "foliage"], "overlay", ["autumn", "orange"]),
    ("Flora G", None, None, ["ivy", "vine", "foliage"], "wall", ["wall-overlay", "autumn", "orange"]),
    ("Cliff A", 5, 6, ["ramp", "slope", "cliff", "ledge"], "ground", ["elevation", "stone-faced"]),
    ("Cliff A", 9, 10, ["ramp", "slope", "cliff", "ledge"], "ground", ["elevation", "stone-faced"]),
    ("Cliff A", None, None, ["cliff", "ledge", "rock"], "ground", ["elevation", "stone-faced"]),
    ("Ground A", 1, 1, ["ground", "dirt"], "ground", []),
    ("Ground A", 2, 2, ["water"], "ground", []),
    ("Ground A", 3, 14, ["water", "shore", "transition"], "ground", ["dirt", "islet"]),
    ("Ground A", 15, 16, ["ground", "dirt"], "ground", ["rut"]),
    ("Ground B", None, None, ["asphalt", "road", "ground"], "ground", ["transition", "broken-edge"]),
    ("Ground C", None, None, ["ground", "rubble"], "ground", ["scorched", "dark"]),
    ("Ground D", None, None, ["floor", "plank"], "ground", ["wood", "broken"]),
    ("Ground E", None, None, ["ground", "dirt", "grass", "mud", "transition"], "ground", ["soft"]),
    ("Ground F", None, None, ["concrete", "slab"], "overlay", ["broken"]),
    ("Ground G", None, None, ["grass", "ground", "transition"], "ground", ["green", "dirt"]),
    ("Object", 12, 12, ["rock", "rubble"], "decor", []),
    ("Object", 14, 15, ["rock", "rubble"], "decor", []),
    ("Object", None, None, ["prop"], "decor", ["barrel", "crate", "bench", "hay", "tyre", "sign"]),
    ("Car", None, None, ["car", "vehicle"], "decor", ["wreck", "modern"]),
    ("Fence A", None, None, ["fence", "gate"], "wall", ["wood"]),
    ("Fence B", None, None, ["fence"], "wall", ["concrete", "wire", "modern"]),
    ("Boat", None, None, ["boat"], "decor", []),
    ("Bridge", None, None, ["bridge"], "decor", []),
    ("Silo", None, None, ["silo", "building"], "decor", ["farm", "landmark"]),
    ("WaterTower", None, None, ["water-tower", "building"], "decor", ["farm", "landmark"]),
    ("Windmill", None, None, ["windmill", "building"], "decor", ["farm", "landmark"]),
    ("Roof", None, None, ["roof"], "wall", ["building", "farm", "modern"]),
    ("Wall", None, None, ["wall"], "wall", ["building", "farm", "modern"]),
    ("ShadowTile", None, None, ["shadow"], "overlay", ["helper"]),
]

INTERIOR: list[Rule] = [
    ("Ground", None, None, ["floor"], "ground", ["indoor"]),
    ("Carpet", None, None, ["carpet", "floor"], "ground", ["indoor"]),
    ("Stairs", None, None, ["stairs"], "decor", ["indoor"]),
    ("Debri", None, None, ["debris", "rubble"], "decor", ["clutter"]),
    ("Wallpaper", None, None, ["wallpaper", "wall"], "wall", ["indoor"]),
    ("WallDetail", None, None, ["wall"], "wall", ["indoor", "detail"]),
    ("HalfWall", None, None, ["wall", "half-wall"], "wall", ["indoor"]),
    ("Wall", None, None, ["wall"], "wall", ["indoor"]),
    ("Door", None, None, ["door"], "wall", ["indoor"]),
    ("Window", None, None, ["window"], "wall", ["indoor"]),
    ("Painting", None, None, ["painting"], "wall", ["indoor", "decoration"]),
    ("Bed", None, None, ["bed", "furniture"], "decor", ["indoor"]),
    ("Chair", None, None, ["chair", "furniture"], "decor", ["indoor"]),
    ("Couch", None, None, ["couch", "furniture"], "decor", ["indoor", "sofa"]),
    ("Table", None, None, ["table", "furniture"], "decor", ["indoor"]),
    ("Shelf", None, None, ["shelf", "furniture"], "decor", ["indoor"]),
    ("Kitchen", None, None, ["kitchen", "furniture"], "decor", ["indoor"]),
    ("KitchenObject", None, None, ["kitchen", "prop"], "decor", ["indoor"]),
    ("Toilet", None, None, ["toilet", "bathroom"], "decor", ["indoor"]),
    ("Hospital", None, None, ["hospital", "prop"], "decor", ["indoor", "medical"]),
    ("Factory", None, None, ["factory", "machine", "prop"], "decor", ["indoor", "industrial"]),
    ("Store", None, None, ["store", "shop", "prop"], "decor", ["indoor"]),
    ("TrainPart", None, None, ["train", "prop"], "decor", ["indoor"]),
    ("Trash", None, None, ["trash", "prop"], "decor", ["indoor", "clutter"]),
    ("Misc", None, None, ["prop"], "decor", ["indoor", "clutter"]),
    ("Shadow", None, None, ["shadow"], "overlay", ["helper"]),
]

RULES = {"fantasy": FANTASY, "desert": DESERT, "rural": RURAL, "interior": INTERIOR}


def parse_title(title: str) -> tuple[str, str | None, int | None] | None:
    """("Ground", "G", 4) from "Ground G4"; ("Object", None, 12) from "Object12"; ("Silo", None, None) from "Silo"."""
    match = TITLE.match(title.strip())
    if not match:
        return None
    return match["family"], match["letter"], int(match["num"]) if match["num"] else None


def _matches(rule: Rule, family: str, letter: str | None, num: int | None) -> bool:
    name, first, last = rule[0], rule[1], rule[2]
    parts = name.split(" ")
    if parts[0] != family:
        return False
    if len(parts) == 2 and parts[1] != letter:
        return False
    if first is None:
        return True
    return num is not None and first <= num <= last


def subject(pack_id: str, title: str) -> dict | None:
    """describe fields and tile layer for one tile card, or None when the pack or the title is not in the table."""
    scheme = SCHEMES.get(pack_id)
    parsed = parse_title(title)
    if scheme is None or parsed is None:
        return None
    family, letter, num = parsed
    rule = next((rule for rule in RULES[scheme] if _matches(rule, family, letter, num)), None)
    if rule is None:
        return None
    _, _, _, objects, layer, keywords = rule
    words = [LOOK[scheme], *keywords]
    return {
        "objects": objects[:12],
        "keywords": list(dict.fromkeys(word for word in words if word not in objects))[:12],
        "pov_fit": ["iso"],
        "layer": layer,
    }


def describe_tile(card: dict, pack_id: str, now: str) -> bool:
    """Add objects, keywords, pov_fit and the tile layer to one tile card in place; True when it changed."""
    found = subject(pack_id, card.get("title", ""))
    if found is None or (card.get("subkind") != "tile" and not card.get("sprite", {}).get("tile")):
        return False
    before = json.dumps(card, sort_keys=True)
    describe = card.setdefault("describe", {})
    for field in ("objects", "keywords", "pov_fit"):
        existing = [item for item in describe.get(field, []) if field == "keywords" and item.startswith("content-")]
        describe[field] = list(dict.fromkeys([*existing, *found[field]]))[:12]
    tile = card.setdefault("sprite", {}).setdefault("tile", {"autotile": "none"})
    tile["layer"] = found["layer"]
    if json.dumps(card, sort_keys=True) == before:
        return False
    provenance = card.setdefault("provenance", {})
    for field in ("describe.objects", "describe.keywords", "describe.pov_fit", "sprite.tile.layer"):
        provenance[field] = {"by": "code", "tool": TOOL, "at": now, "input": INPUT}
    return True


def _write(path: Path, card: dict) -> None:
    handle, temp = tempfile.mkstemp(prefix=".subjects-", suffix=".json", dir=path.parent)
    try:
        with os.fdopen(handle, "w") as out:
            out.write(json.dumps(card, indent=2) + "\n")
        os.replace(temp, path)
    except BaseException:
        Path(temp).unlink(missing_ok=True)
        raise


def apply(root: Path, dry_run: bool = False) -> dict[str, dict[str, int]]:
    """Describe every tile card of the tabled packs below ``root/packs``. Returns per pack: cards, changed, unknown."""
    now = datetime.now().astimezone().isoformat(timespec="seconds")
    report: dict[str, dict[str, int]] = {}
    for pack_id in SCHEMES:
        tiles = root / "packs" / pack_id / "cards" / "tiles"
        counts = {"cards": 0, "changed": 0, "unknown": 0}
        for path in sorted(tiles.rglob("*.card.json")) if tiles.is_dir() else []:
            card = json.loads(path.read_text())
            counts["cards"] += 1
            if subject(pack_id, card.get("title", "")) is None:
                counts["unknown"] += 1
                continue
            if describe_tile(card, pack_id, now):
                counts["changed"] += 1
                if not dry_run:
                    _write(path, card)
        report[pack_id] = counts
    return report


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    run = sub.add_parser("apply", help="describe the tile cards on disk in place")
    run.add_argument("--root", type=Path, default=REPO / "assets-local")
    run.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    report = apply(args.root, args.dry_run)
    for pack_id, counts in report.items():
        print(f"{pack_id}: {counts['cards']} tile cards, {counts['changed']} {'would change' if args.dry_run else 'changed'}, "
              f"{counts['unknown']} not in the table")
    return 0


if __name__ == "__main__":
    sys.exit(main())
