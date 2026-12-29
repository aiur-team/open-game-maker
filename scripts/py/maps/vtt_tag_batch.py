"""Resumable local VTT map tagging: one inference per layout, one search card per variation.

Run after vtt_library.py scan and build. OGM_ASSETS_ROOT selects the private library.
Run gm maps index after tagging to publish the new cards to search.
A checkpoint belongs to the picture that was looked at, so regrouping or renaming a place never repeats an inference.
To tag on another machine: --jobs writes the open pictures, vtt_tag_jobs.py answers them, --answers imports those.
"""
import argparse
import fcntl
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vtt_maps as V
import vtt_tag_arms as A
from vtt_tag_cards import atomic_json, card_path, check_card_access, drop_orphan_cards, grant_allows, invalidate_stale_cards, model_rights, publish_cards

TAG_VERSION = 2
QWEN_MODEL = "Qwen/Qwen3-VL-2B-Instruct"
CLIP_MODEL = "openai/clip-vit-large-patch14"


def groups(records, selection=None):
    """(record, looked-at variation, all variations). The plainest variation is looked at unless another already was."""
    seen = set()
    for record in records.values():
        members = record["variations"]
        for variation in members:
            for key in (record["id"], variation["id"]):
                if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", key):
                    raise ValueError(f"invalid map or variation id: {key}")
            pair = f"{record['id']}:{variation['id']}"
            if pair in seen:
                raise ValueError(f"duplicate map variation id: {pair}")
            seen.add(pair)
        chosen = [v for v in members if not selection or f"{record['id']}:{v['id']}" in selection]
        if chosen:
            looked_at = [v for v in chosen if complete_checkpoint(v)]
            yield record, (looked_at or chosen)[0], members
    if selection and selection - seen:
        raise ValueError(f"unknown map variations: {sorted(selection - seen)}")


def complete_checkpoint(variation):
    try:
        return json.loads(checkpoint(variation).read_text()).get("status") == "complete"
    except (OSError, ValueError, AttributeError):
        return False


def checked_path(path):
    resolved = V.COLL.resolve() / path.relative_to(V.COLL)
    if path.resolve() != resolved or not resolved.is_relative_to(V.COLL.resolve()):
        raise ValueError(f"map path aliases another file: {path.name}")
    return path


def verify_group(record, canonical, members):
    """Before vision input, check collection and per-image cards and that every preview belongs to its measured image."""
    check_card_access(V.COLL.parent / "cards" / f"{record['id']}.card.json")
    for variation in members:
        check_card_access(card_path(record, variation))
        path = V.safe_preview(V.ASSETS, variation["preview"])
        if (not re.fullmatch(r"[a-f0-9]{64}", variation.get("sha256", ""))
                or not variation["preview"].startswith("private/previews/") or not path.is_file()
                or not path.name.startswith(variation["sha256"][:16] + "-")):
            raise ValueError(f"missing private preview: {record['id']}:{variation['id']}")
    return {"source_sha256": canonical["sha256"],
            "preview_sha256": V.sha256(V.safe_preview(V.ASSETS, canonical["preview"]))}


def checkpoint(variation):
    digest = variation["sha256"]
    return checked_path(V.COLL / "tags" / digest[:2] / f"{digest[:16]}.tags.json")


def cached_result(path, identity):
    try:
        result = json.loads(path.read_text())
        if result["version"] != TAG_VERSION or result["input"] != identity:
            return None
        if (result["status"], result["tagger"], result["model"]) not in (
                ("complete", "qwen", QWEN_MODEL), ("fallback", "clip-fallback", CLIP_MODEL)):
            return None
        if (result["record"] != path.relative_to(V.COLL).as_posix() or not isinstance(result["at"], str)):
            return None
        if A.complete_tags(result["tags"], result["empty_reasons"]):
            return result
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return None


def normalize_fallback(raw):
    tags, dropped = A.coerce(raw)
    reasons = {}
    for key in [*A.VOCAB, "levels", "rooms_est", "description"]:
        value = tags.setdefault(key, None)
        if value is None or value == [] or value == "":
            reasons[key] = "CLIP fallback has no reliable value for this field"
    return tags, reasons, dropped


def make_result(group, identity, raw, evidence, stats, fallback=False):
    record, canonical, _ = group
    if fallback:
        tags, reasons, dropped = normalize_fallback(raw)
    elif evidence.get("status") == "complete":
        tags, reasons, dropped = raw.copy(), evidence["empty_reasons"].copy(), evidence.get("dropped", [])
    else:
        return None
    if not A.complete_tags(tags, reasons):
        return None
    path = checkpoint(canonical)
    return {"version": TAG_VERSION, "status": "fallback" if fallback else "complete",
            "tagger": "clip-fallback" if fallback else "qwen", "model": CLIP_MODEL if fallback else QWEN_MODEL,
            "map": record["id"], "variation": canonical["id"], "look": canonical["look"],
            "record": path.relative_to(V.COLL).as_posix(), "at": datetime.now(timezone.utc).isoformat(),
            "input": identity, "tags": tags, "empty_reasons": reasons, "dropped": dropped,
            "code": A.code_fields(record, canonical),
            "evidence": evidence, "tokens": stats.get("tokens")}


def save_result(group, result):
    record, canonical, members = group
    atomic_json(checkpoint(canonical), result)
    publish_cards(record, members, result)


