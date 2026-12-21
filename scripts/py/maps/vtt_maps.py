"""VTT map drops (Universal VTT `.uvtt`/`.dd2vtt` plus zips of image variations) -> one map record per place, then cards.

usage: PY=scripts/py/audio/.venv/bin/python
  $PY -I scripts/py/maps/vtt_maps.py intake <quarantine-dir>...   # unpack into inspiration/vtt-maps/v1, licence first
  $PY -I scripts/py/maps/vtt_maps.py records                       # parse VTT, group variations, write records/*.map.json
  $PY -I scripts/py/maps/vtt_maps.py previews [--maps a,b]         # 1568 px private previews + code palette per variation
  $PY -I scripts/py/maps/vtt_maps.py cards --tags <arm-dir>        # C3 cards from a tagging arm's output (after Kevin's pick)

A drop (2026-12-19, core #3493) looks like:
  Maps/Viaduct Exchange [60x20] (Gridded).zip  -> G_ViaductExchange_Original_Day.jpeg, G_..._Lower_City_Winter.jpeg ...
  Maps/Barrow Throne - Original Day [Roll20].uvtt  (JSON: resolution, line_of_sight, portals, lights, base64 image)
Everything measurable is measured here by code: grid, size, walls, doors, lights, variations, palette. Only judgment
(what the place is, its mood, its features) is left to a tagger arm (vtt_tag_arms.py).
"""
import argparse, base64, hashlib, json, os, re, shutil, sys, zipfile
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


def split_areas(variants):
    """Variant names -> {variant: (area, look)}. An area is a leading word run X such that `X <look>` and `<look>`
    both exist for at least two looks (`Lower City Winter` beside `Winter`), so a second level of the same place is
    told apart from a look. Anything else is a look of the main area (area None)."""
    names = set(variants)
    counts = {}
    for v in names:
        words = v.split()
        for i in range(1, len(words)):
            prefix, rest = " ".join(words[:i]), " ".join(words[i:])
            if rest in names:
                counts[prefix] = counts.get(prefix, 0) + 1
    areas = sorted((p for p, n in counts.items() if n >= 2), key=len, reverse=True)
    out = {}
    for v in variants:
        area = next((a for a in areas if v.startswith(a + " ")), None)
        out[v] = (area, v[len(area) + 1:] if area else v)
    return out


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


# ---------------------------------------------------------------- intake

def safe_member(name: str) -> bool:
    parts = name.replace("\\", "/").split("/")
    return not (name.startswith("/") or re.match(r"^[A-Za-z]:", name) or any(p in ("..",) for p in parts))


def intake(quarantines):
    """Unpack every zip and copy every VTT file of the drop into the collection, once per content hash."""
    extracted = COLL / "extracted"
    extracted.mkdir(parents=True, exist_ok=True)
    seen = {}
    sources = []
    for q in quarantines:
        q = Path(q)
        manifest = json.loads((q / "manifest.json").read_text())
        if not manifest.get("integrity_ok"):
            raise SystemExit(f"{q}: integrity_ok false, refusing to unpack")
        if manifest.get("license_files"):
            print(f"{q}: has licence files {manifest['license_files']}: read them before continuing", file=sys.stderr)
        sources.append({"type": "google-drive", "drive_id": manifest.get("drop_id"), "quarantine": q.name,
                        "revision": manifest.get("revision")})
        for path in sorted((q / "files").rglob("*")):
            if not path.is_file() or path.is_symlink():
                continue
            rel = path.relative_to(q / "files")
            ext = path.suffix.lower()
            if ext == ".zip":
                dest = extracted / rel.parent / path.stem
                with zipfile.ZipFile(path) as z:
                    for info in z.infolist():
                        if info.is_dir() or not safe_member(info.filename):
                            continue
                        if Path(info.filename).suffix.lower() not in IMAGE_EXT:
                            continue
                        out = dest / Path(info.filename).name
                        if out.exists() and out.stat().st_size == info.file_size:
                            continue
                        out.parent.mkdir(parents=True, exist_ok=True)
                        with z.open(info) as src, open(out, "wb") as dst:
                            shutil.copyfileobj(src, dst, 1 << 20)
                        out.chmod(0o444)
            elif ext in VTT_EXT:
                h = sha256(path)
                out = extracted / rel
                if h in seen and seen[h] != out:  # same bytes under another platform name: keep one, record both
                    seen.setdefault(h + ":aliases", []).append(rel.as_posix())
                    continue
                seen[h] = out
                if not out.exists():
                    out.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(path, out)
                    out.chmod(0o444)
    aliases = {str(seen[k.split(":")[0]].relative_to(extracted)): v for k, v in seen.items() if k.endswith(":aliases")}
    pack = {
        "id": COLL_SLUG, "version": VERSION, "kind": "inspiration", "format": "vtt-maps",
        "added": date.today().isoformat(), "source": sources,
        "license": "unknown", "license_source": None,
        "source_guess": "Czepeku (Patreon) by naming: '[WxH] (Gridded|Gridless)' zips, G_/GL_ members, '[Roll20]'/'[OBR]' VTT "
                        "exports. Unconfirmed: the drop has no licence file.",
        "usage_rights": {**DEFAULT_RIGHTS, "basis": "unknown: no licence file in the drop; Kevin to confirm"},
        "flags": ["awaiting-license"],
        "vtt_aliases": aliases,
    }
    (COLL / "pack.json").write_text(json.dumps(pack, indent=1))
    write_collection_card()
    print(json.dumps({"extracted": sum(1 for _ in extracted.rglob("*") if _.is_file()), "aliases": aliases}))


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

