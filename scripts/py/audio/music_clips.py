"""A listenable clip for music cards that analyze.py never reaches (#2000), and for every sound and voice line (#3443).

usage: python3 -I music_clips.py --only PACK_GLOB [--only ...] [--kind music|sfx|voice ...] [--packs DIR] [--dry-run]
       [--no-validate]   (--kind defaults to all three)
       (validation needs `pnpm --filter @ogm/contracts build`)
reads  packs/<id>/pack.json, collection.card.json and cards/**/*.card.json, and each card's primary source file
writes a 10-second ogg clip under (private/)previews/ and the card's previews.clip; prints one JSON line per pack.

analyze.py cuts clips only for sources whose rights allow model input (`vision-input`), because it runs CLAP on the same
pass. Pixabay's curated playlists (in-game only) and Humble's music (its publishers forbid AI use) therefore never got a
clip, and an agent or Kevin choosing a song from search had nothing to play. This cuts one with ffmpeg alone: no model
hears the track, so no rights are widened. The clip is the loudest 10-second stretch by ffmpeg's momentary loudness (the
quiet intro is rarely what a search hit is chosen for), written under the same rights-derived bucket analyze.py uses.
The catalogue plays this clip when browsing, never the original (#3443), so every audio card needs one: sfx and voice
lines shorter than the clip are re-encoded whole. Cards that already carry a clip, reviewed cards and locked cards are
left alone; a card changed while its clip was being
cut keeps the change and is retried on the next run. Standard library only.
"""
import argparse, fnmatch, hashlib, json, math, os, re, subprocess, sys
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import audio_rights
from preview_paths import safe_preview

REPO = HERE.parents[2]
ROOT = Path(os.environ.get("OGM_ASSETS_ROOT", REPO / "assets-local"))
VALIDATOR = REPO / "packages/contracts/bin/validate-cards.mjs"
TOOL = "music_clips@0.1"
CLIP_S = 10.0  # the length analyze.py gives a music clip (tag_previews.preview_bounds max_s)
LOUDNESS = re.compile(r"\bt:\s*([0-9.]+)\s.*?\bM:\s*(-?[0-9.]+|-?inf|nan)")


def derivative_key(prefix: str, source_hash: str, kind: str, extension: str, **parameters) -> str:
    """Same key as tag_previews.derivative_key (which needs numpy): a clip cut later by analyze.py lands beside it."""
    payload = json.dumps({"source": source_hash, "kind": kind, **parameters}, sort_keys=True, separators=(",", ":"))
    digest = hashlib.sha256(payload.encode()).hexdigest()
    return f"{prefix}/{digest[:2]}/{digest[:16]}-{kind}.{extension}"


def loudness_curve(path: Path, run=subprocess.run) -> list[float]:
    """Momentary loudness (LUFS) averaged per second, from ffmpeg's ebur128 filter."""
    result = run(["ffmpeg", "-nostdin", "-hide_banner", "-nostats", "-i", str(path), "-vn", "-af", "ebur128", "-f", "null", "-"],
                 capture_output=True, text=True, errors="replace")  # tags can be Latin-1
    if result.returncode != 0:
        tail = " / ".join(result.stderr.strip().splitlines()[-3:]) or "no error output"
        raise RuntimeError(f"ffmpeg could not measure {path.name}: {tail}")
    seconds: dict[int, list[float]] = {}
    for t, m in LOUDNESS.findall(result.stderr):
        value = float(m) if m not in ("nan", "inf", "-inf") else -120.0
        seconds.setdefault(int(float(t) - 1e-9), []).append(max(value, -120.0))
    return [sum(v) / len(v) for _, v in sorted(seconds.items())]


def clip_bounds(curve: list[float], duration_s: float, max_s: float = CLIP_S) -> tuple[float, float]:
    """(start, length): the loudest whole-second window of up to max_s seconds."""
    length = min(max_s, max(0.0, duration_s))
    window = max(1, int(math.ceil(length)))
    if length <= 0 or len(curve) <= window:
        return 0.0, round(length, 3)
    sums = [sum(curve[i:i + window]) for i in range(len(curve) - window + 1)]
    start = float(sums.index(max(sums)))
    return round(min(start, max(0.0, duration_s - length)), 3), round(length, 3)


def cut(source: Path, out: Path, start_s: float, length_s: float, run=subprocess.run):
    """Same cut as tag_previews.make_clip: short fades, ogg vorbis q4, staged then renamed."""
    fade = min(0.12, length_s / 4)
    staged = out.with_suffix(".part.ogg")
    result = run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-ss", f"{start_s:.3f}", "-t", f"{length_s:.3f}", "-i", str(source),
                  "-vn", "-af", f"afade=t=in:st=0:d={fade:.3f},afade=t=out:st={max(0.0, length_s - fade):.3f}:d={fade:.3f}",
                  "-c:a", "libvorbis", "-q:a", "4", str(staged)], capture_output=True, text=True, errors="replace")
    if result.returncode != 0:
        staged.unlink(missing_ok=True)
        tail = " / ".join(result.stderr.strip().splitlines()[-3:]) or "no error output"
        raise RuntimeError(f"ffmpeg could not cut {source.name}: {tail}")
    staged.replace(out)


AUDIO_KINDS = ("music", "sfx", "voice")


def clippable(card: dict, kinds=("music",)) -> bool:
    return card.get("kind") == "audio" and str(card.get("subkind", "")).split("/")[0] in kinds


