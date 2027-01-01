---
name: gm-level-design
description: Load for any setting, map, level, dungeon, town, camp or arena ticket (role:setting), and when a scene reads as sparse, confusing, flat or repetitive. Turns a layout into a playable space (critical path, cycles, gating, landmarks, sightlines, encounter spaces, pacing), dresses it naturally, and checks it with gm maps check and gm verify scene.
---

# Level design: from layout to a space that plays and reads

A setting is a sequence of experiences delivered through space. Build it in this order and never reverse it:
**layout → blockout → play → dress → light → verify**. Art on a broken layout is wasted; a good layout survives any
art pass. `gm-map-inspiration` supplies the source layout; this skill makes it a level. Gaps and ledges are sized
by [jump reach](references/jump-reach.md); levels made by code follow [procedural layouts](references/procedural-layouts.md)
and [noise and scatter](references/noise-and-scatter.md).

## Read first

- The ticket and the game spec: biome, mood, what the player does here, what they need to find, the camera.
- `design/feedback.json` (creator rejections) and `gm context` (approved sibling work to build on, never restart).
- The set skill named by `gm.lock.json` (`gm-set-<set>`) and its adapter: grid, layers, assemblers, autotiler.
- The game's hero metrics: speed, reach, attack range, camera view in cells at phone size. Every size below is in
  those units. Measure them from the game, not from memory.
- No production terrain-transition sheets until the creator has approved the tileset layout, and a mock is never
  presented as a working engine scene (Kevin, 2026-11-22).

## 1. Plan the layout (no art yet)

Write `design/layouts/<scene>.layout.json`, the game-owned graph: rooms, connections (`one_way`, `lock`), keys,
landmarks with the rooms they are seen from, and a 0–5 beat intensity per critical-path room. Format and the named
techniques with their numbers: [references/layout.md](references/layout.md). Decide, and write in the workpad:

- **Critical path** spawn → goal, and which rooms are optional and what each pays (reward, secret, view, story).
- **Cycles**: 1–2 major loops; a key on the long arc, its lock at the end of the short arc; a shortcut or valve back.
- **Landmarks**: one big, lit, unique feature per area, visible from the spawn and from two other rooms.
- **Encounter spaces**: the whole arena inside the phone camera, two exits, an overlook before it, a rest after.
- **Pacing**: a sawtooth of tension and rest; a new mechanic is introduced safely before it is tested.
- **Ideas for what a space does**: `gm skills search --kind mechanic role:setting <words>`.

Then run the checker until it has no errors:

```sh
gm maps check design/layouts/<scene>.layout.json
```

It fails a soft-lock (a reachable state that can no longer reach the goal), an unreachable goal or required room, a key
behind its own lock, and broken references; it warns on no loop, many dead ends, unseen landmarks and relentless
pacing, and prints the critical path. Answer every warning in the workpad (fixed, or why not).

### A level made of cells

Draw it as text and ask `@gm/sdk/nav`; never write another search or another list of walls:

```ts
import { boundary, checkSpace, distances, isNarrow, parseCells } from '@gm/sdk/nav';

const drawn = parseCells(['####o##', 'D####o#', '#######', '  #    ', '  ###D ']);
const at = (marks: string) => [...marks].flatMap((mark) => drawn.get(mark) ?? []);
const space = { cells: at('#oD'), blocked: at('o'), openings: at('D') };

const edges = boundary(space.cells); // one wall, hedge or kerb for each, holes too
const { cutOff, loose } = checkSpace(space); // cells nobody reaches, openings that lead nowhere
const steps = distances(space, space.openings[0]!); // the goal is the cell with the most; undefined: no way
const open = new Set(space.cells.map(({ x, y }) => `${x},${y}`));
const halls = space.cells.filter((cell) => isNarrow((x, y) => open.has(`${x},${y}`), cell)); // put nothing here
```

`turnCells` turns a drawn piece by quarters before it is set down, and `findPath` gives the way itself. A side nobody
passes, such as a fence between two cells, goes in `closed`.

## 2. Blockout and play