def records():
    """One record per place: every image variation (zip members and VTT-embedded images) plus every VTT's fields."""
    extracted = COLL / "extracted"
    maps = {}
    previous = load_records()

    def rec(title):
        key = slug(title)
        return maps.setdefault(key, {"id": key, "title": title, "cells": None, "variations": [], "vtt": []})

    for d in sorted(p for p in extracted.rglob("*") if p.is_dir()):
        z = parse_zip_name(d.name)
        if not z:
            continue
        imgs = sorted(p for p in d.iterdir() if p.suffix.lower() in IMAGE_EXT)
        members = {p: parse_member(p.stem) for p in imgs}
        areas = split_areas([m["variant"] for m in members.values() if m])
        for p, m in members.items():
            if not m:
                continue
            area, look = areas[m["variant"]]
            r = rec(z["map"] if not area else f"{z['map']} - {area}")
            r["cells"] = z["cells"] or r["cells"]
            r.setdefault("site", slug(z["map"]))
            r["variations"].append({"id": slug(f"{look} {'gridded' if z['gridded'] else 'gridless'}"), "look": look,
                                    "gridded": z["gridded"], "file": p.relative_to(COLL).as_posix(),
                                    "bytes": p.stat().st_size, "from": "zip"})
    for p in sorted(extracted.rglob("*")):
        if p.suffix.lower() in IMAGE_EXT and p.is_file() and not parse_zip_name(p.parent.name):
            # A loose file is its own map even if another folder uses the same filename.
            title = p.stem
            if slug(title) in maps:
                title = f"{p.parent.relative_to(extracted).as_posix()} - {title}"
            r = rec(title)
            r.setdefault("site", r["id"])
            r["variations"].append({"id": "original-gridless", "look": "Original", "gridded": False,
                                    "file": p.relative_to(COLL).as_posix(), "bytes": p.stat().st_size, "from": "image"})
        if p.suffix.lower() not in VTT_EXT:
            continue
        n = parse_vtt_name(p.stem) or {"map": p.stem, "variant": "Original", "platform": "unknown"}
        data = json.loads(p.read_text())
        r = rec(n["map"])
        r.setdefault("site", slug(n["map"]))
        fields = parse_vtt(data)
        cells = [fields["grid"]["cols"], fields["grid"]["rows"]]
        r["cells"] = r["cells"] or (cells if all(n and n > 0 for n in cells) else None)
        r["vtt"].append({"file": p.relative_to(COLL).as_posix(), "variant": n["variant"], "platform": n["platform"], **fields})
        img = vtt_image(data)
        if img:
            out = COLL / "derived" / "vtt-images" / (slug(p.stem) + img[1])
            if not out.exists() or sha256(out) != hashlib.sha256(img[0]).hexdigest():
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_bytes(img[0])
            vid = slug(f"{n['variant']} gridless")
            if not any(v["id"] == vid for v in r["variations"]):
                r["variations"].append({"id": vid, "look": n["variant"], "gridded": False,
                                        "file": out.relative_to(COLL).as_posix(), "bytes": out.stat().st_size, "from": "vtt"})
    out_dir = COLL / "records"
    out_dir.mkdir(exist_ok=True)
    for r in maps.values():
        keep_preview_fields(r, previous.get(r["id"], {}))
        r["variations"].sort(key=lambda v: (v["look"] != "Original Day", v["look"], v["gridded"]))
        write_json(out_dir / f"{r['id']}.map.json", r)
    print(json.dumps({r["id"]: {"variations": len(r["variations"]), "vtt": len(r["vtt"])} for r in maps.values()}, indent=1))


