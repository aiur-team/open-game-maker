"""Make phone-sized game copies of the VTT maps, as an ordinary private pack that `gm assets search|info|use` knows.

usage: $PY -I scripts/py/maps/vtt_game_maps.py [--first | --select layout/variation,...] [--out DIR] [--workers 2]
then: gm packs index

The copy of t1:vtt-maps/<layout>/<variation>@v1 is t1:battle-maps/<layout>/<variation>@v1. It is at most 2048 px, so the asset
build ships it as it is. `sprite.grid` has its columns, rows, pixels per square and the pixel where the first square starts,
and `gm assets use` copies it into the lock. A map without a known grid has no `sprite.grid`.
A map from a VTT export brings `<variation>.board.json` along: walls, doors and lights in squares, for sight and movement.
If they cannot be confirmed to lie on the picture (some exports have them shifted), the file has only `left_out`, the reason,
and the card's description begins with it.
The pack takes its rights from the map collection's own card and is not made unless that card allows in-game use.
"""
import argparse
import io
import json
import sys
import zipfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vtt_library as L
import vtt_maps as V
from vtt_grid import picture_grid
from vtt_tag_cards import card_path
from vtt_wall_fit import walls_fit

PACK, VERSION, MAX_PX = "battle-maps", "v1", 2048
TOOL = "vtt_game_maps@0.2"  # raise it when copies must be made again


OUT: Path | None = None  # a staging folder in place of the library's packs folder


def pack_dir() -> Path:
    return (OUT or V.ASSETS / "packs") / PACK


