"""Read a VTT map drop where it lies: measure each file once, then group everything into one record per layout.

usage: PY=scripts/py/audio/.venv/bin/python     (OGM_ASSETS_ROOT selects the private library)
  $PY -I scripts/py/maps/vtt_library.py scan [--workers 4]   # facts and previews, one JSON per file content (resumable)
  $PY -I scripts/py/maps/vtt_library.py build                # facts -> records/*.map.json and places.json

Nothing is unpacked: images are read out of the zips and the Universal VTT files in the verified Drive quarantine.
Only facts, 1568 px previews, records and tags are written, so a large drop costs a few percent of its size.
A place (one map title) holds one or more layouts (a floor, a room, a roof). Every variation of a layout (day, night,
winter, gridded, animated) sits in its record. Variations share a layout when their walls agree, or, with too few
walls to tell, when their drawn edges do.
"""
import argparse
import hashlib
import json
import re
import sys
import zipfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path, PurePosixPath

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vtt_maps as V
from vtt_facts import file_facts, kind, measure, member_look
from vtt_grid import picture_grid

FACTS_VERSION = 1
SAME_WALLS = 0.6      # shared wall corners / all wall corners
FEW_CORNERS = 12      # below this the walls say too little, compare the pictures as well
SAME_EDGES = 0.65     # correlation of two edge maps
FLOOR_WORDS = re.compile(r"\b(interior|exterior|roof|rooftop|ground|basement|cellar|attic|upper|lower|middle|deck|"
                         r"(?:floor|level|layout|b)\s*\d+)\b")
QUIET_WORDS = {"original", "day", "night", "the", "no", "and", "of", "with"}


# ---------------------------------------------------------------- files

def newest_files(inbox: Path):
    """Every downloaded Maps file: Drive's latest name for it and the checked copy on disk, newest revision first."""
    manifests = []
    for path in (inbox / "quarantine").glob("*/manifest.json"):
        manifest = json.loads(path.read_text())
        if manifest.get("name") == "Maps" and manifest.get("schema") == "ogm-drive-drop/1":
            manifests.append((manifest.get("revision", 0), path.parent, manifest))
    names, copies = {}, {}
    for _, folder, manifest in sorted(manifests, key=lambda m: (-m[0], m[1].name)):
        root = (folder / "files").resolve()
        for entry in manifest["files"]:
            names.setdefault(entry["drive_id"], entry)
            key = (entry["drive_id"], entry["md5"])
            if not entry.get("downloaded") or key in copies:
                continue
            source = root / entry["path"]
            if source.resolve() != source or not source.is_file() or source.stat().st_size != entry["size"]:
                continue
            copies[key] = source
    return sorted(({**entry, "source": copies[key]} for fid, entry in names.items()
                   if (key := (fid, entry["md5"])) in copies), key=lambda f: (f["path"], f["drive_id"]))


def facts_path(md5: str) -> Path:
    return V.COLL / "facts" / md5[:2] / f"{md5}.json"