def load_records():
    return {p.name.removesuffix(".map.json"): json.loads(p.read_text()) for p in sorted((COLL / "records").glob("*.map.json"))}


def keep_preview_fields(r, previous):
    """Deduplicate renamed/moved exports and only reuse preview metadata for unchanged image bytes."""
    unique = {}
    for v in r["variations"]:
        old = unique.get(v["id"])
        if old is None or (COLL / v["file"]).stat().st_mtime_ns > (COLL / old["file"]).stat().st_mtime_ns:
            unique[v["id"]] = v
    r["variations"] = list(unique.values())
    old_by_id = {v["id"]: v for v in previous.get("variations", [])}
    for v in r["variations"]:
        old = old_by_id.get(v["id"], {})
        src = COLL / v["file"]
        version = [src.stat().st_size, src.stat().st_mtime_ns]
        digest = old.get("sha256") if old.get("file") == v["file"] and old.get("file_version") == version else sha256(src)
        v.update(sha256=digest, file_version=version)
        if old.get("sha256") == digest:
            for k in ("width_px", "height_px", "preview", "opaque_share", "palette"):
                if k in old:
                    v[k] = old[k]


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
    small = rgb.resize((256, max(1, round(256 * rgb.height / rgb.width))))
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


def previews(only=None):
    """`only`: map ids, or `map:variation` pairs to preview just those variations."""
    import numpy as np
    from PIL import Image
    Image.MAX_IMAGE_PIXELS = None  # map exports run to ~100 MP
    for key, r in load_records().items():
        if only and key not in only and not any(o.startswith(key + ":") for o in only):
            continue
        for v in r["variations"]:
            if only and key not in only and f"{key}:{v['id']}" not in only:
                continue
            if all(k in v for k in ("width_px", "height_px", "preview", "opaque_share", "palette", "sha256")) and safe_preview(ASSETS, v["preview"]).is_file():
                continue
            src = COLL / v["file"]
            with Image.open(src) as original:
                v["width_px"], v["height_px"] = original.size
                if original.format == "JPEG":
                    original.draft("RGB", (PREVIEW_PX, PREVIEW_PX))
                original.thumbnail((PREVIEW_PX, PREVIEW_PX), Image.LANCZOS)
                im, mask = flatten(original)
            h = v.get("sha256") or sha256(src)
            v["sha256"] = h
            k = f"private/previews/{h[:2]}/{h[:16]}-{PREVIEW_PX}.jpg"
            dest = safe_preview(ASSETS, k, create=True)
            temp = dest.with_name(f".{dest.name}.{os.getpid()}.tmp")
            try:
                im.save(temp, "JPEG", quality=88)
                temp.replace(dest)
            finally:
                temp.unlink(missing_ok=True)
            v["preview"] = k
            v["opaque_share"] = round(float((np.asarray(mask) > 127).mean()), 3) if mask else 1.0
            v["palette"] = palette(im, mask)
        write_json(COLL / "records" / f"{key}.map.json", r)
        print(key, len(r["variations"]))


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
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("intake"); s.add_argument("quarantine", nargs="+")
    sub.add_parser("records")
    s = sub.add_parser("previews"); s.add_argument("--maps", default="", help="map ids or map:variation, comma separated")
    s = sub.add_parser("cards"); s.add_argument("--tags", required=True); s.add_argument("--out", default=str(COLL.parent / "cards"))
    a = ap.parse_args()
    if a.cmd == "intake":
        intake(a.quarantine)
    elif a.cmd == "records":
        records()
    elif a.cmd == "previews":
        previews({m for m in a.maps.split(",") if m})
    elif a.cmd == "cards":
        cards(Path(a.tags), Path(a.out))


if __name__ == "__main__":
    main()