def infer(pending, identities, arm, fallback=False):
    """Save a result as soon as it validates so a restart does not rerun completed looks."""
    items = [(r, v, {}) for r, v, _ in pending]
    complete = set()
    outputs = iter(arm(items))
    for group, item in zip(pending, items, strict=True):
        try:
            raw, evidence = next(outputs)
        except (ImportError, OSError, RuntimeError, StopIteration, A.QwenTagError) as error:
            print(f"{'CLIP' if fallback else 'Qwen'} batch interrupted: {error}", file=sys.stderr, flush=True)
            break
        key = (item[0]["id"], item[1]["id"])
        result = make_result(group, identities[key], raw, evidence, item[2], fallback)
        if result is None:
            print(f"failed {key}: {evidence.get('error', 'invalid tags')}", file=sys.stderr, flush=True)
            continue
        save_result(group, result)
        complete.add(key)
        print(f"{result['status']} {key[0]}:{key[1]} ({len(group[2])} images)", flush=True)
    return complete


def write_jobs(path):
    """The pictures that still need a look, for vtt_tag_jobs.py on a machine with a GPU."""
    check_collection()
    jobs = []
    for record, canonical, members in groups(V.load_records()):
        identity = verify_group(record, canonical, members)
        cached = cached_result(checkpoint(canonical), identity)
        if not cached or cached["status"] != "complete":
            jobs.append({"key": identity["preview_sha256"], "preview": Path(canonical["preview"]).name,
                         "title": A.title_of(record, canonical),
                         "path": str(V.safe_preview(V.ASSETS, canonical["preview"]))})
    path.write_text("".join(json.dumps(job) + "\n" for job in jobs))
    return {"jobs": len(jobs)}


def answers_arm(path):
    """An arm that replays answers made elsewhere by the same model, matched by the bytes of the preview."""
    answers = {answer["key"]: answer for line in path.read_text().splitlines() if (answer := json.loads(line))}

    def arm(items):
        for _, variation, stats in items:
            answer = answers.get(V.sha256(V.safe_preview(V.ASSETS, variation["preview"])))
            if not answer:
                yield {}, {"status": "failed", "error": "no answer yet"}
                continue
            evidence = answer["evidence"]
            stats["tokens"] = {name: sum(a[name] for a in evidence["attempts"]) for name in ("input", "output")}
            yield answer["tags"], evidence
    return arm


def check_collection():
    collection = V.COLL.parent / "collection.card.json"
    if (V.COLL.resolve() != V.ASSETS.resolve() / "inspiration" / V.COLL_SLUG / V.VERSION
            or collection.is_symlink()):
        raise ValueError("symlinked map collection")
    card = json.loads(collection.read_text())
    if (card.get("id") != V.COLL_ID or card.get("status") in ("rejected", "quarantined") or model_rights(card)
            or not grant_allows(card.get("rights"))):
        raise ValueError("map collection does not permit local vision processing")
    for path in checked_path(V.COLL / "records").glob("*.map.json"):
        checked_path(path)


def batch(selection=None, fallback=True, qwen=None, clip=None):
    check_collection()
    records = V.load_records()
    planned = list(groups(records, selection))
    drop_orphan_cards(records.values())
    identities, pending, completed, fallback_cached = {}, [], set(), {}
    for group in planned:
        record, canonical, members = group
        key = (record["id"], canonical["id"])
        try:
            identity = verify_group(*group)
        except (OSError, ValueError, KeyError, TypeError) as error:
            print(f"blocked {key[0]}:{key[1]}: {error}", file=sys.stderr, flush=True)
            invalidate_stale_cards(record, members)
            continue
        identities[key] = identity
        cached = cached_result(checkpoint(canonical), identity)
        if cached and cached["status"] == "complete":
            publish_cards(record, members, cached)
            completed.add(key)
        else:
            if not cached:
                invalidate_stale_cards(record, members)
            pending.append(group)
            if cached:
                fallback_cached[key] = (group, cached)
    if pending:
        completed |= infer(pending, identities, qwen or A.arm_qwen)
    remaining = [group for group in pending if (group[0]["id"], group[1]["id"]) not in completed]
    fallbacks = set()
    if remaining and fallback:
        for group, cached in fallback_cached.values():
            key = (group[0]["id"], group[1]["id"])
            if key not in completed:
                publish_cards(group[0], group[2], cached)
                fallbacks.add(key)
        missing = [group for group in remaining if (group[0]["id"], group[1]["id"]) not in fallbacks]
        if missing:
            fallbacks |= infer(missing, identities, clip or A.arm_clip, True)
    return {"looks": len(planned), "images": sum(len(group[2]) for group in planned),
            "complete": len(completed), "fallback": len(fallbacks),
            "failed": len(planned) - len(completed) - len(fallbacks)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--select", help="Comma-separated map:variation pairs (all looks by default)")
    parser.add_argument("--device", choices=("cpu", "cuda"), default=os.environ.get("OGM_MAP_TAG_DEVICE", "cpu"))
    parser.add_argument("--jobs", type=Path, help="Only write the open pictures to this job list")
    parser.add_argument("--answers", type=Path, help="Import answers of vtt_tag_jobs.py instead of running the model")
    parser.add_argument("--no-fallback", action="store_true", help="Skip CLIP if Qwen cannot complete a look")
    args = parser.parse_args()
    os.environ["OGM_MAP_TAG_DEVICE"] = args.device
    lock_path = checked_path(V.COLL / ".tag-batch.lock")
    with lock_path.open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if args.jobs:
            print(json.dumps(write_jobs(args.jobs)), flush=True)
            return 0
        result = batch(set(args.select.split(",")) if args.select else None, not (args.no_fallback or args.answers),
                       qwen=answers_arm(args.answers) if args.answers else None)
    print(json.dumps(result), flush=True)
    return 1 if result["failed"] or result["fallback"] else 0


if __name__ == "__main__":
    sys.exit(main())
