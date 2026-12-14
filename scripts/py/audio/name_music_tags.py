"""Moods, genre, game_fit and instruments for measured music cards, from names alone (#2138).

usage: python3 -I name_music_tags.py [--packs DIR] [--only PACK_GLOB ...] [--dry-run] [--no-validate]
       (validation needs `pnpm --filter @ogm/contracts build`)
reads  packs/<id>/pack.json (title) and packs/<id>/cards/**/*.card.json
writes the same cards: describe.moods, genre, game_fit and instruments, only where a card has none of moods, genre
and game_fit; prints one JSON line per pack.

Some packs forbid model input (no `vision-input` use, e.g. Humble Audio: "AI use not allowed"), so analyze.py never runs
CLAP on them and their cards stay `measured` with no moods. The vendor's words still say a lot: `Theme08 Nocturnal Vibes
Dark Ambient`, `Loop_B_Tension`, a Pixabay `halloween` playlist. A word in the track's own path wins; the pack title fills
a field the track's words leave empty (`Nightfall Horror Ambient`); a title of two halves (`Electronic Uptempo And Dark
Ambient`) lends only the half whose genre the track names. Nothing is heard and nothing is guessed: a card whose
words name nothing keeps its empty fields. A card tagged by a model, reviewed or locked is never touched.
"""
import argparse, fnmatch, json, os, re, subprocess, sys
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import labels as L
import name_tags

REPO = HERE.parents[2]
ROOT = Path(os.environ.get("OGM_ASSETS_ROOT", REPO / "assets-local"))
VALIDATOR = REPO / "packages/contracts/bin/validate-cards.mjs"
TOOL = "name_music_tags@0.1"

MOOD_WORDS = {**{m: m for m in L.MOODS}, **L.EXTRA_MOODS,
              "horror": "eerie", "scary": "eerie", "spooky": "eerie", "creepy": "eerie", "haunted": "eerie", "halloween": "eerie",
              "ghost": "eerie", "ghosts": "eerie", "psychosis": "eerie", "tension": "tense", "suspense": "tense", "panic": "tense",
              "danger": "tense", "dangerous": "tense", "mystery": "mysterious", "sorrow": "sad", "relax": "calm", "relaxing": "calm",
              "chill": "calm", "meditation": "calm", "zen": "calm", "happy": "cheerful", "funny": "playful", "upbeat": "energetic",
              "uptempo": "energetic", "victory": "triumphant", "heroes": "epic"}
GENRE_WORDS = {**{g: g for g in L.GENRES}, "orchestra": "orchestral", "symphonic": "orchestral", "synth": "electronic",
               "synthwave": "electronic", "techno": "electronic", "edm": "electronic", "jazzy": "jazz", "funky": "funk",
               "hiphop": "hip-hop"}
FIT_WORDS = {**{f: f for f in L.GAME_FIT if "-" not in f}, "battle": "combat", "battles": "combat", "fight": "combat",
             "war": "combat", "warfare": "combat", "sneak": "stealth", "explore": "exploration", "adventure": "exploration",
             "journey": "travel", "village": "town", "inn": "tavern", "cave": "dungeon", "crypt": "dungeon", "cellar": "dungeon",
             "lair": "dungeon", "catacombs": "dungeon", "gameover": "defeat", "scary": "horror", "halloween": "horror",
             "party": "celebration", "training": "montage"}
INSTRUMENT_WORDS = {"piano": "piano", "organ": "organ", "strings": "strings", "cello": "cello", "violin": "solo-violin",
                    "brass": "brass", "trumpet": "trumpet", "flute": "flute", "sax": "sax", "saxophone": "sax", "choir": "choir",
                    "choral": "choir", "drums": "drums", "drum": "drums", "percussion": "percussion", "taiko": "taiko",
                    "harp": "harp", "bells": "bells", "marimba": "mallets", "xylophone": "mallets", "accordion": "accordion",
                    "banjo": "banjo", "ukulele": "ukulele"}
NEGATIONS = {"no", "without"}
LIMITS = {"moods": 3, "genre": 3, "game_fit": 2, "instruments": 4}


def words(text):
    """`Theme08_Nocturnal_Vibes_Dark_Ambient`, `16-bit`, `Hip Hop` -> lowercase words, `16-bit` as `chiptune`."""
    text = re.sub(r"(?i)(?<![A-Za-z0-9-])(8|16)[\s_-]?bit\b", " chiptune ", text)  # not a `48kHz-16bit` folder
    text = re.sub(r"(?i)\bhip[\s_-]+hop\b", " hiphop ", text)
    return [w.lower() for w in name_tags.split_words(re.sub(r"[^A-Za-z0-9]+", " ", text))]


