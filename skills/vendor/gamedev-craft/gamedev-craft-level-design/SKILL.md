---
license: MIT
metadata:
  source: ndragun92/gamedev-craft@3657dd668099efae6ab61447f7cbbc8040020cee skills/gamedev-craft-level-design/SKILL.md
  modified: "false"
name: gamedev-craft-level-design
description: "Improve level navigation, landmarks, spatial readability and placement of scenery in authored or procedural game spaces."
---

# Make decisions readable in space

Identify the route the player believes they are taking. Distinguish intentional uncertainty from confusion about whether a path exists.

**New space.** Sketch a graph of entry, decisions, goals, shortcuts, optional branches and return paths. Mark what the player can know at each choice. Block out the longest uncertain stretch at gameplay scale before decorating.

**Existing space.** Replay a failed route using the same camera, progression state and seed. Stop just before the wrong turn. Record visible exits, where attention goes first and which cue competes with the intended destination. Check the reverse approach too.

## Change the smallest misleading cue

- Give important places distinct silhouettes, materials, sounds or names. A recurring landmark can orient a player even when the direct path bends. Check whether it stays visible after camera rotation or zoom.
- At a fork, distinguish progression, optional exploration and locked routes using consistent information. Preserve secrets and legitimate route choices. For a non-spatial map, use stable labels, connection styles and state changes.
- Ground solid-looking props in the supporting surface. Check gaps, contact shadows, depth sorting and silhouettes that make a decoration look traversable. Recheck under different lighting and detail levels.
- For generated maps, validate connectivity under the actual ability and key rules. Explore reachable states of location plus inventory when a route can consume keys. Save failing seeds and test a different seed after the fix.

## Review

Return a route sketch or annotated decision point. Compare first wrong turns and time to recover under equivalent conditions. Walk the intended route, backtrack, take a detour and revisit after a state change. A successful pathfinding query proves connectivity only. Report navigability by a person separately.
