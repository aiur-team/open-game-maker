"""VTT map drops (Universal VTT `.uvtt`/`.dd2vtt` plus zips of image variations): names, VTT fields and collection files.

vtt_library.py reads a drop with these and writes the records; vtt_tag_batch.py tags them.
usage: python -I scripts/py/maps/vtt_maps.py --tags <arm-dir>   # C3 cards from a bake-off arm's output

A drop (2026-12-19, core #3493) looks like:
  Maps/Viaduct Exchange [60x20] (Gridded).zip  -> G_ViaductExchange_Original_Day.jpeg, G_..._Lower_City_Winter.jpeg ...
  Maps/Barrow Throne - Original Day [Roll20].uvtt  (JSON: resolution, line_of_sight, portals, lights, base64 image)
Everything measurable is measured by code: grid, size, walls, doors, lights, variations, palette. Only judgment
(what the place is, its mood, its features) is left to a tagger.
"""
import argparse, base64, hashlib, json, os, re, sys
from datetime import date, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from preview_paths import safe_preview  # noqa: E402

REPO = Path(__file__).resolve().parents[3]
ASSETS = Path(os.environ.get("OGM_ASSETS_ROOT", REPO / "assets-local"))
COLL_SLUG, VERSION = "vtt-maps", "v1"
COLL = ASSETS / "inspiration" / COLL_SLUG / VERSION
COLL_ID = f"t1:{COLL_SLUG}@{VERSION}"
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp"}
VTT_EXT = {".uvtt", ".dd2vtt", ".df2vtt"}
PREVIEW_PX = 1568
# Strict defaults for a drop with no licence file (C2 §10): look only, on this machine only, never redistributed.
DEFAULT_RIGHTS = {"uses": ["vision-input"], "audience": "private", "redistribution": "none", "attribution": None,
                  "processing": "local-only"}


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


# ---------------------------------------------------------------- names

ZIP_RE = re.compile(r"^(?P<map>.+?)\s*\[(?:(?P<w>\d+)x(?P<h>\d+)|varies)\]\s*\((?P<grid>Gridded|Gridless)\)$", re.I)
VTT_RE = re.compile(r"^(?P<map>.+)\s+-\s+(?P<variant>.+?)\s*\[(?P<platform>[^\]]+)\]$")
MEMBER_RE = re.compile(r"^(?P<prefix>G|GL)_(?P<camel>[A-Za-z0-9]+)_(?P<variant>.+)$")


def parse_zip_name(stem: str):
    """`Viaduct Exchange [60x20] (Gridded)` -> map title, grid cells and whether the grid is drawn on the images."""
    m = ZIP_RE.match(stem)
    if not m:
        return None
    return {"map": m["map"].strip(), "cells": [int(m["w"]), int(m["h"])] if m["w"] else None,
            "gridded": m["grid"].lower() == "gridded"}


def parse_vtt_name(stem: str):
    """`Dragon Ship - Engine Room - Background Day [Roll20]` -> map, variant, platform (the last ` - ` splits)."""
    m = VTT_RE.match(stem)
    if not m:
        return None
    return {"map": m["map"].strip(), "variant": m["variant"].strip(), "platform": m["platform"].strip()}


def parse_member(stem: str):
    """`GL_ViaductExchange_Lower_City_Winter` -> gridded False, variant words `Lower City Winter`."""
    m = MEMBER_RE.match(stem)
    if not m:
        return None
    return {"gridded": m["prefix"] == "G", "camel": m["camel"], "variant": m["variant"].replace("_", " ").strip()}


# ---------------------------------------------------------------- VTT

def parse_vtt(data: dict) -> dict:
    """Structured fields from Universal VTT JSON (Dungeondraft, Czepeku, Foundry exports share it)."""
    res = data.get("resolution") or {}
    size, ppg = res.get("map_size") or {}, res.get("pixels_per_grid")
    walls = [*(data.get("line_of_sight") or []), *(data.get("objects_line_of_sight") or [])]
    seg_len = 0.0
    n_seg = 0
    for poly in walls:
        for a, b in zip(poly, poly[1:]):
            seg_len += ((a["x"] - b["x"]) ** 2 + (a["y"] - b["y"]) ** 2) ** 0.5
            n_seg += 1
    portals = data.get("portals") or []
    lights = data.get("lights") or []
    colours = {}
    for light in lights:
        c = str(light.get("color", ""))[-6:].lower()  # AARRGGBB -> RRGGBB
        if re.fullmatch(r"[0-9a-f]{6}", c):
            colours[c] = colours.get(c, 0) + 1
    env = data.get("environment") or {}
    out = {
        "format": data.get("format"),
        "grid": {"type": "square", "cols": int(round(size.get("x", 0))) or None, "rows": int(round(size.get("y", 0))) or None,
                 "cell_px": ppg},
        "walls": {"polylines": len(walls), "segments": n_seg, "length_cells": round(seg_len, 1),
                  "object_polylines": len(data.get("objects_line_of_sight") or [])},
        "doors": {"count": len(portals), "closed": sum(1 for p in portals if p.get("closed")),
                  "freestanding": sum(1 for p in portals if p.get("freestanding"))},
        "lights": {"count": len(lights), "shadows": sum(1 for l in lights if l.get("shadows")),
                   "mean_range_cells": round(sum(float(l.get("range", 0)) for l in lights) / len(lights), 2) if lights else None,
                   "colours": [f"#{c}" for c, _ in sorted(colours.items(), key=lambda kv: -kv[1])[:5]]},
        "ambient_light": f"#{str(env.get('ambient_light', ''))[-6:]}" if env.get("ambient_light") else None,
        "baked_lighting": env.get("baked_lighting"),
        "has_image": bool(data.get("image")),
    }
    return out


