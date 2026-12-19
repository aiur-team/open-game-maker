"""Tagging bake-off arms for VTT map variations (core #3493). Every arm fills the same tag schema from the same
1568 px preview; code fields (grid, VTT walls/doors/lights, palette) come from the record and are shared.

usage: scripts/py/audio/.venv/bin/python -I scripts/py/maps/vtt_tag_arms.py <clip|florence|qwen> --select <map:var,...> --out <dir>

Arms (all local, free, no account, no key; the bytes never leave this machine, as `processing: local-only` requires):
  clip      the old maps' model: CLIP ViT-L/14 zero-shot per facet (tag_maps.py), plus code rules
  florence  Florence-2-large: detailed caption, OCR and object detection, mapped to the vocabulary by code
  qwen      Qwen3-VL-2B-Instruct: a small vision-language model answering the schema as JSON, coerced by code
Each run writes <out>/<map>__<variation>.tags.json and <out>/arm.json (the #3483 arm record).
"""
import argparse, json, os, re, resource, sys, time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vtt_maps as V  # noqa: E402

# Closed vocabularies: the asset-card schema's own enums where one exists, so a winning arm's tags drop into cards.
VOCAB = {
    "map_type": ["dungeon", "cave", "castle", "keep", "temple", "crypt", "building", "tavern", "town", "city", "ship",
                 "sewer", "mine", "wilderness", "battlemap", "region"],
    "settings": ["fantasy", "medieval", "sci-fi", "modern", "post-apocalyptic", "western", "pirate", "horror", "steampunk"],
    "environments": ["dungeon", "crypt", "cave", "mine", "sewer", "castle", "temple", "ruins", "graveyard", "camp", "town",
                     "village", "city", "interior", "tavern", "shop", "house", "farm", "forest", "jungle", "grassland",
                     "mountain", "snow", "desert", "swamp", "beach", "ocean", "underwater", "sky", "industrial", "road",
                     "arena"],
    "interior": ["interior", "exterior", "mixed"],
    "features": list(V.MAP_FEATURES),
    "structures": ["bridge", "market", "street", "plaza", "harbour", "dock", "ship-deck", "engine-room", "machinery",
                   "cannon", "canal", "river", "waterfall", "wall", "tower", "gate", "garden", "rooftops", "house",
                   "shop", "warehouse", "throne-room", "hall", "corridor", "cell", "graveyard", "ruins", "cliff",
                   "pipes", "boiler", "cargo", "aqueduct", "stall", "tree"],
    "time_of_day": ["day", "dusk", "night", "dark"],
    "weather": ["clear", "rain", "fog", "snow", "storm", "flood", "fire", "smoke"],
    "season": ["spring", "summer", "autumn", "winter", "none"],
    "light_sources": ["sunlight", "moonlight", "torch", "lantern", "candle", "fire", "furnace", "magic-glow", "lava",
                      "none"],
    "moods": ["dark", "tense", "eerie", "mysterious", "sad", "calm", "cozy", "cheerful", "playful", "energetic", "epic",
              "triumphant", "neutral"],
    "materials": ["wood", "stone", "metal", "cloth", "leather", "glass", "bone", "crystal", "plant", "earth", "water",
                  "ice", "fire"],
    "style": ["painted", "hand-drawn", "line-art", "pixel-art", "photoreal", "3d-render"],
    "scale": ["battlemap", "building", "settlement", "region", "world"],
    "flow": ["linear", "branching", "hub-and-spoke", "loop", "maze", "open"],
    "genre_fit": ["rpg", "tactics", "roguelike", "action", "stealth", "survival", "exploration", "boss-fight", "heist",
                  "naval", "city-builder", "puzzle", "horror"],
}
MULTI = {"settings": 2, "environments": 3, "features": 8, "structures": 8, "weather": 2, "light_sources": 3, "moods": 3,
         "materials": 4, "genre_fit": 4}
