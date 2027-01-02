# Editor categories

A game says in `manifest.editorCategories` what its creator can edit; the host draws every screen. Start from the
`src/manifest.ts` and `src/arena.ts` of `templates/game-2d` or `game-3d`: a new game has them already. Every key and
hook: the [editor contract](https://github.com/aiur-team/open-game-maker/blob/main/docs/reference/editor-contract.md).
Which shared parts exist, and a new game's first day with them: the
[editor kit](https://github.com/aiur-team/open-game-maker/blob/main/docs/architecture/editor-kit.md).

## Pick the categories

A category is a button in the top bar, a chip in it one list. Declare what the game has, and nothing it lacks; four
categories are plenty. `[]` gives play and chat alone. Without the key the game stays in the old editor.

| The creator wants to | Chip `kind` | The game needs |
| --- | --- | --- |
| place pieces or scenery in the level | `assets`, category `canvas: 'level'` | `items`, or `catalogue: {}` for approved assets; `screenToWorld`, `worldToScreen`, `pick`, `validatePlacement` |
| place enemies and fight them | `assets`, `canvas: 'arena'` | the same, `editorArena`, and `fields` for the stats of one |
| pick a fight | `test` | `items`, `fields`, `editorArena` |
| build floors or rooms | `scenes`, `canvas: 'scene'` | `loadScene`, `tryScene`; [`checkScene`](#drawn-scenes) marks what is wrong |
| change numbers, colours or music | `controls` | ids of `controls` |
| change light and camera | `look` | the controls of its scene looks |

- Every global control stands in a chip or in a category's `settings` (the gear): the build warns `unused-control`. A
  control of one thing shows by itself when that thing is selected.
- `label` is a plain word of the game. Where many cards look alike, give each its own `asset` or `thumbnail`.
- `editor.play` names up to 7 values to change while playing, `editor.test` switches for one test (`setTest`), and
  `editor.moments` the scenarios worth jumping to. With `rewinds: true` the creator can play the same again.
- Transient actions stand in a chip's `actions`; implement `GameInstance.editorAction`.

## Point at things

A three.js game gets `pick`, `screenToWorld` and `worldToScreen` for a flat ground from one shared function. Hand the
three to the `GameInstance`; `templates/game-3d/src/scene.ts` shows it in place.

```ts
import { editorProjection } from '@gm/sdk/three';

const { pick, screenToWorld, worldToScreen } = editorProjection({
  camera: () => camera, // asked each time, so changing cameras is fine
  things: () => things, // Map<entity or arena id, Object3D>
  ground: 0, // height of the ground
});
```

Hidden things, and things out of the picture, answer `null`. Hills, and a 2D game, answer with their own code.

## A number for each level, and limits that belong together

Where a number changes from level to level, lap to lap or wave to wave, declare one `curve`, not a control for each. The
creator drags its points. Each part is optional and works alone:

```ts
// A puzzle game: how many seconds a piece takes to fall, as many numbers as there are levels.
{ id: 'rules.levels', label: 'Levels', scope: 'global', path: '/globals/rules.levels', applies: 'restart',
  widget: { kind: 'slider', min: 1, max: 15, step: 1 }, default: 5 },
{ id: 'rules.fall', label: 'Fall time', scope: 'global', path: '/globals/rules.fall', applies: 'restart',
  widget: { kind: 'curve', min: 2, max: 60, step: 1, axis: 'Level', shape: 'falling', length: { control: 'rules.levels' } },
  default: [48, 38, 28, 20, 14] },
// Never above the number of levels: moving one takes the other along.
{ id: 'rules.start', label: 'Start level', scope: 'global', path: '/globals/rules.start', applies: 'restart',
  widget: { kind: 'slider', min: 1, max: 15, step: 1 }, default: 1, below: { control: 'rules.levels' } },

// An adventure with nine floors: a fixed length, and no other control.
{ id: 'run.goblins', label: 'Goblins', scope: 'global', path: '/globals/run.goblins', applies: 'next',
  widget: { kind: 'curve', min: 1, max: 14, step: 1, axis: 'Floor', shape: 'rising', length: 9 },
  default: [2, 4, 5, 6, 7, 8, 9, 10, 11] },
```

- `shape` keeps the curve rising or falling: the other points give way only as far as they must. Leave it out where any
  order is fine.
- The first point is 1, or `first`. `unit` stands behind the number.
- `length: { control }` needs as many numbers in `default` as that control's default says.
- The game reads the list as saved (`fall[level - 1]`) and never has to repair it: the editor and the API keep the length,
  the shape's limits and `below` right.

## Rows with several values

Where several things have the same values, such as rivals, weapons or what a chest holds, declare one `table`, not a
control for each. The creator picks a column and sees one input for each row:

```ts
// What a chest may hold. `share` makes the numbers weights: each row shows its part of the whole.
{ id: 'loot.chest', label: 'Chests', scope: 'global', path: '/globals/loot.chest', applies: 'next',
  widget: { kind: 'table', rowLabel: 'label', columns: [
    { key: 'weight', label: 'Weight', widget: { kind: 'slider', min: 0, max: 10, step: 1 }, share: true }] },
  default: [{ id: 'potion', label: 'Potion', weight: 2 }, { id: 'food', label: 'Food', weight: 4 }] },

// Computer rivals. `moves` is no column: it is not shown, and a change keeps it.
{ id: 'match.rivals', label: 'Rivals', scope: 'global', path: '/globals/match.rivals', applies: 'restart',
  widget: { kind: 'table', rowLabel: 'name', columns: [
    { key: 'pace', label: 'Pace', widget: { kind: 'slider', min: 1, max: 9, step: 1 } },
    { key: 'style', label: 'Style', widget: { kind: 'choice', options: [{ value: 'calm', label: 'Calm' }, { value: 'wild', label: 'Wild' }] } }] },
  default: [{ name: 'Kit', pace: 4, style: 'calm', moves: [3, 1, 2] }, { name: 'Ari', pace: 7, style: 'wild', moves: [1, 1] }] },
```

- The rows are the game's: the creator can't add, remove or sort them. The game reads them by place.
- A column is a slider, a toggle, a choice or a text. Up to four stand in one bar, more as chips.
- The weights of a `share` column are never all 0. The editor stops the last one at one step, and the API refuses it.

## One dial for several settings

"Easier" is not one number. A `dial` beside `controls`, in a chip or a gear, moves several sliders together:

```ts
settings: {
  controls: ['hero.hearts', 'hero.damagetaken'],
  dials: [{ id: 'mercy', label: 'Mercy', targets: [
    { control: 'hero.hearts', from: 3, to: 9 },
    { control: 'hero.damagetaken', from: 100, to: 25 }] }],
}
// A racing game: everything faster.
dials: [{ id: 'pace', label: 'Pace', targets: [
  { control: 'car.speed', from: 0.5, to: 1.5 }, { control: 'belt.speed', from: 10, to: 50 }] }]
```

- The targets are global sliders or counts. `from` is the left end, `to` the right one, either way round.
- A dial has no value of its own, and the game never hears of it. Once a target is changed by hand so that no place on the
  dial fits, its knob is hollow, and nothing moves until the creator drags it.
- Choose `from` and `to` so that the defaults are on the way, or the dial opens hollow.

## The arena

The host keeps the layout, the SDK the player's own run. `editorArena({ phase, layout })` is synchronous, so load ahead.

| `phase` | The game |
| --- | --- |
| `edit` | shows the layout, standing still |
| `play` | starts the fight from the layout |
| `reset` | puts everything back where it was placed |
| `close` | removes it all; the SDK then restores the run (`canSaveNow` must allow a save before) |

- A `test` chip sends one entry with `play` and no `edit` before it, at the origin: choose the spot in the game.
- An entry's `data` holds its `fields`. Check it like any input: an older layout may hold anything.
- Use `testRun(host, { setUp, start, clear })` of `@gm/sdk/core` for the phases and the tries: `editorArena: run.editorArena`,
  then `run.end('complete' | 'fail')`, and `run.again()` after a lost one.
- To let the creator turn things, list `rotateYaw` for them in `gizmos` and use `rotationY`, in degrees.

## Texts

One `lines` control holds every text a player reads, in a chip named for what they are: Words, Hints, Signs. A `speaker`
is optional; without one the panel has no names. The same declaration in two games:

```ts
// people who talk
{ id: 'words', label: 'Words', kind: 'controls', controls: ['words.lines'] }
createLines([{ id: 'town.baker.1', text: 'Fresh bread, {name}!', speaker: 'Baker' }]);
// a puzzle
{ id: 'hints', label: 'Hints', kind: 'controls', controls: ['words.lines'] }
createLines([{ id: 'hint.rows', text: 'Clear {count} rows.' }]);
```

The control and the four things the game does are under "Texts a player reads" in the SDK's README (`@gm/sdk/lines`).

## Drawn scenes

`loadScene` refuses a scene in your words, `checkScene(doc, fields)` shows where, while it is drawn. Ways and closed
corners are `checkSpace` of `@gm/sdk/nav`, whatever the cells are: a room, a street, a track.

```ts
checkScene(doc) {
  const { cells, blocked, openings } = readDrawing(doc); // yours: which pieces are ground, stand on it, or lead out
  const { cutOff, loose } = checkSpace({ cells, blocked, openings });
  if (loose.length) return { refused: 'the finish is not on the track', at: loose, openings };
  return cutOff.length ? { refused: 'part of it is closed off', at: cutOff, openings } : { openings };
}
```

A new scene can start from a shape the game declares, made of its own items. The plus then offers "Empty" and the shapes
as silhouettes, and the picked one is the scene's first step. Rooms or a bend of a track, it is the same key:

```ts
{
  id: 'scenes', label: 'Scenes', kind: 'scenes', pool: { label: 'Track pieces' },
  starts: {
    tiles: { '#': 'asphalt', k: 'kerb' }, // items of this category; '.' is an empty cell
    fields: { type: 'bend' }, // what the scene's own fields start with
    shapes: [{ id: 'bend', label: 'Bend', rows: ['k###', 'k#..', 'k#..'] }], // up to 24 shapes of up to 16 x 16 cells
  },
}
```

No art yet? A piece whose item has no `asset` is a block on the map, `block: { color: '#8a6a45', height: 1.5 }` in cells,
and a grey one with its name without that. Read a drawing by `props.item`, never by `asset`: then a model can come later
and the drawings stay. `src/plan.ts` of the 3D template is such a reading, for the picture, the walls and the check.

`scatter` on an `assets` chip adds a slider from bare to full that strews the chip's own items over the open scene, and a
button for another arrangement. They stand on the items named in `on`, mostly along the edge; ways, narrow passages and the
cells at `openings` of `checkScene` stay free. Each is an ordinary piece of the scene with `props.scattered`, until the
creator moves, turns or changes it: then it is theirs. Only scenes of models have it.

```ts
{ id: 'crypt', label: 'Crypt', kind: 'assets', items: crypt, scatter: { label: 'Dressing', on: ['floor'] } }
{ id: 'green', label: 'Trees and stones', kind: 'assets', items: trees, scatter: { label: 'Greenery', on: ['verge'] } }
```

A game can do the same at run time: `scatterOpen({ cells, blocked, openings }, palette, amount, seed)` of `@gm/sdk/proc`.

`rollPool(seed)` lets the creator see where the scenes of the pool turn up, without playing. It draws once as a new run
would and answers what came out; a game without a plan leaves `rows` out:

```ts
rollPool(seed) {
  const order = drawLevels(seed); // yours, with its own random numbers: the run must not move on
  return { label: 'Order of levels', scenes: order.map((id) => ({ id })), gaps: order.length < 5 ? ['Two levels short'] : [] };
}
// With a plan: { label: 'Floor 3', rows: ['S..#', '#...'], scenes: [{ id: 'crypt-hall', cells: [{ x: 1, y: 0 }] }] }
```

`sceneTrail()` draws the way of the last try over the map: who walked or drove it is yours. Note a point every few ticks
in the scene's own cells, and turn it back if the run turned the scene:

```ts
update() { if (tick % 6 === 0 && trail.length < 2000) trail.push(toSceneCell(hero.position)); } // [3.4, 1.9]
sceneTrail() { return trail.length ? { scene: triedScene, points: trail } : undefined; }
```

## Music

A list control of music is a pool. Play the first pick the build carries, and nothing for an empty list or a track that
is not in the build: `src/music.ts` of the templates.

## Prove it

`editorProblems(manifest, controls)` is empty in the build test; `gm qa editor` has no failed row: it places, changes and
undoes in every category, by finger and by mouse.