Build the layout as a scene document with the set adapter (`gm scene pull <game> <scene> --pack <set>`, edit,
`gm scene push`), ground and collision first, using the adapter's assemblers for structures (`gm-assets`, "Structures
are assembled, not placed"). Placeholders are fine; scale is not optional. Play it with `gm run` and walk the critical
path: can you see where to go from every room entrance? Where somebody took a wrong turn, replay that way with the same
camera, state and seed, stop just before the turn, and name what drew them there. Change that, not the sign beside it (idea
from `level-design` in ndragun92/gamedev-craft, MIT). Fix the layout before dressing.

A game that declares a pool in its editor (`editorCategories`, a `scenes` subcategory) needs no pool file for the
creator's scenes: publishing puts every scene that is in the pool, and that the game's `loadScene` accepted, into the
build. When any other game uses approved saved scenes at runtime, pull each scene from the game daemon's shared scene store and check
that the working copy's `baseRev` and document are the approved revision; `gm scene pull` returns the latest head.
Commit a source `scene-pool.v1.json` as `{ "version": 1, "scenes": [{ "rev": <baseRev>, "doc": <doc> }] }` and make
the game build copy it to the artifact root (for a Vite game, `public/scene-pool.v1.json` does this). Keep each document
unchanged, including a retired game slug or verified fork source. Scene IDs must be unique, revisions positive, and the
file at most 2 MiB and 1,000 scenes. The game can call `host.scenes.list()` and `read(ref)` when available, and must
handle an empty pool or a rejected read. Publish a new build to change the player pool.

## 3. Dress

For playable rooms, follow [purposeful room dressing](references/scene-dressing.md): purpose, budgets, grouped props and complete set pieces, then run its scripted audit and compare a phone still to the reference. For natural environments, follow [references/dressing.md](references/dressing.md): terrain through the set's autotiler, then decals, scatter,
props, trees, overlays; natural clusters from noise plus spacing; wooded boundaries in bands; a dressed off-map; paths
with lush edges; one story vignette per area. Assets come from packs first (`gm-assets`), variants by cloning
(`gm-asset-variants`); weather, seasons and procedural layouts: search tools first (`gm assets search snow --kind tool
--use all`, `procgen`). Keep dressing off the critical path's collision: what looks walkable is walkable.

## 4. Light for play

Light the way forward brightest and leave dead ends and off-map darker; put light on landmarks and on interactables.
Tag exit tiles `exit` and each landmark piece `landmark` so `gm verify scene --frame` can check both are lit.
With HD-2D, follow `gm-hd2d` and its [lighting design](../gm-hd2d/references/lighting-design.md). Keep the creator's
saved lighting exactly as he set it.

## 5. Verify

- `gm verify scene <game> <scene> --view 390x844 --min-density <n> --overlay findings.png --out scene-report`
  (connected runs, closed buildings, overlap, facing, routes, placement, density). Add `--frame <still>` (a 390x844
  aspect render at the same camera) and `--character-height <px>` to check lit exits and landmark size and light.
  Zero unexplained findings.
- `gm build`, `gm test`, then `gm run --frames 0,2,5` stills at phone and desktop size through `gm-verify`; for an
  approved mock, `gm-design-implement/references/scene-clone.md` and `gm look sheet` beside the target.
- Walk `gm-verify/setting-checklist.md` with pass/fail/unchecked evidence; unchecked is not a pass.
- Readability squint test: at 25% scale the route, the landmark and the walkable/blocked split still read.

Deliver per the current rung of `gm-design-loop`: stills or a clip on the phone, the layout's critical path drawn on
one still, and the workpad record below.

## Workpad record (the hourly pass audits it)

- The `gm maps search` queries run, the shortlist, the chosen source and why (`gm-map-inspiration`).
- The layout file path, every transformation from the source, and the `gm maps check` result.
- The `gm verify scene` result and the setting checklist with evidence.
- What is provisional (an unverified facing, a missing asset kind) and the ticket that tracks it.

## Never

- Never ask the creator to pick a map source, pack or tileset; ask only about player-facing consequences.
- Never ship a level that only renders: it must be walked start to goal in `gm run`.
- Never place trees in straight lines or stones in grids; keep wooded off-map boundaries dressed while leaving playable room floors open.
- Never hand-place structural pieces or hand-pick terrain edge tiles; a missing kind is an adapter gap to raise.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § Maps and levels](../gm-core/references/external-resources.md#maps-and-levels).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm build`, `gm context`, `gm look sheet`, `gm maps check`, `gm maps search`, `gm run`, `gm scene pull`, `gm scene push`, `gm test`, `gm verify scene`.