SINGLE = ["map_type", "interior", "time_of_day", "season", "style", "scale", "flow"]
SYN = {  # caption words -> vocabulary values (Florence arm; also used to rescue near-misses from the VLM)
    "boat": "ship", "vessel": "ship", "airship": "ship", "deck": "ship-deck", "engine": "engine-room", "gear": "machinery",
    "gears": "machinery", "machine": "machinery", "machines": "machinery", "barrels": "barrel", "crates": "crate",
    "boxes": "crate", "box": "crate", "tables": "table", "chairs": "table", "beds": "bed", "stairway": "stairs",
    "staircase": "stairs", "steps": "stairs", "roofs": "rooftops", "rooftop": "rooftops", "roof": "rooftops",
    "houses": "house", "buildings": "house", "building": "house", "trees": "tree", "pond": "water", "lake": "water",
    "sea": "ocean", "river": "river", "canal": "canal", "snowy": "snow", "winter": "winter", "autumn": "autumn",
    "fall": "autumn", "spring": "spring", "summer": "summer", "night": "night", "dark": "dark", "sunset": "dusk",
    "dusk": "dusk", "flooded": "flood", "flood": "flood", "foggy": "fog", "fog": "fog", "rain": "rain", "rainy": "rain",
    "torches": "torch", "lanterns": "lantern", "lamps": "lantern", "lamp": "lantern", "candles": "candle",
    "village": "village", "town": "town", "city": "city", "street": "street", "streets": "street", "market": "market",
    "stalls": "stall", "bridge": "bridge", "pipes": "pipes", "pipe": "pipes", "boiler": "boiler", "furnace": "furnace",
    "cannons": "cannon", "cannon": "cannon", "grave": "graveyard", "graves": "graveyard", "tombstones": "graveyard",
    "throne": "throne", "pillars": "pillar", "columns": "pillar", "statues": "statue", "fountain": "fountain",
    "well": "well", "chest": "chest", "chests": "chest", "door": "door", "doors": "door", "cave": "cave",
    "forest": "forest", "grass": "grassland", "desert": "desert", "sand": "desert", "swamp": "swamp", "beach": "beach",
    "garden": "garden", "gardens": "garden", "courtyard": "plaza", "square": "plaza", "plaza": "plaza", "harbor": "harbour",
    "dock": "dock", "docks": "dock", "pier": "dock", "wooden": "wood", "stone": "stone", "metal": "metal", "brick": "stone",
    "cobblestone": "stone", "tower": "tower", "wall": "wall", "walls": "wall", "dungeon": "dungeon", "castle": "castle",
    "temple": "temple", "tavern": "tavern", "ruins": "ruins", "rubble": "rubble", "cliff": "cliff", "waterfall": "waterfall",
}


def coerce(raw: dict) -> tuple[dict, list]:
    """Keep only vocabulary values (lower-case, synonyms folded); report what was dropped so the card shows it."""
    out, dropped = {}, []

    def norm(x, k):
        x = re.sub(r"[^a-z0-9]+", "-", str(x).lower()).strip("-")
        return x if x in VOCAB[k] else SYN.get(x, x)

    for k in SINGLE:
        v = norm(raw.get(k, ""), k) if raw.get(k) is not None else ""
        if v in VOCAB[k]:
            out[k] = v
        elif v:
            dropped.append(f"{k}:{v}")
    for k, n in MULTI.items():
        vals = raw.get(k) or []
        vals = [x for x in vals.split(",")] if isinstance(vals, str) else vals  # small models write "a, b" strings
        keep = []
        for v in vals:
            v = norm(v, k)
            (keep if v in VOCAB[k] else dropped).append(v if v in VOCAB[k] else f"{k}:{v}")
        out[k] = list(dict.fromkeys(keep))[:n]
    for k in ("levels", "rooms_est"):
        try:
            out[k] = int(raw[k]) if raw.get(k) not in (None, "") else None
        except (TypeError, ValueError):
            out[k] = None
    out["description"] = str(raw.get("description") or "")[:300]
    return out, dropped


