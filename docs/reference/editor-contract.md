# The editor contract

What a game declares, and which hooks it implements, so that people can edit it. The host draws everything. Types:
`packages/contracts/src/game-editor.ts`, `editor-categories.ts`, `thing.ts`, `bridge-editor.ts`, `game-runtime.ts`. Three
complete examples (a puzzle, a dungeon, a dialogue game) are in `packages/contracts/test/editor-examples.ts`, where a
test keeps them right.

The editor does not draw every part yet. A part whose screen is still to come is declared and checked the same way, and
the last section lists what is only reserved.

## Rules

1. Where a value is declared says how long it lives. In `controls`: saved in the game. In a chip's `fields`: it travels
   with that thing, scene or fight. In `editor.test`: this test only; it never reaches the design document.
2. A build says what it can do in `ready.editor`. The SDK fills the list from the hooks that exist; a game never writes it.
3. The host sends a message only to a build that names it: an SDK drops a message it does not know without an answer.
4. A wrong declaration stops the build with a reason. A build that slips through still plays; where the host could not
   read its `editor` or `editorCategories` at all, the editor shows the first reason.
5. New manifest data for the editor goes in `editor`, never in a new required field.

## Values

A control and a test value have the same shape: `label`, `help?`, `icon?`, `group?`, `tier?`, `applies?`, `next?`,
`widget`, `default`. A control adds `id`, `scope`, `path` and `below?`.

- `applies`: `live` (default), `next` (from the next floor or round on) or `restart`. `next` needs the game's own word:
  `editor.next`, or `next` on the value. `applyDesign` still answers `live` for it; `restart` answers `restart-scene`.
- `below: { control, by }`: this value plus `by` stays at or below that control's. Both are global sliders or counts.
- A chip's `fields` are still written flat (`{ id, label, kind: 'slider', min, max, default }`) until #4439.

| Widget | Value |
| --- | --- |
| `slider`, `count` | a number |
| `toggle` | a boolean |
| `choice` | one option's value |
| `choices` | several options' values, each once |
| `range` | `[low, high]` |
| `text`, `color` | a string |
| `asset` | a catalogue pick, or a list of them with `list` |
| `table { columns, rowLabel }` | rows. Their number is fixed; keys that are no column are kept. A `share` column is weights and can't be all 0 |
| `curve { min, max, shape?, length, axis?, first? }` | a list of numbers. `length` is a number or `{ control }` |
| `lines { maxLength }` | `{ [lineId]: text }` or `{ [lineId]: { text, speaker } }`, changed lines only. One control per game ([texts](../../packages/sdk/README.md)) |
| `looks { kinds }` | colours by kind and group, control id `look.things` ([recolouring](../../packages/sdk/README.md)) |
| `hd2d` | `{ [sceneId]: document }`, the light of 2D scenes the creator changed. One control per game ([lighting](../../packages/sdk/README.md)) |

`validateValue` checks a value against its declaration, for the editor, the API and the build. `linkedChanges`
(`@ogm/design-log`) gives a change together with all it moves: neighbours of `below`, and a curve whose length changed (its
last value repeats, or it is cut). Pass it the values from before the drag. The API refuses a step that leaves two such
values apart: `value_below`, `value_length`. `moveCurve` gives a curve with one value changed and its `shape` kept.
`setCell`, `shares` and `isLastShare` do the same for the rows of a `table`, `dialValues` and `dialPosition` for a dial.

## Lists of controls

A `controls` chip, a `look` chip and a category's `settings` take `presets` (`{ id, label, values, picture? }`, set in one
step) and `dials` (`{ id, label, targets: [{ control, from, to }] }`, one slider that moves 2 to 8). An `assets` chip takes
`size: [min, max]`, factors for a size handle.

## The `editor` block

| Key | |
| --- | --- |
| `next` | the word for `applies: 'next'`, such as "Next floor" |
| `play` | up to 7 ids kept at hand while playing: global live controls, test values, actions. Such an action also runs in play |
| `tags` | `{ id, label, items? }`: tags the game acts on, `items` limits one to these kinds |
| `test` | up to 12 test values. Ids start with `test.`; `test.safe`, `test.still` and `test.unseen` are toggles that start off |
| `waves` | the arena plays `ArenaPlacement.wave` |
| `moments` | `{ scenario, label }`: the scenarios worth showing to people |

## Placed things

`Thing` holds `name`, `tags`, `group`, `locked`, `size` and `tint`, all optional. Read it with `thingOf(holder)` and write it
with `withThing(holder, change)`; never touch the places themselves.

| Canvas | `thing` | the chip's field values |
| --- | --- | --- |
| level | `entity.props.thing` | `entity.props.data` |
| arena | `ArenaPlacement.thing` | `ArenaPlacement.data` |
| scene | `props.thing` of a tile or object | `props.data` |