def game_size(width: int, height: int, grid: dict | None) -> tuple[int, int, dict | None]:
    """At most MAX_PX, whole pixels per square, never larger than the source."""
    if grid:
        cols, rows = grid["cols"], grid["rows"]
        cell = min(int(grid["cell_px"]), MAX_PX // max(cols, rows))
        if cell:
            squares = {"cols": cols, "rows": rows, "cell_px": cell, "origin_px": [0, 0]}
            if not grid.get("cut_off"):
                return cols * cell, rows * cell, squares
            cell = min(cell, int(MAX_PX * grid["cell_px"] / max(width, height)))
            scale = cell / grid["cell_px"]
            return round(width * scale), round(height * scale), {**squares, "cell_px": cell, "cut_off": True}
    scale = min(1, MAX_PX / max(width, height))
    return max(1, round(width * scale)), max(1, round(height * scale)), None


def board(data: dict) -> dict:
    """Walls, doors and lights of a VTT export, in squares from the first square's corner."""
    origin = (data.get("resolution") or {}).get("map_origin") or {}

    def at(p):
        return [round(p["x"] - origin.get("x", 0), 3), round(p["y"] - origin.get("y", 0), 3)]

    return {
        "walls": [[at(p) for p in line] for line in data.get("line_of_sight") or []],
        "object_walls": [[at(p) for p in line] for line in data.get("objects_line_of_sight") or []],
        "doors": [{"from": at(d["bounds"][0]), "to": at(d["bounds"][1]), "closed": bool(d.get("closed"))}
                  for d in data.get("portals") or [] if len(d.get("bounds") or []) == 2],
        "lights": [{"at": at(l["position"]), "range": l.get("range"), "color": f"#{str(l.get('color', ''))[-6:]}"}
                   for l in data.get("lights") or [] if l.get("position")]}


def checked_board(data: dict, picture, squares: dict | None) -> dict:
    found = board(data)
    if squares and walls_fit(picture, found["walls"] + found["object_walls"], squares["cell_px"]):
        return found
    return {"left_out": "the walls could not be confirmed to match the picture"}


def with_wall_note(description: str, walls: Path) -> str:
    """The description says first what is missing: nobody should take a map without wall data for a map without walls."""
    found = json.loads(walls.read_text()) if walls.exists() else {}
    if found.get("left_out"):
        note = "Walls, doors and lights left out: they could not be confirmed to match the picture. "
    elif not found.get("walls") and not found.get("object_walls"):
        note = "The source has no wall data. "
    else:
        return description
    room = 300 - len(note)
    return note + (description if len(description) <= room else description[:room - 3].rsplit(" ", 1)[0] + "...")


def zip_member(name: str) -> tuple[str, str | None]:
    """File and member of `<file>.zip!/<member>`. A folder's own name may end in an exclamation mark."""
    path, zipped, member = name.partition(".zip!/")
    return (f"{path}.zip", member) if zipped else (name, None)


def picture_bytes(source: Path, member: str | None) -> bytes:
    if member:
        with zipfile.ZipFile(source) as archive:
            return archive.read(member)
    return source.read_bytes()


def make_one(job) -> str | None:
    from PIL import Image
    Image.MAX_IMAGE_PIXELS = None
    global OUT
    assets, OUT, record, variation, source, member = job
    V.ASSETS, V.COLL = Path(assets), Path(assets) / "inspiration" / V.COLL_SLUG / V.VERSION
    try:
        name = f"{record['id']}/{variation['id']}"
        target = pack_dir() / VERSION / "extracted" / f"{name}.webp"
        grid, _ = picture_grid(record, variation)
        width, height, squares = game_size(variation["width_px"], variation["height_px"], grid)
        walls = target.with_suffix(".board.json")
        has_walls = not member and Path(source).suffix.lower() in V.VTT_EXT
        if not target.exists() or (has_walls and not walls.exists()):
            target.parent.mkdir(parents=True, exist_ok=True)
            if has_walls:
                data = json.loads(Path(source).read_text())
            raw = V.vtt_image(data)[0] if has_walls else picture_bytes(Path(source), member)
            with Image.open(io.BytesIO(raw)) as im:
                alpha = "A" in im.getbands() or "transparency" in im.info
                small = im.convert("RGBA" if alpha else "RGB").resize((width, height), Image.LANCZOS, reducing_gap=1.5)
                if has_walls:
                    V.write_json(walls, checked_board(data, small, squares))
            part = target.with_suffix(".part")
            small.save(part, "WEBP", quality=88, method=2)
            part.replace(target)
        with Image.open(target) as made:
            if made.size != (width, height):
                raise ValueError(f"copy is {made.size}, expected {(width, height)}; remove it and run again")
            alpha = "A" in made.getbands()
        write_card(record, variation, name, target, (width, height, squares, alpha))
    except Exception as error:  # one unreadable map must not stop the others
        return f"{record['id']}/{variation['id']}: {type(error).__name__}: {str(error)[:200]}"
    return None


def write_card(record, variation, name, target, size):
    """Rights are not repeated here: they come from the pack's collection card, so one decision covers all."""
    tagged = json.loads(card_path(record, variation).read_text())
    width, height, squares, alpha = size
    files = [{"path": f"{name}{path.name.removeprefix(target.stem)}", "sha256": f"sha256:{V.sha256(path)}",
              "bytes": path.stat().st_size, "format": path.suffix[1:], "role": role}
             for path, role in ((target, "primary"), (target.with_suffix(".board.json"), "companion")) if path.exists()]
    describe = {k: v for k, v in tagged["describe"].items() if k not in ("style_family", "pov_fit")}
    if "description" in describe:
        describe["description"] = with_wall_note(describe["description"], target.with_suffix(".board.json"))
    card = {
        "schema": tagged["schema"], "vocab": tagged["vocab"], "id": f"t1:{PACK}/{name}@{VERSION}", "card_type": "asset",
        "status": "tagged", "title": tagged["title"], "kind": "sprite", "subkind": "background",
        "collection": f"t1:{PACK}@{VERSION}", "describe": {**describe, "roles": ["background"]},
        "source": {"files": files, "content_hash": files[0]["sha256"]},
        "previews": tagged["previews"],
        "image": {"width_px": width, "height_px": height, "has_alpha": alpha, "pixel_art": False},
        "sprite": {"drawn_view": "topdown", **({"grid": squares} if squares else {})},
        "provenance": {"*": {"by": "code", "tool": TOOL, "at": V.now(), "input": tagged["id"]},
                       "describe": tagged["provenance"]["describe"]},
    }
    path = pack_dir() / "cards" / record["id"] / f"{variation['id']}.card.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    V.write_json(path, card)


def usable_collection() -> dict:
    """The map collection's card, if its owner allowed the maps in games."""
    card = json.loads((V.COLL.parent / "collection.card.json").read_text())
    if "in-game" not in card["rights"]["uses"] or card.get("status") in ("quarantined", "rejected"):
        raise SystemExit("the map collection's rights do not allow in-game use; no game copies made")
    return card


def write_pack(collection: dict, count: int):
    source = json.loads((V.COLL / "pack.json").read_text()).get("vendor", {})
    decision = next(b for b in reversed(collection["rights"]["basis"]) if b["type"] == "decision")
    pack = pack_dir()
    pack.mkdir(parents=True, exist_ok=True)
    V.write_json(pack / "pack.json", {
        "id": PACK, "version": VERSION, "title": "Illustrated battle maps", "license": collection["license"],
        "license_source": f"unknown; owner's decision of {decision['date']}",
        "attribution": source.get("title", "unknown"), "source": source.get("url", "unknown source"),
        "note": decision.get("note")})
    V.write_json(pack / "collection.card.json", {
        "schema": collection["schema"], "vocab": collection["vocab"], "id": f"t1:{PACK}@{VERSION}", "card_type": "collection",
        "status": "tagged", "title": "Illustrated battle maps", "license": collection["license"],
        "rights": collection["rights"],
        "describe": {"description": "Places seen from above for tabletop play, with day, night, season and event versions.",
                     "objects": ["map"], "roles": ["background"], "style_family": "any", "pov_fit": ["topdown"]},
        "collection_info": {**collection["collection_info"], "version": VERSION, "counts": {"sprite/background": count}},
        "provenance": {"*": {"by": "code", "tool": TOOL, "at": V.now()}}})


def is_current(card: Path) -> bool:
    return card.exists() and json.loads(card.read_text())["provenance"]["*"].get("tool") == TOOL


def make(selection=None, workers=1, first=False) -> dict:
    collection = usable_collection()
    sources = {f["path"]: str(f["source"]) for f in L.newest_files(V.ASSETS / "inbox")}
    jobs, waiting = [], 0
    for record in V.load_records().values():
        for variation in record["variations"][:1] if first else record["variations"]:
            name = f"{record['id']}/{variation['id']}"
            if selection and name not in selection:
                continue
            if OUT and is_current(V.ASSETS / "packs" / PACK / "cards" / f"{name}.card.json"):
                continue
            path, member = zip_member(variation["file"])
            if not card_path(record, variation).exists() or path not in sources:
                waiting += 1
                continue
            jobs.append((str(V.ASSETS), OUT, record, variation, sources[path], member))
    problems = L.in_parallel(make_one, jobs, workers, "game copies")
    count = len(list((pack_dir() / "cards").glob("*/*.card.json")))
    write_pack(collection, count)
    return {"copies": count, "untagged": waiting, "problems": problems}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--select", help="layout/variation, comma separated")
    parser.add_argument("--first", action="store_true", help="only the plainest version of every layout")
    parser.add_argument("--out", type=Path, help="write the pack here, without the copies that the library has from this tool version")
    parser.add_argument("--workers", type=int, default=2)
    args = parser.parse_args()
    global OUT
    OUT = args.out
    result = make(set(args.select.split(",")) if args.select else None, args.workers, args.first)
    print(json.dumps(result))
    return 1 if result["problems"] else 0


if __name__ == "__main__":
    sys.exit(main())