def vtt_image(data: dict):
    """The VTT's embedded map image as (bytes, extension), or None."""
    raw = data.get("image")
    if not raw:
        return None
    blob = base64.b64decode(raw)
    ext = ".webp" if blob[8:12] == b"WEBP" else ".png" if blob[:8] == b"\x89PNG\r\n\x1a\n" else ".jpg"
    return blob, ext


def safe_member(name: str) -> bool:
    parts = name.replace("\\", "/").split("/")
    return not (name.startswith("/") or re.match(r"^[A-Za-z]:", name) or any(p in ("..",) for p in parts))


# ---------------------------------------------------------------- collection

def now():
    return datetime.now().astimezone().isoformat(timespec="seconds")


def write_collection_card():
    card = {
        "schema": "ogm.asset-card/1.0", "vocab": "2026-10-27", "id": COLL_ID, "card_type": "collection",
        "status": "draft", "title": "VTT battle maps from Drive (variations + Universal VTT)", "license": "NOASSERTION",
        "rights": {**{k: v for k, v in DEFAULT_RIGHTS.items()},
                   "basis": [{"type": "default", **{k: v for k, v in DEFAULT_RIGHTS.items() if k not in ("attribution", "processing")},
                              "set_by": {"role": "intake-code"}, "date": date.today().isoformat()}]},
        "collection_info": {"vendor": "unknown", "version": VERSION, "origin": "drive-drop",
                            "counts": {"inspiration/map": len(list((COLL / "records").glob("*.map.json")))}},
        "provenance": {"*": {"by": "code", "tool": "vtt_maps@0.1", "at": now()}},
    }
    write_json(COLL.parent / "collection.card.json", card)


def write_json(path, payload):
    temp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        temp.write_text(json.dumps(payload, indent=1))
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


# ---------------------------------------------------------------- records

def load_records():
    return {p.name.removesuffix(".map.json"): json.loads(p.read_text()) for p in sorted((COLL / "records").glob("*.map.json"))}


# ---------------------------------------------------------------- previews

def flatten(im):
    """RGB for a model or a preview: transparent pixels (a ship hull's surroundings) become neutral grey, never their
    stored RGB (black boxes and white sheets in the Dragon Ship PNGs). Returns (rgb, opaque mask or None)."""
    from PIL import Image
    if im.mode in ("RGBA", "LA", "PA") or "transparency" in im.info:
        rgba = im.convert("RGBA")
        bg = Image.new("RGBA", rgba.size, (128, 128, 128, 255))
        return Image.alpha_composite(bg, rgba).convert("RGB"), rgba.getchannel("A").point(lambda a: 255 if a > 127 else 0)
    return im.convert("RGB"), None


def palette(rgb, mask=None, n=6):
    """Dominant colours of the drawn map by median cut, opaque pixels only: [{hex, share}] by share."""
    import numpy as np
    from PIL import Image
    small = rgb.resize((96, max(1, round(96 * rgb.height / rgb.width))))
    px = np.asarray(small).reshape(-1, 3)
    if mask is not None:
        keep = np.asarray(mask.resize(small.size)).reshape(-1) > 127
        px = px[keep] if keep.any() else px
    strip = Image.fromarray(px.reshape(1, -1, 3).astype("uint8"), "RGB")
    q = strip.quantize(colors=n, method=0)
    pal = q.getpalette()
    counts = sorted(q.getcolors(), reverse=True)
    total = sum(c for c, _ in counts)
    return [{"hex": "#%02x%02x%02x" % tuple(pal[i * 3:i * 3 + 3]), "share": round(c / total, 3)} for c, i in counts]


MAP_FEATURES = ("pillar", "water", "pit", "chasm", "lava", "altar", "statue", "throne", "tomb", "sarcophagus", "trap",
                "treasure", "chest", "fireplace", "well", "fountain", "bed", "table", "bookshelf", "barrel", "crate",
                "rubble", "stalagmite", "cage", "portal", "lever", "light-source", "road", "bridge", "stairs", "door",
                "spawn-hint", "exit-hint")


def card_for(r: dict, tags: dict, arm: str, model: str) -> dict:
    from vtt_bakeoff_cards import card_for as build_card
    return build_card(r, tags, arm, model)


def cards(tag_dir: Path, out_dir: Path):
    from vtt_bakeoff_cards import cards as build_cards
    build_cards(tag_dir, out_dir)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tags", required=True)
    ap.add_argument("--out", default=str(COLL.parent / "cards"))
    a = ap.parse_args()
    cards(Path(a.tags), Path(a.out))


if __name__ == "__main__":
    main()