A scene piece placed by a card also keeps the card's id in `props.item`, so two cards may share one asset.

The command `entity.transform` takes `thing` and `data` beside `pose` and `scale`. A scene piece's `lockedBy: 'creator'` is
not `locked`: every save by a person stamps it. Scene schemas are strict in every published build, so a new key beside
`props` would make older builds refuse the scene.

## Hooks and messages

| In `ready.editor` | When | Message |
| --- | --- | --- |
| `live` | `liveEdit` and the capability `live-edit` | `mode:edit`, `mode:play`, `scene.apply` |
| `project` | `screenToWorld` | `editor.project` |
| `track` | `worldToScreen` | `editor.track` |
| `pick` | `pick` | `editor.pick` |
| `hold` | `drawHeld` | `editor.hold` |
| `rings` | `drawRings` and `worldToScreen` | `editor.rings` |
| `camera` | `setView` | `editor.camera` with `pan` and `zoom`, in edit mode outside a room |
| `arena` | `editorArena` | `editor.arena` |
| `scene`, `scene.try` | `loadScene`; and `tryScene` | `editor.scene.load` |
| `scene.check` | `loadScene` and `checkScene` | `editor.scene.check` |
| `pool` | `loadScene` and `rollPool` | `editor.pool` |
| `trail` | `loadScene` and `sceneTrail` | `editor.trail` |
| `scene.from` | `tryScene` and `playFrom` | `from` in `editor.scene.load` |
| `scene.here` | `sceneHere`, `liveEdit` and the capability `live-edit` | `editor.scene.here`; `here` in `scene.apply` |
| `action` | `editorAction` | `editor.action` |
| `test` | `setTest` | `editor.test`; `test` in `editor.arena` |
| `time` | the SDK's clock, or `setTime` | `editor.time` |
| `mark` | `rewinds: true` | `editor.mark`, `editor.start { at: 'mark' }` |
| `from` | `playFrom` and `screenToWorld` | `editor.start { at: { x, y } }` |
| `lines` | `lines` | `editor.lines` |
| `line.show` | `lines` and `showLine` | `editor.line.show`, in edit mode only |
| `picture` | the SDK itself; no hook | `editor.picture` |

`editor.test`, `editor.time`, `editor.mark`, `editor.start`, `editor.lines`, `editor.line.show`, `editor.picture` and `editor.scene.check` need edit access. The first four do nothing
in a room. The host asks through the `GameFrame` of `@gm/host`: `supports(name)`, `setTest`, `setTime`, `mark`, `startAt`,
`lines` and `showLine`. The app shows the values in
the gear of a category that fights, and in play those named in `editor.play`, and sends the whole set with the arena's `play`; it passes the other tools on with the
first screen that uses them.

- **Test values.** `setTest` always gets the whole set. The SDK sets the defaults when the arena closes and when a room
  attaches. While one is on there are no saves and no achievements. One set outside the arena keeps them off until a
  reload, also after the person leaves the editor: `save.capture` then answers "a test run is not saved". A screen that
  sets one there, or uses `editor.start`, reloads the game when the person leaves the editor.
- **The place the player stands in.** `sceneHere` answers in live edit: a key that stays the same until the run ends, the
  place as a scene document, where its cells lie in the world (`ground`), and the cells that are `taken` by what the
  document leaves out. Or `{ refused }` in a few plain words. `liveEdit.applyScene(doc, here)` then shows a changed document
  in that place at once and leaves the player, the camera and the run alone; without `here` it means what it did before.
  A change it cannot take is an `Error` with a few plain words: the editor takes the change back and shows them.
  `cellOf(ground, point)` and `pointOf(ground, cell)` from `@ogm/contracts/browser` turn points into cells and back. A
  changed place is saved as a scene, in the game's pool: `from` names the one it came from. The editor knows the things in
  it by their scene units, `object:<id>` and `tile:<layer>:<x>,<y>`: `pick`, `worldToScreen`, `setSelection` and `drawRings`
  use those, and an object keeps its id for as long as the place keeps its key. What the document leaves out is not picked,
  and `screenToWorld` gives no point on a `taken` cell. With a category whose `canvas` is `scene`, the cards, tools and
  Undo then work in the place while no scene is open:

  ```ts
  sceneHere: () => ({
    key: room.id,
    doc: room.doc,
    from: room.savedScene,
    ground: { origin: room.corner, x: [2, 0, 0], y: [0, 0, 2] },
    taken: room.stairs,
  }),
  liveEdit: { applyScene: (doc, here) => (here === undefined ? nextScene(doc) : showRoom(here, doc)) },
  ```