def salvage_json(text: str) -> dict:
    """The model's JSON object, or as much of it as was complete: a small model can loop on a list until the token
    cap cuts it off, so close the open brackets after the last complete value instead of losing every field."""
    start = text.find("{")
    if start < 0:
        return {}
    body = text[start:]
    try:
        return json.loads(body[:body.rindex("}") + 1])
    except (ValueError, json.JSONDecodeError):
        pass
    cut = body
    while cut:
        cut = cut[:max(cut.rfind(","), 0)]
        stack, in_str, esc = [], False, False
        for ch in cut:
            if in_str:
                esc, in_str = (not esc and ch == "\\"), in_str and (esc or ch != '"')
            elif ch == '"':
                in_str = True
            elif ch in "[{":
                stack.append("]" if ch == "[" else "}")
            elif ch in "]}":
                stack.pop()
        try:
            return json.loads(cut + "".join(reversed(stack)))
        except json.JSONDecodeError:
            continue
    return {}


def apply_look(tags: dict, look_words) -> list:
    """The variation's file name says Day, Night, Winter, Flood...: code knows these, so they override any model.
    Returns the fields code set."""
    set_by_code = []
    for w in look_words:
        w = SYN.get(w, w)
        for k in ("time_of_day", "season"):
            if w in VOCAB[k] and tags.get(k) != w:
                tags[k] = w
                set_by_code.append(k)
        if w in VOCAB["weather"] and w not in tags.get("weather", []):
            tags["weather"] = [w, *[x for x in tags.get("weather", []) if x != "clear"]][:MULTI["weather"]]
            set_by_code.append("weather")
    return set_by_code


def selected(select: str):
    recs = V.load_records()
    for pair in select.split(","):
        m, v = pair.split(":")
        r = recs[m]
        yield r, next(x for x in r["variations"] if x["id"] == v)


def code_fields(r, v):
    """What code knows without a model: shared by every arm."""
    vtt = r["vtt"][0] if r["vtt"] else None
    return {"grid": {"cells": r.get("cells"), "drawn": v["gridded"],
                     "cell_px": (vtt or {}).get("grid", {}).get("cell_px") or (round(v["width_px"] / r["cells"][0]) if r.get("cells") else None)},
            "size_px": [v.get("width_px"), v.get("height_px")], "look": v["look"], "opaque_share": v.get("opaque_share"),
            "palette": [p["hex"] for p in v.get("palette", [])],
            "vtt": {k: vtt[k] for k in ("walls", "doors", "lights", "ambient_light", "baked_lighting")} | {"platform": vtt["platform"], "variant": vtt["variant"]} if vtt else None,
            "look_words": [w for w in V.slug(v["look"]).split("-") if w]}


def preview(v):
    from PIL import Image
    return Image.open(V.safe_preview(V.ASSETS, v["preview"])).convert("RGB")


def threads():
    import torch
    torch.set_num_threads(int(os.environ.get("OGM_TORCH_THREADS", "6")))
    return torch


# ---------------------------------------------------------------- A: CLIP (the old maps' model)

CLIP_PROMPTS = {
    "map_type": "a top-down fantasy battle map of a {}",
    "settings": "a {} themed battle map",
    "environments": "a top-down battle map of a {}",
    "interior": "a battle map of an {} area",
    "features": "a battle map with a {}",
    "structures": "a battle map showing a {}",
    "time_of_day": "a battle map at {}",
    "weather": "a battle map with {} weather",
    "season": "a battle map in {}",
    "light_sources": "a battle map lit by {}",
    "moods": "a {} battle map",
    "materials": "a battle map made mostly of {}",
    "style": "a {} map illustration",
    "scale": "a {} scale map",
    "flow": "a map whose paths form a {} layout",
    "genre_fit": "a map for a {} game",
}