def write_facts(path: Path, facts: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    V.write_json(path, facts)


def scan_one(job) -> str | None:
    assets, collection, relative, source, md5 = job
    V.ASSETS, V.COLL = Path(assets), Path(collection)
    try:
        with open(source, "rb") as stream:
            if hashlib.file_digest(stream, lambda: hashlib.md5(usedforsecurity=False)).hexdigest() != md5:
                raise ValueError("bytes differ from the verified download")
        facts = {"version": FACTS_VERSION, "kind": kind(PurePosixPath(relative)), **file_facts(relative, Path(source))}
        write_facts(facts_path(md5), facts)
    except Exception as error:  # one unreadable file must not stop the other thousands
        return f"{relative}: {type(error).__name__}: {str(error)[:200]}"
    return None


def current_facts(md5: str) -> dict | None:
    try:
        facts = json.loads(facts_path(md5).read_text())
        return facts if facts.get("version") == FACTS_VERSION else None
    except (OSError, ValueError):
        return None


def scan_member(job) -> str | None:
    """One look that only a zip has."""
    assets, collection, look = job
    V.ASSETS, V.COLL = Path(assets), Path(collection)
    try:
        picture_for(look)
    except Exception as error:
        return f"{look['files'][0]['file']} {look['look']}: {type(error).__name__}: {str(error)[:200]}"
    return None


def in_parallel(work, jobs, workers, name) -> list[str]:
    if workers == 1:
        return [problem for job in jobs if (problem := work(job))]
    problems = []
    with ProcessPoolExecutor(workers) as pool:
        for n, problem in enumerate(pool.map(work, jobs, chunksize=4), 1):
            if problem:
                problems.append(problem)
            if n % 100 == 0 or n == len(jobs):
                print(f"{name} {n}/{len(jobs)}, problems {len(problems)}", file=sys.stderr, flush=True)
    return problems


def scan(files, workers=1) -> list[str]:
    """Measure every file not measured yet. Returns the problems; those files are tried again next time."""
    roots = str(V.ASSETS), str(V.COLL)
    jobs = {f["md5"]: (*roots, f["path"], str(f["source"]), f["md5"]) for f in files if not current_facts(f["md5"])}
    problems = in_parallel(scan_one, list(jobs.values()), workers, "files")
    facts = {f["md5"]: known for f in files if (known := current_facts(f["md5"]))}
    only_zipped = [(*roots, {"look": v["look"], "files": v["files"], "picture": None})
                   for place in places(files).values() for v in variations_of(place, facts) if not v["picture"]]
    return problems + in_parallel(scan_member, only_zipped, workers, "zip looks")


# ---------------------------------------------------------------- places

def plain(text: str) -> str:
    """`Bellringer's Hideaway` and the zip spelling `Bellringers_Hideaway` are the same words."""
    return re.sub(r"[^a-z0-9]+", "", text.lower())


def strip_title(stem: str, title: str) -> str | None:
    """`Beach Town Original Day HD` in the place Beach Town -> `Original Day`."""
    words = re.sub(r"\s+HD$", "", stem)
    if not words.lower().startswith(title.lower()):
        return None
    return words[len(title):].strip(" -") or "Original"


def places(files) -> dict:
    """Place key -> its files, by map title. The same title in two real folders is two places."""
    found, loose = {}, []

    def add(title, folder, entry):
        found.setdefault((plain(title), folder), {"title": title, "folder": folder, "files": []})["files"].append(entry)

    for f in files:
        path = PurePosixPath(f["path"])
        folder = "/".join(path.parts[1:-1])
        what = kind(path)
        name = V.parse_vtt_name(path.stem) if what == "vtt" else V.parse_zip_name(path.stem) if what == "images" else None
        entry = {**f, "kind": what, "name": name}
        if name:
            add(name["map"], folder, entry)
        elif what == "vtt":
            add(path.stem, folder, entry)
        elif what == "image":
            add(path.stem, folder, entry)
        else:
            loose.append((folder, path, entry))
    for (key, folder), place in list(found.items()):  # a copy outside any place folder joins the filed one
        if folder == "" or folder.startswith("_"):
            home = next((p for (k, other), p in found.items() if k == key and other and not other.startswith("_")), None)
            if home:
                home["files"] += place["files"]
                del found[(key, folder)]
    for folder, path, entry in loose:  # animations, scene art and metadata belong to the longest title they start with
        here = [p for p in found.values() if p["folder"] == folder]
        named = [p for p in here if path.stem.lower().startswith(p["title"].lower())]
        for place in ([max(named, key=lambda p: len(p["title"]))] if named else here if entry["kind"] == "metadata" else here[:1]):
            place["files"].append(entry)
        if not here:
            add(re.sub(r"\s+(Scenes|HD)$", "", path.stem) if entry["kind"] != "metadata" else PurePosixPath(folder).name or path.stem,
                folder, entry)
    titles = [key for key, _ in found]
    result = {}
    for (key, folder), place in sorted(found.items()):
        identifier = V.slug(place["title"].replace("'", ""))
        if titles.count(key) > 1:
            identifier = V.slug(f"{folder} {identifier}".replace("'", ""))
        result[identifier] = place
    return result


# ---------------------------------------------------------------- layouts

def same_picture(a, b) -> float:
    if not a or not b:
        return 0.0
    ma, mb = sum(a) / len(a), sum(b) / len(b)
    top = sum((x - ma) * (y - mb) for x, y in zip(a, b))
    size = (sum((x - ma) ** 2 for x in a) * sum((y - mb) ** 2 for y in b)) ** 0.5
    return top / size if size else 0.0


def same_layout(a: dict, b: dict) -> bool:
    floors = [set(FLOOR_WORDS.findall(v["look"].lower())) for v in (a, b)]
    if all(floors) and floors[0] != floors[1]:  # some exports carry the interior's walls on the exterior picture
        return False
    if a["shape"] and b["shape"] and abs(a["shape"] - b["shape"]) > 0.03 * max(a["shape"], b["shape"]):
        return False
    ca, cb = a["corners"], b["corners"]
    if ca is not None and cb is not None and max(len(ca), len(cb)) >= FEW_CORNERS:
        if len(ca & cb) >= SAME_WALLS * len(ca | cb):
            return True
        if min(len(ca), len(cb)) >= FEW_CORNERS:
            return False
    return same_picture(a["edges"], b["edges"]) >= SAME_EDGES


def look_order(look: str):
    """The plainest version of a layout stands for it: Original Day, then Original, then day, then the shortest name."""
    words = look.lower().split()
    special = sum(w in ("transparent", "empty", "massacre", "dark", "night", "fog", "no") for w in words)
    return ("original" not in words, special, "day" not in words, len(words), look)


def layouts(variations: list[dict]) -> list[list[dict]]:
    groups = []
    for v in sorted(variations, key=lambda v: (v["corners"] is None, look_order(v["look"]))):
        home = next((g for g in groups if same_layout(g[0], v)), None)
        if home is None:
            groups.append([v])
        else:
            home.append(v)
    return groups


def layout_name(group, others) -> str:
    """The words every variation of this layout has and the place's other layouts don't all share: `Captains Quarters`."""
    words = [v["look"].split() for v in group]
    shared = [w for w in words[0] if all(w.lower() in [x.lower() for x in other] for other in words)]
    if others:
        everywhere = {w.lower() for w in shared
                      if all(w.lower() in v["look"].lower().split() for g in others for v in g)}
        shared = [w for w in shared if w.lower() not in everywhere]
    named = [w for w in shared if w.lower() not in QUIET_WORDS]
    return " ".join(shared) if named else ""


def is_scene(known: dict) -> bool:
    """16:9 animations are perspective scene art of the place, not a map seen from above."""
    video = known.get("video")
    return bool(video) and video["width_px"] * 9 == video["height_px"] * 16


def variations_of(place: dict, facts: dict) -> list[dict]:
    """All files of one look together: the VTT export, the gridded and gridless zip members, the animation."""
    looks = {}

    def look(name):
        return looks.setdefault(plain(name) or "original", {"look": name, "vtt": None, "corners": None, "picture": None,
                                                              "files": [], "gridded": None})

    order = {"vtt": 0, "images": 1, "image": 2, "video": 3}
    for f in sorted(place["files"], key=lambda f: (order.get(f["kind"], 9), f["path"])):
        known = facts.get(f["md5"])
        if not known or f["kind"] not in order or is_scene(known):
            continue
        base = {"file": f["path"], "drive_id": f["drive_id"], "bytes": f["size"]}
        if f["kind"] == "images":
            for m in known["members"]:
                if "variant" not in m:
                    continue
                v = look(member_look(m["name"]))
                v["files"].append({**base, "kind": "zip", "member": m["name"], "bytes": m["bytes"], "gridded": f["name"]["gridded"],
                                   "source": f["source"], "cells": f["name"]["cells"]})
            continue
        name = f["name"]["variant"] if f["name"] else "Original"
        if f["kind"] == "video":
            name = strip_title(PurePosixPath(f["path"]).stem, place["title"]) or PurePosixPath(f["path"]).stem
        v = look(name)
        v["files"].append({**base, "kind": f["kind"], **({"platform": f["name"]["platform"]} if f["kind"] == "vtt" and f["name"] else {}),
                           **known.get("video", {})})
        if f["kind"] == "vtt" and v["vtt"] is None:
            v["vtt"], v["corners"] = known["vtt"], {tuple(c) for c in known["corners"]}
        v["picture"] = v["picture"] or known["picture"]
    return list(looks.values())


def picture_for(v: dict, measure_now=True) -> None:
    """A look that exists only inside a zip is measured from there (gridless first), once per member. scan does the
    measuring in parallel; build only reads the result."""
    members = sorted((f for f in v["files"] if f["kind"] == "zip"), key=lambda f: f["gridded"])
    if v["picture"] or not members:
        return
    member = members[0]
    key = hashlib.md5(f"{member['drive_id']}:{member['member']}:{member['bytes']}".encode(), usedforsecurity=False).hexdigest()
    known = current_facts(key)
    if not known and not measure_now:
        return
    if not known:
        with zipfile.ZipFile(member["source"]) as archive:
            known = {"version": FACTS_VERSION, "kind": "member", "picture": measure(archive.read(member["member"]))}
        write_facts(facts_path(key), known)
    v["picture"] = known["picture"]


def record(identifier, title, place_id, place, group, metadata) -> dict:
    group = sorted(group, key=lambda v: look_order(v["look"]))
    grid = next((v["vtt"]["grid"] for v in group if v["vtt"] and v["vtt"]["grid"]["cols"]), None)
    named = next((f["cells"] for v in group for f in v["files"] if f.get("cells")), None)
    result = {"id": identifier, "title": title, "site": place_id, "folder": place["folder"],
              "cells": [grid["cols"], grid["rows"]] if grid else named, "place_tags": metadata.get("site_tags") or [],
              "source_url": metadata.get("source_url"), "variations": [], "vtt": []}
    ids = set()
    for v in group:
        vid = V.slug(v["look"].replace("'", "")) or "original"
        while vid in ids:
            vid += "-2"
        ids.add(vid)
        files = [{k: x for k, x in f.items() if k not in ("source", "cells")} for f in v["files"]]
        zipped = [f["gridded"] for f in files if f["kind"] == "zip"]
        shown = files[0] if files[0]["kind"] != "zip" else min((f for f in files if f["kind"] == "zip"), key=lambda f: f["gridded"])
        result["variations"].append({
            "id": vid, "look": v["look"], "gridded": bool(zipped) and all(zipped) and v["vtt"] is None,
            "file": shown["file"] + (f"!/{shown['member']}" if "member" in shown else ""), "files": files,
            "animated": any(f["kind"] == "video" for f in files),
            **{k: x for k, x in v["picture"].items() if k not in ("edges", "member")}})
        if v["vtt"]:
            result["vtt"].append({"variant": v["look"], "platform": files[0].get("platform", "unknown"), **v["vtt"]})
    for variation in result["variations"]:
        grid, reason = picture_grid(result, variation)
        variation.update({"grid": grid} if grid else {"grid": None, "no_grid": reason})
    return result


def build_place(place_id: str, place: dict, facts: dict) -> tuple[list[dict], dict, list[str]]:
    metadata = next((facts[f["md5"]]["metadata"] for f in place["files"]
                     if f["kind"] == "metadata" and facts.get(f["md5"])), {})
    problems, usable = [], []
    for v in variations_of(place, facts):
        picture_for(v, measure_now=False)
        if v["picture"]:
            v["edges"] = v["picture"]["edges"]
            v["shape"] = v["picture"]["width_px"] / v["picture"]["height_px"]
            usable.append(v)
        else:
            problems.append(f"{place_id}/{v['look']}: no picture yet")
    groups = layouts(usable)
    records, taken = [], set()
    for group in groups:
        name = layout_name(group, [g for g in groups if g is not group]) if len(groups) > 1 else ""
        if not name and len(groups) > 1 and group is not groups[0]:
            name = min(group, key=lambda v: look_order(v["look"]))["look"]
        identifier = V.slug(f"{place_id} {name}".replace("'", ""))
        number = 2
        while identifier in taken:
            identifier = V.slug(f"{place_id} {name} {number}".replace("'", ""))
            number += 1
        taken.add(identifier)
        records.append(record(identifier, f"{place['title']} - {name}" if name else place["title"], place_id, place, group, metadata))
    extras = [{"file": f["path"], "kind": f["kind"], "bytes": f["size"],
               **({"images": len(k["members"]), "preview": (k.get("picture") or {}).get("preview")}
                  if f["kind"] == "extras" and (k := facts.get(f["md5"])) else {}),
               **({"kind": "scene", **facts[f["md5"]]["video"], "preview": facts[f["md5"]]["picture"]["preview"]}
                  if is_scene(facts.get(f["md5"]) or {}) else {})}
              for f in place["files"]
              if f["kind"] in ("extras", "metadata", "other") or is_scene(facts.get(f["md5"]) or {})]
    return records, {"id": place_id, "title": place["title"], "folder": place["folder"], "metadata": metadata,
                     "layouts": [r["id"] for r in records], "variations": sum(len(r["variations"]) for r in records),
                     "extras": extras}, problems


def build(files) -> dict:
    """Write one record per layout and places.json; drop records whose files left the library."""
    facts = {f["md5"]: known for f in files if (known := current_facts(f["md5"]))}
    out = V.COLL / "records"
    out.mkdir(parents=True, exist_ok=True)
    index, problems, written = [], [], set()
    for place_id, place in places(files).items():
        records, summary, trouble = build_place(place_id, place, facts)
        problems += trouble
        index.append(summary)
        for r in records:
            if r["id"] in written:
                raise ValueError(f"two layouts named {r['id']}")
            written.add(r["id"])
            V.write_json(out / f"{r['id']}.map.json", r)
    for path in out.glob("*.map.json"):
        if path.name.removesuffix(".map.json") not in written:
            path.unlink()
    V.write_json(V.COLL / "places.json", index)
    unread = [f["path"] for f in files if f["md5"] not in facts]
    return {"files": len(files), "places": len(index), "layouts": len(written),
            "variations": sum(p["variations"] for p in index), "unread": unread, "problems": problems}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=("scan", "build"))
    parser.add_argument("--workers", type=int, default=2)
    args = parser.parse_args()
    files = newest_files(V.ASSETS / "inbox")
    if args.command == "scan":
        problems = scan(files, args.workers)
        print(json.dumps({"files": len(files), "problems": problems}))
        return 1 if problems else 0
    result = build(files)
    print(json.dumps({**result, "unread": len(result["unread"]), "problems": len(result["problems"])}))
    for line in result["problems"][:50]:
        print(line, file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