- **Time.** Rates are 0, 0.25, 0.5 and 1; at 0, `step` runs up to 60 fixed steps. It sits beside a pause and the edit hold
  and releases neither. The dt a frame is drawn with
  slows too and is 0 at rate 0; a step draws once. Effects on wall time multiply by `runtime.timeRate`. Every play from the
  editor starts at 1, and the app offers the speeds in a play alone whose build names `time` and whose game fills
  `editor.play`. A game whose engine runs by itself boots with
  `ownLoop: true` and implements `setTime`; the SDK sets `ownLoop` for emulated and imported games.
- **Moments.** `rewinds` promises that `serialize` and `restore` give back this exact moment, not a last checkpoint. The SDK
  marks each time play starts from the editor, and the app when a game starts over in play; when it can't, there is no
  "Again" for that run. In a fight of the arena "Again" is a reset and a new `play`, in every build. After `editor.start`
  nothing is saved until a reload. "Go to" lists `editor.moments`, or else the build's scenarios, the first 12 until the
  creator asks for all. A moment starts the game over at its scenario, without a save, and stays in play.
- **What plays.** `editor.playing` goes from the build to the app, unasked, from the first time the build is in edit:
  `{ music: { control, pick, missing?, vol?, loop? } | null, effects?: [{ control, pick, missing? }] }`, at most four
  times a second and only when something is new. The SDK fills it from the `slot` of `music`, `musicStems`, `play` and
  `playOneOf` (SDK README, "Editor asset slots"). A build that never sends it shows no marks.
- **A drawing.** The app asks `checkScene` 400 ms after the last change to the open scene or its settings, one question at
  a time, in edit only. `{ refused?, at?, openings? }`: the reason, up to 64 cells that cause it, up to 16 where the place
  is entered or left. Cells are whole and the scene's own. It changes nothing and saving never waits for it; whether the
  scene may be in the pool is still what `loadScene` answers. A hook that throws says nothing about the drawing.
- **One draw.** `rollPool(seed)` answers what a new run would pick from the pool: `{ label, rows?, scenes: [{ id, cells? }],
  gaps? }`. `rows` is its plan, up to 64 x 64: `#` closed, `.` open, `S` start, `E` end, a space nothing. Without rows the
  app names the scenes. `gaps` are up to 4 things the pool lacks, in the game's words. The run and its random numbers stay.
- **The last way.** When play ends with a scene open the app asks `sceneTrail()` once: `{ scene, points: [[x, y], …] }`, up to
  2,000 points in the scene's own cells, fractions too. A game that turned or moved the scene turns them back. The line goes
  with the first change, the next play or when the scene closes, and one of another scene is not drawn.
- **A picture.** `editor.picture` answers `{ image? }`: the next frame the game draws, as WebP, 768 px on its longest side. It
  works while the game stands still and holds no input. It is all of the frame, so a place in the frame (`screen`, 0..1) is
  the same place in the picture. Only canvases are in it: what a game draws with HTML is black there. There is none in a room
  and none of a player's own game files. The app asks when a message about a selected thing, a place pointed at or a test
  fight is sent, waits 700 ms, and sends the message without one after that.
- **A spot.** The app has no button for it: Play in the top bar starts a game. In the arena `editor.start` is refused.
  `playFrom` gets the point `screenToWorld` gives there: stand the player on it, still, and refuse with a few words a
  creator understands.

## What the check says

`editorProblems(manifest, controls)` runs in every game build (`gmBuildArtifacts`), in conformance C1 and in the host.

| Code | |
| --- | --- |
| `schema` | a shape is wrong |
| `unknown-control` | a list names an id nobody declares |
| `duplicate` | two entries have one id |
| `default-invalid`, `preset-invalid` | a value does not fit its widget. A default between two steps only warns |
| `dial-invalid`, `below-invalid`, `length-invalid` | a relation names the wrong control, or has no room |
| `start-invalid` | `starts` of a scenes chip: a tile names no item with an asset, a value fits no field, or a shape is empty, over 16 cells, or has a character without a tile |
| `play-invalid` | a control in `play` is not global and live |
| `next-missing` | `applies: 'next'` without a word for it |
| `test-prefix`, `test-default` | a test id without `test.`; a fixed one that is no toggle starting off |
| `lines-many`, `looks-many` | more than one `lines` or `hd2d` control |
| `tag-kind` (warning) | no card places this kind. The game's own design may |
| `unused-control` (warning) | no list shows this global control. Others are properties of the selected thing |

## Reserved

Not built; do not use these names for anything else: message `editor.looks` with support name `looks`; support name `camera`;
widget `attack`; `ArenaPlacement.tested`.