def arm_clip(items):
    torch = threads()
    from transformers import CLIPModel, CLIPProcessor
    m = CLIPModel.from_pretrained("openai/clip-vit-large-patch14", local_files_only=True).eval()
    p = CLIPProcessor.from_pretrained("openai/clip-vit-large-patch14", local_files_only=True)
    with torch.no_grad():
        text = {}
        for k, tmpl in CLIP_PROMPTS.items():
            words = [w.replace("-", " ") for w in VOCAB[k]]
            e = m.get_text_features(**p(text=[tmpl.format(w) for w in words], return_tensors="pt", padding=True))
            text[k] = torch.nn.functional.normalize(e, dim=-1)
    for r, v, stats in items:
        im = preview(v)
        w, h = im.size
        views = [im]
        if w > 1.5 * h:  # wide maps: three square tiles keep detail CLIP's 224 px square would squash
            views += [im.crop((int(i * (w - h) / 2), 0, int(i * (w - h) / 2) + h, h)) for i in range(3)]
        with torch.no_grad():
            e = m.get_image_features(**p(images=views, return_tensors="pt"))
            e = torch.nn.functional.normalize(e, dim=-1)
            img = torch.nn.functional.normalize(e.mean(0, keepdim=True), dim=-1)
        raw, scores = {}, {}
        for k in VOCAB:
            if k not in CLIP_PROMPTS:
                continue
            prob = (100 * img @ text[k].T).softmax(-1)[0]
            order = prob.argsort(descending=True).tolist()
            scores[k] = {VOCAB[k][i]: round(float(prob[i]), 3) for i in order[:5]}
            if k in SINGLE:
                raw[k] = VOCAB[k][order[0]]
            else:  # keep values within reach of the best: CLIP has no calibrated "absent"
                top = float(prob[order[0]])
                raw[k] = [VOCAB[k][i] for i in order[:MULTI[k]] if float(prob[i]) >= top * 0.35]
        raw["description"] = (f"{raw['style']} {raw['time_of_day']} {raw['interior']} {raw['map_type']} map, "
                              f"{', '.join(raw['environments'][:2])}; {', '.join(raw['structures'][:4])}.")
        stats["tokens"] = {"input": None, "output": None, "note": f"embedding model: {len(views)} image views x 257 patches"}
        yield raw, {"scores": scores}


# ---------------------------------------------------------------- B: Florence-2 (caption + OCR + detection)

def arm_florence(items):
    torch = threads()
    from transformers import AutoProcessor, Florence2ForConditionalGeneration
    mid = "florence-community/Florence-2-large"
    m = Florence2ForConditionalGeneration.from_pretrained(mid, local_files_only=True, torch_dtype=torch.float32).eval()
    p = AutoProcessor.from_pretrained(mid, local_files_only=True)

    def run(task, im):
        inp = p(text=task, images=im, return_tensors="pt")
        with torch.no_grad():
            ids = m.generate(**inp, max_new_tokens=256, num_beams=3, do_sample=False)
        text = p.batch_decode(ids, skip_special_tokens=False)[0]
        parsed = p.post_process_generation(text, task=task, image_size=im.size)
        return parsed[task], int(inp["input_ids"].shape[1]) + 577, int(ids.shape[1])

    for r, v, stats in items:
        im = preview(v)
        tin = tout = 0
        cap, a, b = run("<MORE_DETAILED_CAPTION>", im); tin += a; tout += b
        ocr, a, b = run("<OCR>", im); tin += a; tout += b
        od, a, b = run("<OD>", im); tin += a; tout += b
        labels = sorted(set(od.get("labels", []))) if isinstance(od, dict) else []
        words = re.findall(r"[a-z]+", (cap + " " + " ".join(labels)).lower())
        hits = [SYN.get(w, w) for w in words]
        raw = {k: [h for h in hits if h in VOCAB[k]] for k in MULTI}
        for k in SINGLE:
            raw[k] = next((h for h in hits if h in VOCAB[k]), None)
        raw["map_type"] = raw["map_type"] or ("ship" if "ship" in hits else "city" if {"city", "town"} & set(hits) else None)
        raw["environments"] = raw["environments"] or (["city"] if raw["map_type"] in ("city", "town") else [])
        raw["interior"] = "interior" if raw["map_type"] in ("ship", "building", "tavern") else "exterior" if raw["map_type"] in ("city", "town") else None
        for k in ("time_of_day", "season", "weather"):  # filenames say Day/Night/Winter/Flood: code reads them
            for w in code_fields(r, v)["look_words"]:
                w = SYN.get(w, w)
                if w in VOCAB[k]:
                    raw[k] = [w] if k in MULTI else w
        raw["description"] = cap
        stats["tokens"] = {"input": tin, "output": tout}
        yield raw, {"caption": cap, "ocr": ocr.strip() if isinstance(ocr, str) else ocr, "od_labels": labels}