def tags_from(ws):
    """Each field's tags in the order the words name them; a negated word (`No Drums`) names nothing."""
    out = {"moods": [], "genre": [], "game_fit": [], "instruments": []}
    for i, w in enumerate(ws):
        if i and ws[i - 1] in NEGATIONS:
            continue
        for field, table in (("moods", MOOD_WORDS), ("genre", GENRE_WORDS), ("game_fit", FIT_WORDS), ("instruments", INSTRUMENT_WORDS)):
            tag = table.get(w)
            if tag and tag not in out[field]:
                out[field].append(tag)
    return out


def untagged_music(card):
    """A music card no model, person or earlier run of this tool has described."""
    d = card.get("describe") or {}
    prov = card.get("provenance") or {}
    return (card.get("kind") == "audio" and str(card.get("subkind", "")).startswith("music/") and card.get("status") != "reviewed"
            and (prov.get("describe") or {}).get("by") != "model" and not locked(prov, "*") and not locked(prov, "describe")
            and not any(isinstance(v, dict) and v.get("tool") == TOOL for v in prov.values())
            and not (d.get("moods") or d.get("genre") or d.get("game_fit")))


def locked(prov, key):
    return bool((prov.get(key) or {}).get("locked"))


def tag_card(card, pack_title, now):
    """The card with name tags added, or None when its words name nothing it may write (a locked field stays as it is)."""
    source = next((f["path"] for f in card.get("source", {}).get("files", []) if f.get("role") == "primary"), "")
    own = tags_from(words(f"{source.rsplit('.', 1)[0]} {card.get('title', '')}"))
    halves = [tags_from(words(h)) for h in re.split(r"(?i)\s+(?:and|&)\s+", pack_title)]
    halves = [h for h in halves if set(h["genre"]) & set(own["genre"])] or halves
    pack = {field: list(dict.fromkeys(t for h in halves for t in h[field])) for field in own}
    found = {field: (own[field] or pack[field])[:LIMITS[field]] for field in own}
    if not any(found.values()):
        return None
    card = json.loads(json.dumps(card))
    d = card.setdefault("describe", {})
    by_name = {"by": "filename", "tool": TOOL, "at": now, "input": "track path, title and pack title words; no model"}
    prov = card.setdefault("provenance", {})
    written = []
    for field in ("moods", "genre", "instruments", "game_fit"):
        if found[field] and not d.get(field) and not locked(prov, f"describe.{field}"):
            d[field] = {f: 1.0 for f in found[field]} if field == "game_fit" else found[field]
            prov[f"describe.{field}"] = by_name
            written.append(field)
    if not written:
        return None
    if "low-confidence" not in card.setdefault("flags", []):
        card["flags"].append("low-confidence")
    return card


def plan(packs: Path, only, now):
    """(pack id, [(card path, new card)]) for every selected pack."""
    for pj in sorted(packs.glob("*/pack.json")):
        pack = pj.parent
        if not any(fnmatch.fnmatch(pack.name, p) for p in only or ["*"]) or not (pack / "cards").is_dir():
            continue
        title = json.loads(pj.read_text()).get("title") or pack.name
        out = []
        for path in sorted((pack / "cards").rglob("*.card.json")):
            card = json.loads(path.read_text())
            if untagged_music(card):
                new = tag_card(card, title, now)
                if new:
                    out.append((path, new))
        yield pack.name, out


def write(changes, validate=True):
    staged = []
    for path, card in changes:
        part = path.with_name(f"{path.name}.{os.getpid()}.part")
        part.write_text(json.dumps(card, indent=1) + "\n")
        staged.append((part, path))
    if validate and staged:
        r = subprocess.run(["node", str(VALIDATOR), "--paths-stdin"], input=json.dumps([str(p) for p, _ in staged]),
                           capture_output=True, text=True)
        if r.returncode:
            for part, _ in staged:
                part.unlink(missing_ok=True)
            raise SystemExit((r.stdout + r.stderr)[-3000:])
    for part, path in staged:
        part.replace(path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--packs", type=Path, default=ROOT / "packs")
    ap.add_argument("--only", action="append", help="pack id glob; repeat to select several packs")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--no-validate", action="store_true")
    a = ap.parse_args()
    now = datetime.now().astimezone().isoformat(timespec="seconds")
    for pid, changes in plan(a.packs, a.only, now):
        if not changes:
            continue
        if not a.dry_run:
            write(changes, not a.no_validate)
        with_moods = sum(1 for _, c in changes if c["describe"].get("moods"))
        print(json.dumps({"pack": pid, "tagged": len(changes), "with_moods": with_moods, "dry_run": a.dry_run}))


if __name__ == "__main__":
    main()
