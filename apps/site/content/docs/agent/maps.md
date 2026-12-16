---
title: Map inspiration
summary: Derive new layouts from map libraries without copying their art.
section: Build a game
order: 4
kicker: Guide
---
Map-source choice belongs to the agent. Never ask the creator to choose a map source, map asset or tileset; they choose what the player feels: biome, landmarks, density, route shape and scale.

## Choose a layout

1. Search every inspiration collection with `gm maps search --maps`, narrowing by biome, feature, scale, grid, room count, loops, secrets and flow. Never filter inspiration by the game's style.
2. Compare the layout facts with the game's play needs and pick the source yourself.
3. Fetch the validated graph with `gm maps info <map-id> --json`. The command refuses a vision-only result with no validated graph; choose another result.
4. Derive a layout the game owns: resize, mirror, reorder, combine or drop rooms and routes. Inspiration gives topology, never content or art.

## Render with the game's style

Find render material with `gm maps search --tilesets --type <style-set>` and draw the derived map with the set adapter. Never use the inspiration source's art.

## Map maker

For supported scene documents, the editor's map maker offers a searchable asset library, selection, painting, erasing, moving pieces, undo and redo, and saving a scene revision. A scene linked from a ticket or review card can open there. This editor is separate from the inspiration search above.

## Before handoff

- Spawn-to-goal is reachable and every promised room, loop, secret and lock exists.
- The design record lists the source layout id, each transformation and the tileset card id; never an image path.
- The build holds no inspiration image or source map file.