# ---------------------------------------------------------------- C: Qwen3-VL-2B (structured JSON)

QWEN_PROMPT = """You tag a top-down tabletop battle map for a game-design search index. Look at the image and answer with ONE JSON object, no prose.
Use only these values (lists may hold several; pick the closest, leave a list empty when nothing fits):
{vocab}
Also give: "levels" (floors shown, integer), "rooms_est" (distinct rooms or areas, integer), "description" (one sentence, at most 40 words: what the place is, its layout and what stands out).
JSON keys: map_type, settings, environments, interior, features, structures, time_of_day, weather, season, light_sources, moods, materials, style, scale, flow, genre_fit, levels, rooms_est, description."""


def arm_qwen(items):
    torch = threads()
    from transformers import AutoTokenizer, Qwen3VLForConditionalGeneration
    from transformers.models.qwen2_vl.image_processing_qwen2_vl import Qwen2VLImageProcessor
    mid = "Qwen/Qwen3-VL-2B-Instruct"
    m = Qwen3VLForConditionalGeneration.from_pretrained(mid, local_files_only=True, torch_dtype=torch.bfloat16).eval()  # bf16: 4.3 GB, fits the heavy slice beside other jobs
    # The bundled processor also builds a video processor that needs torchvision; images need only these two parts.
    ip = Qwen2VLImageProcessor.from_pretrained(mid, local_files_only=True)
    tok = AutoTokenizer.from_pretrained(mid, local_files_only=True)
    prompt = QWEN_PROMPT.format(vocab="\n".join(f"{k}: {', '.join(v)}" for k, v in VOCAB.items()))
    for r, v, stats in items:
        im = preview(v)
        im.thumbnail((1024, 1024))
        px = ip(images=[im], return_tensors="pt")
        n_pad = int(px["image_grid_thw"].prod()) // (ip.merge_size ** 2)
        text = ("<|im_start|>user\n<|vision_start|>" + "<|image_pad|>" * n_pad + "<|vision_end|>" + prompt +
                "<|im_end|>\n<|im_start|>assistant\n")
        inp = tok(text, return_tensors="pt")
        with torch.no_grad():
            ids = m.generate(**inp, pixel_values=px["pixel_values"].to(torch.bfloat16), image_grid_thw=px["image_grid_thw"],
                             max_new_tokens=600, do_sample=False, repetition_penalty=1.05)
        out = tok.batch_decode(ids[:, inp["input_ids"].shape[1]:], skip_special_tokens=True)[0]
        stats["tokens"] = {"input": int(inp["input_ids"].shape[1]), "output": int(ids.shape[1] - inp["input_ids"].shape[1])}
        raw = salvage_json(out)
        yield raw, {"raw_text": out[:8000], "parsed": bool(raw), "truncated": stats["tokens"]["output"] >= 600}


