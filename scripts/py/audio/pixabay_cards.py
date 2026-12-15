"""One card per track for the Pixabay music pack, from names and ffprobe alone, so catalogue search finds a song (#1828).

usage: python3 -I pixabay_cards.py [--packs DIR] [--no-validate]   (validation needs `pnpm --filter @ogm/contracts build`)
reads  packs/<id>/pack.json, collection.card.json and <current>/extracted/<playlist>/<uploader>-<song>-<id>.mp3
writes packs/<id>/cards/<playlist>/<file>.card.json (status `measured`) for every track without a card, and the
collection card's audio counts.

Pixabay names every download `<uploader>-<song-slug>-<pixabay id>` and the pack keeps its 20 mood playlists as folders,
so the title, the artist and the mood words are already on disk (asset-searchability §1). The card id is the one
build_audio_cards.py gives the same file, so a later CLAP pass overwrites these cards instead of adding a second set;
an existing card (tagged by that pass) is never touched. Standard library only: ffprobe and ffmpeg do the measuring.
"""
import argparse, hashlib, json, os, re, subprocess, sys
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import audio_rights
import name_tags

REPO = HERE.parents[2]
ROOT = Path(os.environ.get("OGM_ASSETS_ROOT", REPO / "assets-local"))
VALIDATOR = REPO / "packages/contracts/bin/validate-cards.mjs"
PACK = "pixabay-music-curated"
VOCAB = "2026-10-27"
TOOL = "pixabay_cards@0.1"
AUDIO_EXT = [".ogg", ".wav", ".flac", ".aiff", ".aif", ".mp3", ".m4a"]  # preference order, as analyze.py picks a format


def kebab(s):
    """Same as build_audio_cards.kebab, so both scripts name a file's card identically."""
    s = re.sub(r"([a-z0-9])([A-Z])", r"\1-\2", s)
    return re.sub(r"[^a-z0-9/]+", "-", s.lower()).strip("-").replace("/-", "/").replace("-/", "/")


def split_name(stem):
    """`audiocoffee-cosmic-space-138116` -> ("audiocoffee", ["cosmic", "space"]). Uploader names carry no dash, but may
    carry an underscore (`the_mountain`), so only the first dash ends the uploader."""
    stem = re.sub(r"-\d{3,}$", "", stem)
    uploader, dash, song = stem.partition("-")
    words = [w for w in re.split(r"[-_\s]+", song) if w]
    return (uploader, words) if dash and uploader and words else (None, [w for w in re.split(r"[-_\s]+", stem) if w])


def playlist_words(folder):
    """`zen-meditation-23032217` -> ["zen", "meditation"]: the playlist name minus its Pixabay id."""
    return [w for w in re.split(r"[-_\s]+", folder) if w and not w.isdigit()]


def measure(path: Path, *, local_only: bool = False) -> dict:
    """The C3 audio block's required facts: duration, rate and channels from ffprobe, the peak from ffmpeg."""
    protocols = ["-protocol_whitelist", "file,pipe"] if local_only else []
    timeout = 90 if local_only else None
    probe = json.loads(subprocess.run(
        ["ffprobe", "-v", "error", *protocols, "-select_streams", "a:0", "-show_entries",
         "stream=sample_rate,channels:format=duration", "-of", "json", str(path)],
        capture_output=True, text=True, check=True, timeout=timeout).stdout)
    stream = probe["streams"][0]
    detect = subprocess.run(
        ["ffmpeg", "-hide_banner", "-nostats", *protocols, "-i", str(path), "-af", "volumedetect", "-f", "null", "-"],
        capture_output=True, encoding="utf-8", errors="replace", check=True, timeout=timeout).stderr
    peak = re.search(r"max_volume:\s*(-?[\d.]+|-inf) dB", detect)
    return {"duration_s": round(float(probe["format"]["duration"]), 3), "sample_rate": int(stream["sample_rate"]),
            "channels": int(stream["channels"]), "peak_dbfs": -120.0 if not peak or peak.group(1) == "-inf" else float(peak.group(1))}


def tracks(extracted: Path) -> list[Path]:
    """One file per track: the preferred format when a song ships in several."""
    seen = {}
    for f in sorted(extracted.rglob("*")):
        if f.suffix.lower() in AUDIO_EXT and f.is_file() and not f.is_symlink() and not f.name.startswith("._"):
            key = f.with_suffix("").relative_to(extracted).as_posix().lower()
            rank = AUDIO_EXT.index(f.suffix.lower())
            if key not in seen or rank < seen[key][0]:
                seen[key] = (rank, f)
    return sorted(f for _, f in seen.values())


