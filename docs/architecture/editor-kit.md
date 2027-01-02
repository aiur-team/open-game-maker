# The editor kit

Every game ships its own editor. Open Game Maker has the parts it is put together from: a components library for the
editor, and engine parts for what most games need under it (cells, walls, openings, movement). Each part is optional.
No game is built around them, and no part knows a game.

The order of work is in [#4475](https://github.com/aiur-team/open-game-maker/issues/4475). What a game declares:
[the editor contract](../reference/editor-contract.md).

## Three layers

| Layer | Lives in | Knows | Never knows |
| --- | --- | --- | --- |
| Logic | values: `packages/design-log/src`; space, movement, scattering: `packages/sdk/src`; messages: `packages/contracts/src` | numbers, steps, cells, openings | a game's word, React, a screen |
| View | `apps/web/src/features/editor`, `apps/web/src/components/glass` | data, callbacks, the approved drawing | what the data means |
| Declaration | the game: its manifest and hooks | everything about the game | how it is drawn |

A part is done when two declarations of different kinds use it unchanged, for example rooms in a cellar and a stretch of
race track. If the second needs a change in the logic or the view, the cut is wrong.

## How a game uses it

- **Opts in** by declaring: a `widget`, a chip in `editorCategories`, or a hook. A build lists by itself which hooks it has.
- **Ignores it** by declaring nothing. Then no message is sent and no code is in its build. `editorCategories: []` is an
  editor with Play and the chat.
- **Uses only the logic**: call it from `@gm/sdk` and never declare the chip.
- **Changes the words**: every label comes from the game. "Rooms", "Streets" and "Tracks" are the same chip.
- **Replaces a view**: today only inside its own picture, through `drawHeld` and `drawRings`. A whole panel of its own is
  not possible yet; see "Later".

## The parts

"Users now" are games or templates that need the part today. Two is the least.

### There already

| Part | Job | Users now |
| --- | --- | --- |
| Controls, presets, test values, compare | one value, seen and heard at once, with Undo | 2D and 3D template, Goblin Cellar, Blobs, The House of Loki |
| Place, move, turn, copy, name, tag, find | the same actions on every placed thing | 2D and 3D template, Goblin Cellar |
| Arena | a layout for a test that never reaches the save | 2D and 3D template, Goblin Cellar, Blobs |
| Map scenes and their pool | draw, try, keep, draw at random; a level seen from the side with `view: 'side'` | 2D and 3D template, Goblin Cellar |
| The place the player stands in ([#5148](https://github.com/aiur-team/open-game-maker/issues/5148)) | the running game hands it over as a scene and shows each change at once: `sceneHere`, `cellOf`, `pointOf`; the editor's cards, tools and Undo work in it (`scenes/scene-here.ts`, `tools/here-things.ts`, `place/here-canvas.ts`) | 3D template; Goblin Cellar comes next |
| Sound slots, look, time, moments | pick and hear, light, slow down, jump to a moment | several |
| `@gm/sdk/camera`, `proc`, `feel`, `looks`, `audio` | engine parts without an editor view of their own | several |
| `@gm/sdk/three` `createPhysics` | Rapier, for bodies that push, stack and tumble | games that ask for it; no template starts it |

### Being built

| Part | Logic | View | Two kinds that prove it |
| --- | --- | --- | --- |
| Linked values, curve ([#4456](https://github.com/aiur-team/open-game-maker/issues/4456)) | `linkedChanges`, `fitCurve`, `moveCurve` | `GlassCurve` | enemies per floor; fall time per level |
| List ([#4463](https://github.com/aiur-team/open-game-maker/issues/4463)) | `table.ts` | `TableInput` | what a chest holds; computer rivals |
| Dial ([#4464](https://github.com/aiur-team/open-game-maker/issues/4464)) | `dial.ts` | `DialRow` | mercy; pace |
| Check of a drawing ([#4458](https://github.com/aiur-team/open-game-maker/issues/4458)) | `Space`, `spaceParts`, `checkSpace` in `@gm/sdk/nav` | marks on the map | rooms with doors; a town block |
| Start from a shape ([#4459](https://github.com/aiur-team/open-game-maker/issues/4459)) | rows to cells | silhouettes | rooms; track curves |
| One draw from the pool ([#4460](https://github.com/aiur-team/open-game-maker/issues/4460)) | the game's own | `PoolRoll` | a floor; an order of levels |
| The path walked ([#4466](https://github.com/aiur-team/open-game-maker/issues/4466)) | points in cells | a line | a walk; a lap |
| Scatter ([#4472](https://github.com/aiur-team/open-game-maker/issues/4472)) | `scatter` that keeps the ways open | a slider | furniture; roadside trees |
| Words ([#4457](https://github.com/aiur-team/open-game-maker/issues/4457), [#4465](https://github.com/aiur-team/open-game-maker/issues/4465)) | changed lines by id | lines, speakers if there are any | conversations; hints of a puzzle game |
| Chat that points ([#4461](https://github.com/aiur-team/open-game-maker/issues/4461), [#4467](https://github.com/aiur-team/open-game-maker/issues/4467), [#4473](https://github.com/aiur-team/open-game-maker/issues/4473)) | ids of settings and things | buttons, numbers | a game with fights; one without |

### Missing

| Part | Job | Users now |
| --- | --- | --- |
| Editor projection, three.js ([#5111](https://github.com/aiur-team/open-game-maker/issues/5111)) | what is under this point, where is it on the ground, where is this thing on screen | 3D template, Goblin Cellar: the same code twice |
| Cells, edges, openings, ways ([#5112](https://github.com/aiur-team/open-game-maker/issues/5112)) | floors, walls and doorways as data: edges, distances, turning, narrow places | Goblin Cellar, 3D template, the map editor |
| Movement against solids ([#5113](https://github.com/aiur-team/open-game-maker/issues/5113)) | slide along a wall seen from above; fall and land seen from the side | `slide`: 3D template, Goblin Cellar. `fall`: 2D and multiplayer template |
| Rooms in the 3D template ([#5114](https://github.com/aiur-team/open-game-maker/issues/5114)) | the example every new game copies, and the second user of the map | 3D template, Goblin Cellar |
| Test run ([#5115](https://github.com/aiur-team/open-game-maker/issues/5115)) | place, play, lose, again, and count the tries | 2D and 3D template, Goblin Cellar, Blobs |

**Start points** need no part: an ordinary item `start` that can be turned. **Walls and floors as pictures** stay with the
game: the kit says where an edge is, the game's pack says what stands there.

### Later, when a second game asks

| Part | Why not now |
| --- | --- |
| Trigger areas ("when the player enters") | only RestoreBound has many, written into its imported code. A switch or a stair is a placed thing today |
| A flat map for 2D games | the map draws cells only at an angle. Both 2D templates are platformers with placed pieces; no 2D game with rooms declares any |
| A game's own panel | no game needs one yet. It takes one new message: the game asks for a change of its declared controls, and check, Undo and chat stay with the host |
| Line of sight, paths one draws, sloped ground, joining wall pieces by themselves | one user or none |

## What was bound to one game

| Where | Bound to | Change |
| --- | --- | --- |
| Planned answer of the map check: `doors` | rooms | `openings` (#4458) |
| Planned random draw: wall, floor, exit | dungeon floors | closed, open, end; the plan may be missing (#4460) |
| `ArenaPlacement.enemy` holds any card's id | fights | `item` (#4439) |
| `drop: 'room'` on a chip, read by no screen | rooms | goes (#4439) |
| Edges, openings and ways in `@gm/sdk/iso`, though nothing in them is isometric | one pack's view | `@gm/sdk/nav` (#5112) |
| The map refuses a card without a model from the catalogue | games that have their art | an item without one is a plain block (#5114) |
| Map layers `floor`, `wall`, `decor`, `roof` and the one pack listed in `map/pack.ts` | one pack | stays until a second sprite pack needs a map. Maps of 3D models don't use it |

## Day one: from nothing to a working editor

A new game: drive a cart through a warehouse and bring parcels to the gate. It starts from the 3D template.

1. **Make it.** The template opens with Map, Level, Arena, Feel and Sound, and a hall or a street corner to start from. Run `gm qa editor`: no failed row.
2. **Name the parts.** In `src/manifest.ts` the map's chip becomes "Warehouse", with the game's items.
   An item needs no model yet: without an `asset` it is a plain block, and `block` gives it a colour and a height:

   ```ts
   { id: 'map', label: 'Warehouse', icon: 'map-folded', canvas: 'scene', subcategories: [
     { id: 'halls', label: 'Halls', kind: 'scenes', pool: { label: 'Tours' } },
     { id: 'build', label: 'Shelves', kind: 'assets', brush: true, items: [
       { id: 'ground', label: 'Ground' }, { id: 'shelf', label: 'Shelf', block: { color: '#8a6a45', height: 1.5 } },
       { id: 'gate', label: 'Gate' } ] } ] }
   ```
3. **Give it values.** One slider and one rule between two, no screen code:

   ```ts
   { id: 'cart.speed', label: 'Cart speed', scope: 'global', path: '/globals/cart.speed',
     widget: { kind: 'slider', min: 1, max: 10, step: 0.5, unit: 'm/s' }, default: 4,
     below: { control: 'cart.top' } },
   { id: 'cart.top', label: 'Top speed', scope: 'global', path: '/globals/cart.top',
     widget: { kind: 'slider', min: 1, max: 12, step: 0.5, unit: 'm/s' }, default: 8 }
   ```
   Both ids go into the `feel` chip.
4. **Make shelves solid.** In `src/plan.ts` `shelf` takes the place of `wall`: the picture, `slide` and the check of a
   drawing all follow. The game's own rule, a parcel makes the
   cart slower, is two lines of the game.
5. **Drop what doesn't fit.** No fights: delete the category `arena` and `src/arena.ts`. Nothing else changes.
6. **Prove it.** `editorProblems(manifest, controls)` is empty and `gm qa editor` has no failed row.

## What we don't build

- A scene format or object model every game must use. A game keeps its own state; the kit asks through hooks.
- One physics for all. Games with their own movement keep it, and imported games are never rewritten for the kit.
- A level generator. Goblin Cellar's stays in Goblin Cellar.
- Visual scripting, or rules put together from blocks.
- A part for one game, or a switch in a shared part that only one game turns on.
- A separate package or repository for the kit. The layers are folders that exist.

## Order

1. Days: #5111, and the values and map parts being built, with the names above.
2. Then #5112 and #5113, each used at once by a template and a game.
3. Then #5114, the proof that a new game gets it for nothing, and #5115.
4. Words and chat next to it; they need none of these.
5. The contract loses the last words of one game with #4439, when every game is republished anyway.

## How others do it, and what we took

- **Godot** asks a plugin for each property whether it draws it; for the rest the inspector stays as it is, and the
  plugin reports a change back instead of writing it
  ([inspector plugins](https://docs.godotengine.org/en/stable/tutorials/plugins/editor/inspector_plugins.html)). Taken:
  a game's own view would replace one part, never the editor, and changes go through the host.
- **Unity** draws one type of value the same everywhere by a
  [property drawer](https://docs.unity.com/en-us/engine/current/manual/uitoolkits/ui-imgui/extending-the-editor/editor-property-drawers),
  without an editor of its own. Taken: the kind of value picks the view.
  [ProBuilder](https://docs.unity3d.com/Packages/com.unity.probuilder@6.0/manual/index.html), its level shapes, is a
  package to add. Taken: walls and floors are optional, not the base.
- **LDtk** calls placed things generic data with typed fields and limits
  ([entities](https://ldtk.io/docs/general/editor-components/entities/)), and **Tiled** keeps properties that only the
  game reads ([custom properties](https://doc.mapeditor.org/en/stable/manual/custom-properties/)). Taken: a start point
  is an item, not a new kind of thing.
- **Godot's tile sets** carry collision, ways and the game's own data as
  [layers one adds](https://docs.godotengine.org/en/stable/tutorials/2d/using_tilesets.html). Taken: solid, walkable and
  the game's meaning stay apart.
- **tldraw**, an editor for the web, takes an app's [own shapes](https://tldraw.dev/docs/shapes) as a list of classes.
  Not taken: a game runs apart from the app and must not bring code into it.