ARMS = {
    "clip": (arm_clip, "openai/clip-vit-large-patch14 (zero-shot, fp32, CPU)",
             [{"name": "CLIP ViT-L/14", "version": "openai/clip-vit-large-patch14", "source": "https://huggingface.co/openai/clip-vit-large-patch14",
               "labels": {"where": "local", "price": "free", "licence": "MIT", "needs_account": "no", "needs_key": "no", "gpu": "none (NUC CPU)", "ai_generated_output": "no (tags only)"}}]),
    "florence": (arm_florence, "florence-community/Florence-2-large (fp32, CPU, beams 3)",
                 [{"name": "Florence-2-large", "version": "florence-community/Florence-2-large", "source": "https://huggingface.co/florence-community/Florence-2-large",
                   "labels": {"where": "local", "price": "free", "licence": "MIT", "needs_account": "no", "needs_key": "no", "gpu": "none (NUC CPU)", "ai_generated_output": "no (tags only)"}}]),
    "qwen": (arm_qwen, "Qwen/Qwen3-VL-2B-Instruct (bf16, CPU, greedy)",
             [{"name": "Qwen3-VL-2B-Instruct", "version": "Qwen/Qwen3-VL-2B-Instruct", "source": "https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct",
               "labels": {"where": "local", "price": "free", "licence": "Apache-2.0", "needs_account": "no", "needs_key": "no", "gpu": "none (NUC CPU)", "ai_generated_output": "no (tags only)"}}]),
}
SHARED_TOOLS = [{"name": "vtt_maps.py (UVTT parse, variation grouping, palette)", "version": "0.1", "source": "scripts/py/maps/vtt_maps.py",
                 "labels": {"where": "local", "price": "free", "licence": "repo", "needs_account": "no", "needs_key": "no", "gpu": "none", "ai_generated_output": "no"}},
                {"name": "transformers + torch", "version": "4.57.6 / 2.14.1+cpu", "source": "https://github.com/huggingface/transformers",
                 "labels": {"where": "local", "price": "free", "licence": "Apache-2.0 / BSD-3-Clause", "needs_account": "no", "needs_key": "no", "gpu": "none", "ai_generated_output": "no"}}]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("arm", choices=ARMS)
    ap.add_argument("--select", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    fn, model, tools = ARMS[a.arm]
    t0 = time.time()
    items = [(r, v, {}) for r, v in selected(a.select)]
    per, tin, tout = [], 0, 0
    last = time.time()
    for (r, v, stats), (raw, extra) in zip(items, fn(items)):
        now = time.time()
        tags, dropped = coerce(raw)
        by_code = apply_look(tags, code_fields(r, v)["look_words"])
        rec = {"map": r["id"], "variation": v["id"], "title": r["title"], "look": v["look"], "preview": v["preview"],
               "arm": a.arm, "tags": tags, "dropped": dropped, "set_by_code": by_code, "code": code_fields(r, v), "evidence": extra,
               "wall_s": round(now - last, 1), "tokens": stats.get("tokens")}
        (out / f"{r['id']}__{v['id']}.tags.json").write_text(json.dumps(rec, indent=1))
        per.append(rec["wall_s"])
        tok = stats.get("tokens") or {}
        tin += tok.get("input") or 0
        tout += tok.get("output") or 0
        print(f"{a.arm} {r['id']}:{v['id']} {rec['wall_s']}s dropped={len(dropped)}", flush=True)
        last = now
    usage = resource.getrusage(resource.RUSAGE_SELF)
    arm = {"arm": a.arm, "model": model, "skills": ["gm-asset-intake", "gm-map-inspiration"], "tools": [*tools, *SHARED_TOOLS],
           "images": len(per), "wall_time_s": round(time.time() - t0, 1), "per_image_s": per, "active_time_s": round(usage.ru_utime + usage.ru_stime, 1),
           "peak_rss_mb": round(usage.ru_maxrss / 1024), "tokens": {"input": tin or "n/a", "output": tout or "n/a", "cached": "n/a"},
           "cost_usd": 0.0, "cost_note": "local CPU; no API, no subscription window", "host": "NUC i7-10710U, 6 threads, ogm-heavy.slice",
           "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    (out / "arm.json").write_text(json.dumps(arm, indent=1))
    print(f"exit=0 arm {a.arm}", flush=True)


if __name__ == "__main__":
    main()