def sha256(f: Path) -> str:
    h = hashlib.sha256()
    with open(f, "rb") as r:
        for block in iter(lambda: r.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def duration_text(dur):
    return f"{int(dur // 60)}:{int(dur % 60):02d}" if dur >= 60 else f"{dur:.0f} s"


def track_card(rel: str, f: Path, collection: str, version: str, facts: dict, now: str) -> dict:
    path = Path(rel)
    uploader, song = split_name(path.stem)
    moods = playlist_words(path.parent.name) if path.parent.name else []
    title = " ".join(song).capitalize()[:120] or path.stem
    subkind = "music/stinger" if facts["duration_s"] < 15 else "music/track"
    audio = dict(facts)
    audio["search_notes"] = " · ".join(x for x in [" ".join([*moods, "track"]), uploader and f"by {uploader}",
                                                    duration_text(facts["duration_s"])] if x)[:120]
    if uploader:
        audio["vendor"] = {"composer": uploader[:80]}
    describe = {"description": f"{title}{' by ' + uploader if uploader else ''}, from the {' '.join(moods) or 'Pixabay'} playlist "
                               f"({duration_text(facts['duration_s'])}).", "objects": [], "roles": ["music-bed"]}
    keywords = name_tags.search_terms({}, [*song, *moods, *([uploader] if uploader else [])])
    if keywords:
        describe["keywords"] = keywords
    by_name = {"by": "filename", "tool": TOOL, "at": now, "input": "Pixabay file name <uploader>-<song>-<id> and playlist folder"}
    digest = "sha256:" + sha256(f)
    return {"schema": "ogm.asset-card/1.0", "vocab": VOCAB, "id": f"t1:{PACK}/{kebab(path.with_suffix('').as_posix())}@{version}",
            "card_type": "asset", "status": "measured", "title": title, "kind": "audio", "subkind": subkind, "collection": collection,
            "source": {"files": [{"path": rel, "sha256": digest, "bytes": f.stat().st_size, "format": f.suffix.lstrip(".").lower(),
                                  "role": "primary"}], "content_hash": digest},
            "describe": describe, "audio": audio,
            "provenance": {"*": by_name, "audio": {"by": "code", "tool": TOOL, "at": now, "input": "ffprobe stream facts + ffmpeg volumedetect peak"},
                           **({"audio.vendor": by_name} if uploader else {})}}


def card_pack(packs: Path, measure_fn=None, now: str | None = None) -> list[tuple[Path, dict]]:
    """Cards for every uncarded track, not yet written: (path, card)."""
    now = now or datetime.now().astimezone().isoformat(timespec="seconds")
    root = packs / PACK
    extracted = audio_rights.extracted_root(root, json.loads((root / "pack.json").read_text())["current"])
    collection = json.loads((root / "collection.card.json").read_text())["id"]
    version = collection.rsplit("@", 1)[1]  # the version build_audio_cards.py puts in the same card's id
    carded = audio_rights.source_cards(root, extracted)
    out = []
    for f in tracks(extracted):
        rel = f.relative_to(extracted).as_posix()
        if audio_rights.cards_for_stem(carded, rel):
            continue
        card = track_card(rel, f, collection, version, (measure_fn or measure)(f), now)
        out.append((root / "cards" / (card["id"].split("/", 1)[1].rsplit("@", 1)[0] + ".card.json"), card))
    return out


def audio_counts(cards: list[dict]) -> dict:
    counts = {}
    for card in cards:
        if card.get("kind") == "audio":
            counts["audio"] = counts.get("audio", 0) + 1
            key = f"audio/{card['subkind']}"
            counts[key] = counts.get(key, 0) + 1
    return counts


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--packs", type=Path, default=ROOT / "packs")
    ap.add_argument("--no-validate", action="store_true")
    a = ap.parse_args()
    written = card_pack(a.packs)
    root = a.packs / PACK
    staged = []
    for out, card in written:
        out.parent.mkdir(parents=True, exist_ok=True)
        part = out.with_name(out.name + ".part")
        part.write_text(json.dumps(card, indent=1) + "\n")
        staged.append((part, out))
    existing = [json.loads(p.read_text()) for p in sorted((root / "cards").rglob("*.card.json"))] if (root / "cards").is_dir() else []
    cc = json.loads((root / "collection.card.json").read_text())
    info = cc.setdefault("collection_info", {})
    info["counts"] = {**{k: v for k, v in info.get("counts", {}).items() if not k.startswith("audio")},
                      **dict(sorted(audio_counts(existing + [card for _, card in written]).items()))}
    cc_part = root / "collection.card.json.part"
    cc_part.write_text(json.dumps(cc, indent=2) + "\n")
    staged.append((cc_part, root / "collection.card.json"))
    if not a.no_validate:
        try:
            r = subprocess.run(["node", str(VALIDATOR), "--paths-stdin"], input=json.dumps([str(p) for p, _ in staged]),
                               capture_output=True, text=True)
            failure = (r.stdout + r.stderr)[-3000:] if r.returncode else None
        except OSError as error:
            failure = f"cannot run the card validator: {error}"
        if failure:
            for part, _ in staged:
                part.unlink(missing_ok=True)
            print(failure, file=sys.stderr)
            raise SystemExit(1)
    for part, out in staged:
        if out.name.endswith(".card.json") and out.name != "collection.card.json" and out.exists():
            part.unlink()  # a CLAP pass wrote this track's card while we measured: its card wins
        else:
            part.replace(out)
    print(json.dumps({"pack": PACK, "cards": len(written), "counts": info["counts"]}))


if __name__ == "__main__":
    main()
