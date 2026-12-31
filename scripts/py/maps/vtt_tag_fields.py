"""Shared map tagging vocabulary and normalization for local model arms."""
import re

import vtt_maps as V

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
        elif k in raw:
            out[k] = None
    for k, n in MULTI.items():
        vals = raw.get(k) or []
        vals = re.split(r"[,;]", vals) if isinstance(vals, str) else vals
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


# A variation named after a place really is redrawn as that place: `Desert`, `Frozen`, `Overgrown`.
LOOK_PLACES = {"desert": "desert", "sand": "desert", "snow": "snow", "snowy": "snow", "winter": "snow", "frozen": "snow",
               "ice": "snow", "arctic": "snow", "jungle": "jungle", "forest": "forest", "swamp": "swamp", "beach": "beach",
               "underwater": "underwater", "ruins": "ruins", "ruined": "ruins", "abandoned": "ruins", "graveyard": "graveyard",
               "sewer": "sewer", "cave": "cave", "sky": "sky"}


def apply_look(tags: dict, look_words) -> list:
    """The variation's file name says Day, Night, Winter, Flood...: code knows these, so they override any model.
    Returns the fields code set."""
    set_by_code = []
    for word in look_words:
        w = SYN.get(word, word)
        for k in ("time_of_day", "season"):
            if w in VOCAB[k] and tags.get(k) != w:
                tags[k] = w
                set_by_code.append(k)
        if w in VOCAB["weather"] and w not in tags.get("weather", []):
            tags["weather"] = [w, *[x for x in tags.get("weather", []) if x != "clear"]][:MULTI["weather"]]
            set_by_code.append("weather")
        place = LOOK_PLACES.get(word)
        if place and place not in tags.get("environments", []):
            tags["environments"] = [place, *tags.get("environments", [])][:MULTI["environments"]]
            set_by_code.append("environments")
        if w == "night" and "sunlight" in tags.get("light_sources", []):
            tags["light_sources"] = ["moonlight", *[x for x in tags["light_sources"] if x not in ("sunlight", "moonlight")]]
            set_by_code.append("light_sources")
    return set_by_code
