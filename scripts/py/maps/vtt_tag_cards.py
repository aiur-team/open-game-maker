"""Project one validated VTT look onto individual, private searchable asset cards."""
import json
import os
import re
import tempfile
from pathlib import Path, PurePosixPath

import vtt_maps as V
from vtt_grid import GRID_SOURCES, picture_grid
from vtt_tag_fields import apply_look


def atomic_json(path: Path, value: dict):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            json.dump(value, stream, indent=1)
            stream.write("\n")
            stream.flush()
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


def unique(values):
    return list(dict.fromkeys(values))


def variation_card(record, variation, result):
    """The tags belong to the layout; the look words, source hash, preview and dimensions belong to this variation."""
    tags, reasons = json.loads(json.dumps(result["tags"])), result["empty_reasons"]
    look_words = [w for w in V.slug(variation["look"]).split("-") if w]
    apply_look(tags, look_words)
    grid, _ = picture_grid(record, variation)
    features = unique([*tags["features"], *tags["structures"]])
    vtt = next((entry for entry in record["vtt"] if V.slug(entry["variant"]) == V.slug(variation["look"])), None)
    if vtt:
        if vtt["doors"]["count"]:
            features.append("door")
        if vtt["lights"]["count"]:
            features.append("light-source")
        features = unique(features)
    objects = [word for word in features if re.fullmatch(r"[a-z][a-z0-9-]{0,39}", word)]
    hints = [", ".join(value) if isinstance(value, list) else value
             for key in ("interior", "structures", "time_of_day", "weather", "season",
                         "light_sources", "style", "scale", "flow", "genre_fit")
             if (value := tags[key])]
    if tags["levels"] is not None:
        hints.append(f"estimated floors: {tags['levels']}")
    if tags["rooms_est"] is not None:
        hints.append(f"estimated rooms: {tags['rooms_est']}")
    place = PurePosixPath(record.get("folder") or "").parts[:1]
    hints = unique([value[:120] for value in (*hints, *place)])[:12]
    named = V.slug(record["title"]).split("-")
    look = " ".join(w for w in variation["look"].split() if V.slug(w) not in named) or variation["look"]
    title = f"{record['title']} - {look} ({'Gridded' if variation['gridded'] else 'Gridless'})"
    description = tags["description"].strip() if tags["description"] else ""
    short_description = len(description) < 10
    if short_description:
        description = f"Map variation: {title}" + (f". {description}" if description else "")
    source_hash = f"sha256:{variation['sha256']}"
    card = {
        "schema": "ogm.asset-card/1.0", "vocab": "2026-10-27", "card_type": "asset", "status": "tagged",
        "id": f"t1:{V.COLL_SLUG}/{record['id']}/{variation['id']}@{V.VERSION}", "title": title[:120],
        "kind": "inspiration", "subkind": "map", "collection": V.COLL_ID,
        "source": {"files": [{"path": f"{V.VERSION}/{variation['file']}", "sha256": source_hash, "bytes": variation["bytes"],
                              "format": variation["format"].replace("jpeg", "jpg"),
                              "role": "primary"}], "content_hash": source_hash},
        "previews": {"thumb": variation["preview"]},
        "image": {"width_px": variation["width_px"], "height_px": variation["height_px"],
                  "has_alpha": variation.get("opaque_share", 1.0) < 1.0},
        "describe": {"description": description[:300], "objects": objects[:12],
                     "roles": ["layout-reference"], "environments": tags["environments"],
                     "settings": tags["settings"], "moods": tags["moods"], "materials": tags["materials"],
                     "keywords": unique([w for w in (*(["animated"] if variation.get("animated") else []), *look_words,
                                             *map(V.slug, record.get("place_tags", []))) if re.fullmatch(r"[a-z][a-z0-9-]{0,39}", w)])[:12],
                     "hints": hints},
        "map": {"map_type": tags["map_type"] or "battlemap", "is_map": True, "usable": "yes", "view": "topdown",
                "site": record.get("site") or record["id"], "layout_spec": {"status": "pending"},
                "layout": {"features": [word for word in features if word in V.MAP_FEATURES]}},
        "provenance": {"*": {"by": "code", "tool": "vtt_tag_batch@0.2", "at": result["at"]},
                       "describe": {"by": "model", "tool": f"vtt_tag_batch@0.2:{result['tagger']}",
                                    "model": result["model"], "at": result["at"], "confidence": 0.5,
                                    "input": f"Local tag record {result['record']} (looked at: {result['look']})"[:200]}},
    }
    if grid:
        card["map"]["layout"]["grid"] = {"type": "square", **{k: grid[k] for k in ("cols", "rows", "cell_px")}}
        card["provenance"]["map.layout.grid"] = {"by": "code", "tool": "vtt_grid@0.1", "at": result["at"],
                                                 "input": GRID_SOURCES[grid["from"]]
                                                 + ("; the picture ends inside a square" if grid.get("cut_off") else "")}
    if tags["environments"]:
        card["map"]["layout"]["biome"] = tags["environments"][0]
    if tags["scale"]:
        card["map"]["scale"] = tags["scale"]
    model_provenance = card["provenance"]["describe"]
    if tags["map_type"]:
        card["provenance"]["map.map_type"] = model_provenance.copy()
    for field, tag in (("map.map_type", "map_type"), ("describe.description", "description")):
        if not tags[tag]:
            card["provenance"][field] = {"by": "code", "at": result["at"], "input": reasons[tag][:200]}
    if short_description and tags["description"]:
        card["provenance"]["describe.description"] = {"by": "code", "at": result["at"],
                                                       "input": "Map title and short model description"}
    if result["status"] == "fallback":
        card["flags"] = ["low-confidence", "needs-review"]
    # These inputs have no confirmed licence. Even if the collection gains wider rights, these cards stay private.
    card["rights"] = {**V.DEFAULT_RIGHTS, "basis": [{"type": "default", "uses": ["vision-input"],
                      "audience": "private", "redistribution": "none", "set_by": {"role": "intake-code"},
                      "date": result["at"][:10]}]}
    return card


