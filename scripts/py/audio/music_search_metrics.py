"""Measure music search for one slot brief against the creator's recorded taste, without asking him again.

usage: python3 -I music_search_metrics.py [--index FILE] [--taste FILE] [--fit dungeon] [--mood dark --mood eerie] [--top N]
reads  index/catalog-search.sqlite (the catalogue search index) and docs/research/music-taste.json (his likes and dislikes)
prints one JSON report:
  coverage   music cards in the index, how many carry moods, genre and game_fit, and the untagged packs
  brief      cards matching the brief (game_fit[fit] > 0, or any of --mood), ranked by taste then game_fit[fit]; distinct
             packs; the instruments it avoids
  taste      for each label of this brief: indexed?, moods, fit score, rank among the brief's matches
  agreement  liked labels found by the brief, disliked labels in its top N; `held_out` ranks each label with the
             instruments learned from the other labels only, so a dislike demoted by its own instruments does not count
A liked track the brief cannot find, or a disliked one it ranks high, is a search defect to fix before the next round.
Taste: an instrument heard on one of his disliked tracks for this brief and on none of his liked ones (drum machine,
synth bass, taiko and mallets under the dungeon brief) sorts a track after every track without one. Genre tags are too
noisy to use (his liked Cluster B is tagged chiptune, his disliked Inertial country).
"""
import argparse
import json
import sqlite3
from collections import Counter
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]


def music_cards(index):
    db = sqlite3.connect(f"file:{index}?mode=ro", uri=True)
    ids = [json.loads(lean)["asset"]["id"] for (lean,) in db.execute("select lean from rows where kind = 'music'")]
    cards = {}
    for card_id in ids:
        row = db.execute("select data from cards where id = ?", (card_id,)).fetchone()
        cards[card_id] = json.loads(row[0]) if row else {"id": card_id}
    return cards


def pack_of(card):
    return card.get("collection") or card["id"].split("/")[0]


def avoided_instruments(describe, labels):
    """Instruments on a disliked track of the brief that no liked track has."""
    def heard(verdict):
        return {i for l in labels if l["verdict"] == verdict for i in (describe.get(l.get("card")) or {}).get("instruments") or ()}
    return heard("dislike") - heard("like")


def ranked(describe, matches, fit, avoid):
    def key(cid):
        d = describe[cid]
        return (bool(set(d.get("instruments") or ()) & avoid), -(d.get("game_fit") or {}).get(fit, 0), cid)
    return {cid: i + 1 for i, cid in enumerate(sorted(matches, key=key))}


def report(cards, labels, fit, moods, top):
    describe = {cid: c.get("describe") or {} for cid, c in cards.items()}
    untagged = Counter(pack_of(cards[cid]) for cid, d in describe.items() if not d.get("moods"))

    def score(cid):
        return (describe[cid].get("game_fit") or {}).get(fit, 0)

    matches = [cid for cid, d in describe.items() if score(cid) > 0 or set(d.get("moods") or ()) & set(moods)]
    avoid = avoided_instruments(describe, labels)
    rank = ranked(describe, matches, fit, avoid)
    matches.sort(key=rank.get)
    held_out = [ranked(describe, matches, fit, avoided_instruments(describe, [o for o in labels if o is not l])).get(l.get("card"))
                for l in labels]

    taste = []
    for label, held in zip(labels, held_out):
        cid = label.get("card")
        d = describe.get(cid)
        taste.append({
            "title": label["title"], "verdict": label["verdict"], "date": label["date"],
            "indexed": d is not None, "moods": (d or {}).get("moods"), "genre": (d or {}).get("genre"),
            "fit": score(cid) if d is not None else None, "rank": rank.get(cid), "held_out_rank": held,
        })
    liked = [t for t in taste if t["verdict"] == "like"]
    disliked = [t for t in taste if t["verdict"] == "dislike"]
    return {
        "coverage": {
            "music": len(cards),
            "with_moods": sum(1 for d in describe.values() if d.get("moods")),
            "with_genre": sum(1 for d in describe.values() if d.get("genre")),
            "with_game_fit": sum(1 for d in describe.values() if d.get("game_fit")),
            "abstraction": sum(1 for c in cards.values() if pack_of(c).startswith("t1:abstraction-music-loop")),
            "untagged_packs": dict(untagged.most_common()),
        },
        "brief": {
            "fit": fit, "moods": moods, "matches": len(matches),
            "packs": len({pack_of(cards[cid]) for cid in matches}),
            f"top{top}_packs": len({pack_of(cards[cid]) for cid in matches[:top]}),
            "avoids": sorted(avoid),
        },
        "taste": taste,
        "agreement": {
            "liked_found": f"{sum(1 for t in liked if t['rank'])}/{len(liked)}",
            f"disliked_in_top{top}": f"{sum(1 for t in disliked if t['rank'] and t['rank'] <= top)}/{len(disliked)}",
            "held_out": {f"disliked_in_top{top}":
                         f"{sum(1 for t in disliked if t['held_out_rank'] and t['held_out_rank'] <= top)}/{len(disliked)}"},
        },
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--index", type=Path, default=REPO / "assets-local/index/catalog-search.sqlite")
    ap.add_argument("--taste", type=Path, default=REPO / "docs/research/music-taste.json")
    ap.add_argument("--fit", default="dungeon", help="game_fit situation and taste brief to measure")
    ap.add_argument("--mood", action="append", default=None, help="moods that also count as a match (default dark, eerie)")
    ap.add_argument("--top", type=int, default=50)
    args = ap.parse_args()
    labels = [l for l in json.loads(args.taste.read_text())["labels"] if l["brief"] == args.fit]
    print(json.dumps(report(music_cards(args.index), labels, args.fit, args.mood or ["dark", "eerie"], args.top), indent=2))


if __name__ == "__main__":
    main()