def wants_clip(card: dict, kinds=("music",)) -> bool:
    provenance = card.get("provenance") or {}
    locked = any(isinstance(provenance.get(k), dict) and provenance[k].get("locked") for k in ("*", "previews", "previews.clip"))
    return (clippable(card, kinds) and not (card.get("previews") or {}).get("clip") and card.get("status") != "reviewed"
            and not locked)


def primary_source(card: dict) -> str | None:
    files = (card.get("source") or {}).get("files") or []
    primary = [f for f in files if f.get("role") == "primary"] or files
    return primary[0].get("path") if primary and isinstance(primary[0].get("path"), str) else None


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as r:
        for block in iter(lambda: r.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def clip_pack(pack: Path, root: Path, dry_run=False, now=None, measure=loudness_curve, cutter=cut, kinds=("music",)):
    """Clip every eligible card of one pack. Returns (summary, [(card path, original text, new card)])."""
    now = now or datetime.now().astimezone().isoformat(timespec="seconds")
    manifest = json.loads((pack / "pack.json").read_text())
    extracted = audio_rights.extracted_root(pack, manifest["current"])
    rights = audio_rights.collection_rights(pack)
    summary = {"pack": pack.name, "clipped": 0, "have_clip": 0, "skipped": 0, "failed": []}
    updates = []
    for path in sorted((pack / "cards").rglob("*.card.json")):
        if path.is_symlink():
            raise ValueError(f"card symlink is not allowed: {path}")
        text = path.read_text()
        card = json.loads(text)
        if not clippable(card, kinds):
            continue
        if (card.get("previews") or {}).get("clip"):
            summary["have_clip"] += 1
            continue
        rel = primary_source(card)
        if not wants_clip(card, kinds) or rel is None:
            summary["skipped"] += 1
            continue
        source = extracted / rel
        try:
            if source.resolve() != source or not source.is_relative_to(extracted) or not source.is_file():
                raise ValueError(f"missing or aliased source {rel}")
            digest = sha256(source)
            recorded = ((card.get("source") or {}).get("content_hash") or "").removeprefix("sha256:")
            if recorded and recorded != digest:
                raise ValueError(f"source changed since carding: {rel}")
            _, prefix = audio_rights.source_policy(rights, [card])
            duration = float((card.get("audio") or {}).get("duration_s") or 0)
            if dry_run:
                summary["clipped"] += 1
                continue
            curve = measure(source)
            start, length = clip_bounds(curve, duration or float(len(curve)))  # an unmeasured card: the curve's length
            if length <= 0:
                raise ValueError(f"no audio in {rel}")
            key = derivative_key(prefix, digest, "clip", "ogg", start_s=start, duration_s=length)
            cutter(source, safe_preview(root, key, create=True), start, length)
        except (OSError, RuntimeError, ValueError) as error:
            summary["failed"].append(f"{path.relative_to(pack).as_posix()}: {error}"[:300])
            continue
        card.setdefault("previews", {})["clip"] = key
        card.setdefault("provenance", {})["previews.clip"] = {
            "by": "code", "tool": TOOL, "at": now, "input": f"ffmpeg ebur128 momentary loudness: loudest {length:g} s from {start:g} s"}
        updates.append((path, text, card))
        summary["clipped"] += 1
    return summary, updates


def promote(updates, validate=True) -> int:
    """Validate every staged card, then write the ones nobody changed meanwhile. Returns how many were written."""
    staged = []
    for path, _, card in updates:
        part = path.with_name(path.name + ".part")
        part.write_text(json.dumps(card, indent=1) + "\n")
        staged.append(part)
    if validate and staged:
        try:
            r = subprocess.run(["node", str(VALIDATOR), "--paths-stdin"], input=json.dumps([str(p) for p in staged]),
                               capture_output=True, text=True)
            failure = (r.stdout + r.stderr)[-3000:] if r.returncode else None
        except OSError as error:
            failure = f"cannot run the card validator: {error}"
        if failure:
            for part in staged:
                part.unlink(missing_ok=True)
            raise RuntimeError(failure)
    written = 0
    for (path, text, _), part in zip(updates, staged):
        if path.read_text() != text:
            part.unlink()  # changed while we cut: that change wins, the clip is picked up next run
        else:
            part.replace(path)
            written += 1
    return written


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--packs", type=Path, default=ROOT / "packs")
    ap.add_argument("--only", action="append", required=True, help="pack id glob; repeat for several")
    ap.add_argument("--kind", action="append", choices=AUDIO_KINDS, help="audio subkind family; default: all")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--no-validate", action="store_true")
    a = ap.parse_args()
    if a.packs.is_symlink():
        raise SystemExit("packs directory symlinks are not allowed")
    failed = False
    for pack in sorted(p for p in a.packs.iterdir() if p.is_dir() and any(fnmatch.fnmatch(p.name, g) for g in a.only)):
        if not (pack / "pack.json").is_file() or not (pack / "cards").is_dir():
            continue
        summary, updates = clip_pack(pack, ROOT, dry_run=a.dry_run, kinds=tuple(a.kind or AUDIO_KINDS))
        if not a.dry_run:
            summary["written"] = promote(updates, validate=not a.no_validate)
        failed |= bool(summary["failed"])
        print(json.dumps(summary), flush=True)
    raise SystemExit(1 if failed else 0)


if __name__ == "__main__":
    main()