def card_path(record, variation):
    return V.COLL.parent / "cards" / record["id"] / f"{variation['id']}.card.json"


def grant_allows(rights):
    return (isinstance(rights, dict) and isinstance(rights.get("uses"), list) and "vision-input" in rights["uses"]
            and rights.get("processing", "local-only") in ("local-only", "any")
            and isinstance(rights.get("basis"), list) and bool(rights["basis"])
            and all(isinstance(grant, dict) and isinstance(grant.get("uses"), list) and "vision-input" in grant["uses"]
                    and "vision-input" not in grant.get("forbids", [])
                    for grant in rights.get("basis", [])))


def model_rights(card):
    return any(key.startswith("rights") and entry.get("by") == "model"
               for key, entry in card.get("provenance", {}).items())


def check_card_access(path):
    if path.resolve() != V.COLL.parent.resolve() / path.relative_to(V.COLL.parent):
        raise ValueError(f"card path aliases another file: {path.name}")
    if not path.exists():
        return
    previous = json.loads(path.read_text())
    if (previous.get("status") in ("reviewed", "rejected", "quarantined")
            or model_rights(previous)
            or any(value.get("locked") for value in previous.get("provenance", {}).values())
            or "rights" in previous and not grant_allows(previous["rights"])):
        raise ValueError(f"card requires manual handling: {path.name}")


def publish_cards(record, members, result):
    for variation in members:
        path = card_path(record, variation)
        check_card_access(path)
        card = variation_card(record, variation, result)
        if path.exists() and json.loads(path.read_text()) == card:
            continue
        atomic_json(path, card)


def invalidate_stale_cards(record, members):
    """Old generated judgments must not masquerade as current after their checkpoint becomes invalid."""
    for variation in members:
        path = card_path(record, variation)
        try:
            check_card_access(path)
        except (ValueError, OSError):
            continue  # Never modify a restricted or inaccessible card.
        if not path.exists():
            continue
        previous = json.loads(path.read_text())
        if (previous.get("status") == "tagged"
                and previous.get("provenance", {}).get("*", {}).get("tool", "").startswith("vtt_tag_batch@")):
            previous["status"] = "draft"
            atomic_json(path, previous)


def drop_orphan_cards(records):
    """A regrouped or renamed layout leaves its old generated cards behind. Hand-edited cards are never removed."""
    current = {card_path(record, variation) for record in records for variation in record["variations"]}
    for path in (V.COLL.parent / "cards").glob("*/*.card.json"):
        if path in current:
            continue
        try:
            check_card_access(path)
            if json.loads(path.read_text())["provenance"]["*"]["tool"].startswith("vtt_tag_batch@"):
                path.unlink()
        except (OSError, ValueError, KeyError, TypeError):
            continue
