# Layout: structure, guidance, encounter spaces

Named techniques with the numbers to check. "Source" lines name where a technique comes from; "house" marks an OGM
starting value to tune by eye and with the creator, not an industry constant.

## Structure

| Technique | Rule an agent can check | Source |
|---|---|---|
| Critical path and golden path | One shortest key-respecting route spawn → goal (`gm maps check` prints it). Optional rooms hang off it and are never needed to finish. | level-design practice; vendored `level-design` skill |
| Cycles, not trees | 1–2 major cycles per level, minor cycles as short detours. A tree forces backtracking through cleared rooms. | Joris Dormans, *Unexplored* cyclic generation (Control 2016; Boris the Brave, 2021) |
| Lock and key on a cycle | Short arc ends at the locked door, long arc ends at the key just before it rejoins: the player sees the lock first, then finds the key, and has a short walk back. A key can be an item, a lever, an ability or knowledge. | Dormans; *Zelda* dungeon practice (GMTK *Boss Keys*) |
| Valves | A one-way drop or door (`one_way: true`) stops backtracking into cleared space; never place one before an unfetched key (`gm maps check` reports the soft-lock). | David Shaver, *Invisible Intuition*, GDC 2018 |
| Shortcut back | After a long arc, open a one-way shortcut to the hub or the spawn (a door that opens from the far side). | *Dark Souls* practice |
| Dead ends pay | Every dead end holds a reward, a secret, a view of a landmark or a story vignette; more than a third of rooms as dead ends warns. | house |
| Secrets | Hinted (a crack, a different stone, a light, a gap in the tree line) and never on the critical path. | level-design practice |

## Pacing

- Tag each room on the critical path with a beat intensity 0–5 in the layout record (`beats`). Rise in a sawtooth:
  build, peak, rest, a higher peak. Never three peaks (≥4) in a row; the path must reach a rest (≤1) at least once in
  four beats. `gm maps check` warns on both.
- Teach a new mechanic or hazard in four beats (kishōtenketsu, Nintendo): introduce it safely, develop it, twist it
  (combine with another), conclude with a test. The first beat has no fail state.
- The spawn is calm: no threat within the first screen; the first encounter follows a short walk with a landmark in
  view.

## Guidance without HUD markers

Shaver's eleven principles (GDC 2018), each one checkable in a still:

| Principle | What to place and check |
|---|---|
| Landmarks (weenies) | One large, unique, lit feature per area (tower, big tree, statue, bonfire). Seen from at least two other rooms (`landmarks[].visible_from`), and from the spawn. In isometric, a landmark is at least twice the hero's height on screen. |
| Openings attract | The way forward is a visible gap: a break in the tree line, an open gate, a lit doorway. |
| Leading lines | Paths, fences, roads, rivers and log rows point at the goal or the next landmark. |
| Breadcrumbs | Pickups, coins, footprints or light pools every few cells along the intended route. |
| Pinching | Narrow to 1–2 cells before a reveal or an encounter; widen after. |
| Framing | Trees, arches or ruins frame the landmark at the entry of a space. |
| Gates and valves | See Structure. |
| Shape language | Round and soft reads safe, angular reads threat; keep one meaning per shape across the game. |
| Colour language | One colour means "interactive" or "climbable" across the whole game; scenery never uses it. |
| Denying affordance | What looks walkable is walkable and what looks solid blocks (collision honesty). Blockers are taller or darker than ground; a flat decal never blocks. |
| Light and god rays | The way forward is the brightest area of the frame; dead ends and off-map are darker (see `gm-hd2d` lighting design). |

## Encounter spaces

- The whole arena fits in the gameplay camera at phone size (`gm verify scene --view 390x844`), so no attacker comes
  from off screen. Measure it; do not guess.
- Two ways in or out, so the player can retreat; an entry vantage point (an overlook) shows the arena before the fight
  (*The Last of Us Part II* overlook practice).
- Line-of-sight breakers (pillars, rocks, trees) in clusters, not a regular grid; leave a clear 2-cell lane around them
  so the player is never wedged.
- Corridors where combat can happen are at least 3 cells wide; traversal corridors at least 2 (house).
- After a peak encounter, a rest space with a reward or a view.

## The layout record

`design/layouts/<scene>.layout.json` is game-owned and holds no inspiration pixels or paths:

```json
{
  "version": 1,
  "source": { "map_id": "<inspiration card id>", "layout_id": "<id or null>", "from": "spec|vision" },
  "transforms": ["mirror-x", "drop room 7", "merge 3+4 into a clearing", "add one-way drop cache->gate"],
  "spawn": "camp", "goal": "shrine",
  "rooms": [{ "id": "camp", "role": "spawn", "cells": 40 }, { "id": "cache", "optional": true }],
  "connections": [{ "from": "gate", "to": "shrine", "type": "door", "lock": "k1" }, { "from": "cache", "to": "gate", "one_way": true }],
  "keys": [{ "id": "k1", "room": "cache", "is": "rusted key" }],
  "landmarks": [{ "id": "tower", "room": "shrine", "visible_from": ["camp", "hall"] }],
  "beats": [{ "room": "camp", "intensity": 0 }, { "room": "shrine", "intensity": 5 }]
}
```

Run `gm maps check design/layouts/<scene>.layout.json`. Errors fail the ticket; fix or explain each warning
in the workpad.
