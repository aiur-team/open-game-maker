"""Legacy aggregate cards for the map-tagging bake-off. Production uses vtt_tag_batch."""
import json
import re
from pathlib import Path

import vtt_maps as V
from vtt_qwen import complete_tags


def card_for(r: dict, tags: dict, arm: str, model: str) -> dict:
    """A C3 inspiration-map card: code fields from the record, judged fields from the chosen arm's tags of the first
    tagged variation. Variation-level looks (time of day, weather) go to keywords so a filter can still find them."""
    tagged = [tags[(r["id"], v["id"])] for v in r["variations"] if (r["id"], v["id"]) in tags]
    if not tagged:
        return None
    t = tagged[0]
    looks = sorted({w for v in r["variations"] for w in V.slug(v["look"]).split("-") if len(w) > 2})
    vtt = r["vtt"][0] if r["vtt"] else None
    grid = {"type": "square", "cols": r["cells"][0], "rows": r["cells"][1]} if r.get("cells") else None
    if grid and vtt and vtt["grid"].get("cell_px"):
        grid["cell_px"] = vtt["grid"]["cell_px"]
    feats = sorted({f for x in tagged for f in x.get("features", []) if f in V.MAP_FEATURES}
                   | ({"door"} if vtt and vtt["doors"]["count"] else set())
                   | ({"light-source"} if vtt and vtt["lights"]["count"] else set()))
    envs = list(dict.fromkeys(e for x in tagged for e in x.get("environments", [])))
    primary = next(v for v in r["variations"] if (r["id"], v["id"]) in tags)
    card = {
        "schema": "ogm.asset-card/1.0", "vocab": "2026-10-27", "id": f"t1:{V.COLL_SLUG}/{r['id']}@{V.VERSION}",
        "card_type": "asset", "status": "tagged", "title": r["title"], "kind": "inspiration", "subkind": "map",
        "collection": V.COLL_ID,
        "source": {"files": [{"path": v["file"], "sha256": f"sha256:{v['sha256']}", "bytes": v["bytes"],
                              "format": Path(v["file"]).suffix.lstrip(".").replace("jpeg", "jpg"),
                              "role": "primary" if v is primary else "companion"} for v in r["variations"] if v.get("sha256")],
                   "content_hash": f"sha256:{primary['sha256']}"},
        "previews": {"thumb": primary["preview"]},
        "image": {"width_px": primary["width_px"], "height_px": primary["height_px"],
                  "has_alpha": primary.get("opaque_share", 1.0) < 1.0},
        "describe": {"description": t["description"][:300], "environments": envs[:4],
                     "settings": t.get("settings", [])[:3], "moods": t.get("moods", [])[:3],
                     "materials": t.get("materials", []), "roles": ["layout-reference"],
                     "objects": [o for o in t.get("structures", []) if re.fullmatch(r"[a-z][a-z0-9-]*", o)][:12],
                     "keywords": looks[:12]},
        "map": {"map_type": t.get("map_type") or "battlemap", "is_map": True, "usable": "yes", "view": "topdown",
                "scale": t.get("scale") or "battlemap", "site": r.get("site") or r["id"],
                "layout_spec": {"status": "pending"},
                "layout": {k: v for k, v in {"biome": envs[0] if envs else None, "features": feats, "grid": grid,
                                             "levels": t.get("levels")}.items() if v}},
        "provenance": {"*": {"by": "code", "tool": "vtt_maps@0.1", "at": V.now(), "input": "VTT JSON, zip and member names, pixels"},
                       "describe": {"by": "model", "tool": f"vtt_tag_arms@0.1:{arm}", "model": model[:80], "at": V.now(),
                                    "confidence": 0.5, "input": "1568 px preview; uncalibrated, bake-off core #3493"}},
    }
    return card


def cards(tag_dir: Path, out_dir: Path):
    meta = json.loads((tag_dir / "arm.json").read_text())
    arm, model = meta["arm"], meta["model"]
    records = V.load_records()
    if arm == "qwen" and meta.get("failed", 0):
        raise ValueError("Qwen bake-off has failed results")
    tags = {}
    for p in tag_dir.glob("*.tags.json"):
        t = json.loads(p.read_text())
        if arm == "qwen":
            evidence = t.get("evidence", {})
            matches = any(v["id"] == t["variation"] and v.get("preview") == t.get("preview")
                          for v in records.get(t["map"], {}).get("variations", []))
            if (t.get("arm") != arm or evidence.get("status") != "complete" or not matches
                    or not complete_tags(t.get("tags"), evidence.get("empty_reasons"))):
                raise ValueError(f"incomplete or stale Qwen tags: {p.name}")
        tags[(t["map"], t["variation"])] = t["tags"]
    out_dir.mkdir(parents=True, exist_ok=True)
    written = []
    for key, r in records.items():
        c = card_for(r, tags, arm, model)
        if c:
            dest = out_dir / f"{key}.card.json"
            dest.write_text(json.dumps(c, indent=1))
            written.append(str(dest))
    print(json.dumps({"cards": written}))
