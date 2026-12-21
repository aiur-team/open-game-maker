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

from vtt_tag_fields import VOCAB, MULTI, SINGLE, SYN, coerce
from vtt_qwen import QwenTagger, QwenTagError, complete_tags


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
    cells = r.get("cells")
    cols = cells[0] if cells else None
    width = v.get("width_px")
    cell_px = round(width / cols) if isinstance(cols, int) and cols > 0 and isinstance(width, int) else None
    return {"grid": {"cells": r.get("cells"), "drawn": v["gridded"],
                     "cell_px": (vtt or {}).get("grid", {}).get("cell_px") or cell_px},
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

def arm_qwen(items):
    tagger = QwenTagger(threads())
    for r, v, stats in items:
        im = preview(v)
        tags, evidence = tagger.tag(im)
        stats["tokens"] = {name: sum(a[name] for a in evidence["attempts"]) for name in ("input", "output")}
        yield tags, evidence


ARMS = {
    "clip": (arm_clip, "openai/clip-vit-large-patch14 (zero-shot, fp32, CPU)",
             [{"name": "CLIP ViT-L/14", "version": "openai/clip-vit-large-patch14", "source": "https://huggingface.co/openai/clip-vit-large-patch14",
               "labels": {"where": "local", "price": "free", "licence": "MIT", "needs_account": "no", "needs_key": "no", "gpu": "none (NUC CPU)", "ai_generated_output": "no (tags only)"}}]),
    "florence": (arm_florence, "florence-community/Florence-2-large (fp32, CPU, beams 3)",
                 [{"name": "Florence-2-large", "version": "florence-community/Florence-2-large", "source": "https://huggingface.co/florence-community/Florence-2-large",
                   "labels": {"where": "local", "price": "free", "licence": "MIT", "needs_account": "no", "needs_key": "no", "gpu": "none (NUC CPU)", "ai_generated_output": "no (tags only)"}}]),
    "qwen": (arm_qwen, "Qwen/Qwen3-VL-2B-Instruct (bf16, local, validated JSON)",
             [{"name": "Qwen3-VL-2B-Instruct", "version": "Qwen/Qwen3-VL-2B-Instruct", "source": "https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct",
               "labels": {"where": "local", "price": "free", "licence": "Apache-2.0", "needs_account": "no", "needs_key": "no", "gpu": "optional CUDA", "ai_generated_output": "no (tags only)"}}]),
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
    per, failed_per, tin, tout = [], [], 0, 0
    last = time.time()
    failed = 0
    for (r, v, stats), (raw, extra) in zip(items, fn(items)):
        now = time.time()
        basename = f"{r['id']}__{v['id']}"
        dest = out / f"{basename}.tags.json"
        failure = out / f"{basename}.failed.json"
        tok = stats.get("tokens") or {}
        tin += tok.get("input") or 0
        tout += tok.get("output") or 0
        if a.arm == "qwen" and extra["status"] != "complete":
            if dest.exists():
                dest.replace(out / f"{basename}.previous.json")
            staged = failure.with_suffix(".json.part")
            staged.write_text(json.dumps(extra, indent=1))
            staged.replace(failure)
            failed += 1
            failed_per.append(round(now - last, 1))
            print(f"qwen {basename} failed: {extra['error']}", flush=True)
            last = now
            continue
        tags, dropped = (raw, extra["dropped"]) if a.arm == "qwen" else coerce(raw)
        by_code = apply_look(tags, code_fields(r, v)["look_words"])
        if a.arm == "qwen":
            for field in by_code:
                extra["empty_reasons"].pop(field, None)
            if not complete_tags(tags, extra["empty_reasons"]):
                raise QwenTagError("inconsistent tags after filename look override")
        rec = {"map": r["id"], "variation": v["id"], "title": r["title"], "look": v["look"], "preview": v["preview"],
               "arm": a.arm, "tags": tags, "dropped": dropped, "set_by_code": by_code, "code": code_fields(r, v), "evidence": extra,
               "wall_s": round(now - last, 1), "tokens": stats.get("tokens")}
        staged = dest.with_suffix(".json.part")
        staged.write_text(json.dumps(rec, indent=1))
        staged.replace(dest)
        failure.unlink(missing_ok=True)
        per.append(rec["wall_s"])
        print(f"{a.arm} {r['id']}:{v['id']} {rec['wall_s']}s dropped={len(dropped)}", flush=True)
        last = now
    usage = resource.getrusage(resource.RUSAGE_SELF)
    arm = {"arm": a.arm, "model": model, "skills": ["gm-asset-intake", "gm-map-inspiration"], "tools": [*tools, *SHARED_TOOLS],
           "images": len(per), "failed": failed, "wall_time_s": round(time.time() - t0, 1), "per_image_s": per, "failed_per_image_s": failed_per, "active_time_s": round(usage.ru_utime + usage.ru_stime, 1),
           "peak_rss_mb": round(usage.ru_maxrss / 1024), "tokens": {"input": tin or "n/a", "output": tout or "n/a", "cached": "n/a"},
           "cost_usd": 0.0, "cost_note": "local model; no API, no subscription window",
           "host": f"local {os.environ.get('OGM_MAP_TAG_DEVICE', 'cpu') if a.arm == 'qwen' else 'cpu'}",
           "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    (out / "arm.json").write_text(json.dumps(arm, indent=1))
    print(f"exit={int(bool(failed))} arm {a.arm}", flush=True)
    return int(bool(failed))


if __name__ == "__main__":
    sys.exit(main())
