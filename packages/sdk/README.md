# Game SDK

When `host.capabilities.has('host.pause')`, games can call `host.requestPause?.()` to open the host's pause menu.
The host pauses play and owns resume, restart, and leave; games should not show a second pause screen. Older hosts
and embedded surfaces that do not offer the menu do not advertise this capability.

When `host.capabilities.has('host.menuResume')`, external-game adapters may listen for `gm-menu-resume` on `window`
to deliver the wrapped game's START input after the player resumes from the OGM menu. It fires after the game resumes,
and does not fire for startup or app switching. Map START to `host.requestPause?.()` on those hosts. On older hosts
without `host.menuResume`, pass START directly to the wrapped game.

When `host.capabilities.has('host.runOptions')`, call `await host.runOptions?.({ title, options })` as a run starts
(`options` are manifest `gameOptions` ids). The host shows those options on a sheet with Play; the promise resolves true
on Play, after the chosen values reach `host.settings.onChange`, and false when the player backs out. Hold the run until
it resolves. Without the capability it resolves false at once: show the game's own options screen instead.

## Isometric maps

`@gm/sdk/iso` holds the isometric grid (128x64 diamonds, pieces drawn in four facings): `IsoMap` for Tiled maps,
`TerrainMap` for ground transitions, `assemblyMap` and `buildingLayout` for runs and buildings, and scene documents
(`isoSceneAdapter`, `isoMapToScene`, `sceneToIsoMap`, `sceneDrawList`). It names no pack: a pack adapter adds its
measured facts and passes its own id as `packAdapter`.

## Maps made of cells

`@gm/sdk/nav` answers what every map of cells is asked, for a room, a street or a race track alike, with no engine and no
pack: `parseCells` and `turnCells` to draw one, `boundary` and `verticesForOpenings` for its edge, `regions`,
`checkSpace` and `distances` for what can be reached, `isNarrow` for halls, and `findPath` for the way from one cell to
another. Cells are whole numbers. `skills/gm-level-design/SKILL.md` has an example to copy.

## Editor asset slots

Games may declare a control with `widget: { kind: 'asset', assetKind: 'animation' | 'music' | 'sfx' }`.
Animation values are `{ id, clip }`; music and SFX values are `{ id }`. Add `list: true` for a pool, such as the songs a
floor shuffles: its value is a list of different picks. The creator can take the last track out of a sound slot, so the
game must accept `null` in a single music or SFX slot and `[]` in a pool, and play nothing there. The controls check of
`gm-sdk check` sets both. An animation slot always has a pick.

The game must declare the same shape in its design schema and apply it when the design changes and when play starts.
Selected assets must be available to the game build: adding a card to the allowlist does not include its media. An
animation slot may declare `rigId` to filter cards by their target rig.

A game may name its assets itself with `names: { 't1:pack/track@1': 'Battle 1' }`, by asset id. The editor then shows
that name in the slot, in the asset browser and while it plays, and a search finds both names. Other assets keep the
catalogue's name.

Say for which place a sound plays, and the editor marks its row while it is heard:

```ts
const has = id in files;
audio.music(has ? id : 'default', { vol: 0.4, slot: { control: 'music.floors', pick: id, missing: !has } });
audio.playOneOf(swings, { slot: { control: 'sfx.sword', pick: id } });
```

`control` is the id of the control and `pick` the asset id it holds. Set `missing` where this build has no file for the
pick. When the creator then plays from the editor, the app plays that song with the same `vol` and `loop`, and the game's
own music is silent, so a song that was just picked is heard before the next version. An effect with `missing` only gets
the mark "In the next version". `slot` changes nothing in what the game plays, and in a player's own run nothing is sent.

## What a game promises the editor

`gm-sdk check <game> --editor` also names each thing that cannot be placed, moved or undone, each hook that is missing
for something the game declares, and each setting that does nothing in four seconds of play. `--only <control>` looks at
one setting. Where a setting cannot show in the normal start or in a scenario, say why in `design/editor-check.json`:

```json
{ "noEffectSeen": { "rules.targeting": "only with three or more players" } }
```

An excuse without a reason, or for a setting that works, fails.

## Colours of figures

A game that lists its kinds of figures once lets the creator recolour one kind or a whole group ("all enemies blue") as
an ordinary saved value: seen at once, undone in one press, in the published game after the next publish.

```ts
{ id: 'look.things', label: 'Colours', scope: 'global', path: '/globals/look.things', default: {},
  widget: { kind: 'looks', kinds: [
    { id: 'scout', label: 'Scout', group: 'enemy' },
    { id: 'skeleton', label: 'Skeleton', group: 'enemy', assets: ['t3:game/foe-idle'] } ] } }
```

Groups are `enemy`, `player`, `friend`, `pickup` and `scenery`. The value is `{ "group:enemy": { "tint": "#2f6bff" } }`;
`kind:scout` wins over its group, and `setLook` (`@ogm/contracts/looks`) makes the next value. The SDK takes the value
out of the design before the game's schema reads it, so the game has nothing to add there, and a colour alone never
calls `applyDesign`. The editor has the same value as Colour on a placed thing, where a kind here has the id of its card
or prefab, or its asset in `assets`. Each figure needs one line where it is made:

- three.js, `@gm/sdk/looks/three`: `bindLook(runtime.looks, root, { kind: 'scout', group: 'enemy' }, { skip: ['club'] })`.
  `skip` names parts that keep their colours. The figure gets its own materials, so bind before keeping references to
  them, or pass `own: true` where the game has cloned them already. Call the result when the figure goes. Show hits with
  `emissive`. A `ShaderMaterial` keeps its colour.
- Phaser, `@gm/sdk/looks/phaser`: `bindLookSprite(sprite, { kind: 'scout' })`. Sprites from the pack helpers
  (`createSpriteActor`, `createSpriteActor4`) need no line: list their asset ids in `assets`. The sprite's own tint stays
  free. A fill tint shows a hit on any colour; a multiplied one turns grey on its opposite, such as amber on blue.
  `sprite.texture.key` names the recoloured copy while a colour is on, and copies go when colours change: give an
  afterimage the sheet's own key. `createPhaserGame` hands the looks to the scenes; a game that makes its own
  `Phaser.Game` sets `gm.looks` in its registry to `runtime.looks`.
- One placed thing's own colour: pass its `tint` (`thingOf(placement).tint` from `@ogm/contracts`) in `who`, for
  example `bindLookSprite(actor.sprite, { asset, tint })`. It wins over its kind's and group's. Bind again when it
  changes.

The colour replaces hue and keeps light and dark, so a green goblin turns a clean blue. The API must know the control
before a game that declares it is published: it refuses every edit of a build with a control it does not know.

## Texts a player reads

A game that declares one `lines` control lets its creator change every text in place: what people say, hints, an
announcer, signs. It does four things: give each text an id that never changes, read each text through `say` when it is
drawn, take the changes in `mount` and in `applyDesign`, and answer `lines`.

```ts
import { createLines } from '@gm/sdk/lines';

const lines = createLines([
  { id: 'town.baker.1', text: 'Fresh bread, {name}!', speaker: 'Baker', voiced: true },
  { id: 'hint.rows', text: 'Clear {count} rows.' }, // nobody says a hint: no speaker
]);

// controls: { id: 'words.lines', label: 'Lines', scope: 'global', path: '/globals/lines',
//             widget: { kind: 'lines', maxLength: 90 }, default: {} }
// the value is at the control's `path`; do this in mount and in applyDesign, then draw the open text again
lines.change(design.globals.lines);
box.textContent = lines.say('town.baker.1', { name: player.name });
if (!lines.isChanged('town.baker.1')) playRecording('town.baker.1');

// on the game's instance; the second argument is what is on screen now
lines: (ids) => lines.list(ids, dialog.openIds());
```

Two more hooks are optional. With `pick`, a tap on a person, a sign or a radio shows what it says; with `showLine`, a
button shows any line without playing up to it.

```ts
// what stands at this point of the frame, with the ids of its lines; `worldToScreen('npc:baker')` puts the ring under it
pick: (x, y) => [{ id: 'npc:baker', kind: 'entity', prefab: 'baker', name: 'Baker', lines: ['town.baker.1'] }],
// edit mode only: a look at the text, no step of the story and nothing in the save; gone again when play goes on
showLine(id) {
  dialog.look(lines.say(id));
  return { ok: true }; // or { ok: false, reason: 'Not on this map' }
},
```

A three.js game adds them to the shared answer of `editorProjection` (`@gm/sdk/three`):
`pick: (x, y) => view.pick(x, y).map((thing) => ({ ...thing, name: nameOf(thing.id), lines: linesOf(thing.id) }))`.

`maxLength` is the longest text the smallest box holds. A text is never HTML: draw it as text. Keep the ids when the
words or the code move, or a creator's change no longer finds its line; the editor then lists it under "Not in the game
now". Where `{name}` has no value it stays as written. Undo, limits, the search and the keyboard are the editor's.

## UI sprite measurements

In draft builds, canvas and WebGL UI renderers can report visible sprites to the shell's distortion gate with
`@gm/sdk/debug`. Call `beginImageDraws()` at the beginning of each UI frame, then call
`reportImageDraw({ id, file, source: { width, height }, drawn: { width, height } })` for each sprite. Source dimensions
describe its sampled rectangle; drawn dimensions are CSS pixels. The capture reads the latest frame through
`window.__gm.imageDraws()`. Call `beginImageDraws()` even when a frame has no UI sprites, so a visible canvas can be
verified as having no sprites to report. Do not report world textures, and omit the instrumentation from published builds.
Mark a WebGL canvas that contains only game-world rendering with `data-gm-world-canvas="true"`; never use this marker on
a canvas that contains UI. Canvas 2D `drawImage` calls are also inspected by the capture, including unreported draws.
For WebGL UI, use a separate canvas from the world, give it a unique DOM id, and include that id as `canvasId` in each
report. Draw sprites as quads after `beginImageDraws()`. The capture compares each canvas's quad count against its
reports and reports unsupported geometry explicitly. Clear the full color buffer before each new WebGL UI frame so
coverage cannot discard a still-visible draw from an earlier frame.

## Shared player settings

The host owns the settings menu. Subscribe with `host.settings.onChange` and pass the received settings to
`audio.applySettings(settings)` so sound and music levels are applied independently. Existing builds that select only
`mute` and `volume` must forward `musicVolume` too. Handle `textScale` and `reduceMotion` in the game UI.
The optional `touchSide` setting selects the side for host-drawn touch buttons; the host mirrors the controls, so games
should not reposition them themselves. Older hosts omit it.

Games may declare `gameOptions` in their manifest, for example
`[{ "id": "hints", "label": "Hints", "kind": "toggle", "default": true }]`. The host presents these options and sends their values
in `settings.gameOptions`. Options can also be `choice` (with labelled `choices`) or `number` (with `min`, `max`, and `step`); subscribe to settings and apply them in the game. Options are stored per game on the device.
When the player changes one of these options inside the game, report it with
`host.events.emit('gameOption', { id, value })` so the host stores it and shows it on its Game options page; the player's
latest pick wins wherever it was made. Hosts that take it advertise the `events.gameOption` capability. Send it only for
the player's own change, never at boot or when applying `settings.gameOptions`.
Once the save is loaded, say what it holds for each of these options with
`host.events.emit('gameOptionSaved', { id, value })`, and only if the save holds one. The Game options page and the
run-start sheet then show it on a device where the player set nothing yet. The host doesn't store it or send it back.
Both `musicVolume` and `gameOptions` are optional for compatibility with older hosts.
The emitted JSON Schema checks option structure; cross-field checks for unique IDs, valid defaults, and number steps
are enforced by the Zod manifest validator used by the SDK and host.

Games with `saves: true` write an automatic save. Set `manualSaveSlots: true` in the game manifest to offer slots 1–3
under **Menu → More → Saves**. **Save here** writes the running game's state to the chosen slot. Routine saves continue
to update Auto save.
For games declaring manual slots, the SDK captures a small image of the largest game canvas when the browser permits
it. Saves remain usable when no canvas image is available, such as a tainted or discarded WebGL buffer. Automatic
restore requires a build that can hold startup. For older synchronous builds that support the hold, startup accepts a
restore acknowledgement without a save payload. Loading a slot during play requires an acknowledgement containing the save.

Implement `GameInstance.onStartupRestored(save)` to select a renderer from restored state. The SDK calls it
synchronously once after the startup save has been migrated and applied, before acknowledging the restore to the host.
On a fresh launch, choose the default renderer during startup. Use `restore` or `restoreAsync` to apply save data.

Imported games can keep native save files in an OGM bundle using `packImportedSave` and `unpackImportedSave` from
`@ogm/contracts/browser`. The adapter supplies only its declared save/config files, with relative paths, and declares
the same `importedSave` compatibility facts in the manifest. Do not include licensed game data, executables, or caches.
The bundle checks each file and its manifest; paths must be portable, unique, and free of traversal. It is limited to
256 files and 8 MiB decoded, including the manifest. Uploads are limited to 8 MiB plus 128 KiB compressed. The service
also limits retained save data to 256 MiB per player/game, 512 MiB per player, and 2 GiB per instance.

For a native asynchronous save, implement `serializeAsync` and, when needed, `restoreAsync` on the game instance.
`serialize` must still return the last complete safe snapshot and its schema version. Flush the upstream filesystem at
a completed native checkpoint before resolving `serializeAsync`. Hold the native engine's file-reading/start step until
`restoreAsync` has installed the files; the host waits for hydration before resuming play. For an upgrade, declare the
exact previous compatibility facts in `importedSaveMigratesFrom` and implement `migrate` or `migrateAsync` for the
previous schema. A successful migration retains its source revision for rollback. Different branches or incompatible
formats cannot silently overwrite one another; a migration must name the revision it replaces.

The player saves to an account-, game-, and branch-scoped local outbox first and retries uploads when it reconnects.
A branch can hold up to 32 MiB of pending compressed snapshots. When it is full, new writes fail with
`QuotaExceededError` and existing snapshots remain intact until they synchronize or are explicitly resolved.
Hosts can suspend background sync with `SaveClient.suspend()` while retaining the live game's revision baseline;
call `resume()` and reacquire the play lease before resuming synchronization.
A local legacy JSON save may expand to at most 64 MiB when read; imported bundles use their 8 MiB decoded limit.
A conflict keeps the cloud head and a local copy. Hosts integrating their own import/export controls can use
`SaveClient.conflictCopies`, `loadLocal(slot, key)`, `discardConflict`, `retry`, and `lease(true)`; `loadLocal` returns
the bundle bytes, and `unpackImportedSave` returns its original files. Discard and lease takeover are explicit actions.
The current slot menu does not yet expose conflict-copy export/import controls.
`SaveClient.loadRevision(slot, revision)` reads a retained rollback revision without changing the cloud head;
choosing that revision for play or migration is an explicit host action.
After `SaveClient.load()` returns and the game has successfully applied the returned state, call
`adoptRevision(slot, result.revision)` before writing from it. A failed restore must not advance that baseline.
For a local snapshot, call `confirmLocal(slot, save)` after restoration; merely inspecting `loadLocal()` never adopts it.
Integrators upgrading from an older SDK can inspect `await (await Outbox.open('ogm-saves')).legacyRecords()` for
unattributed queued records. Their gzip bodies remain local; export and attribute them explicitly before importing into
an account. They are never automatically replayed under whichever user happens to sign in.

To let players change keyboard controls, declare the complete code-to-action `controlBindings` mapping in the manifest,
matching the mapping passed to `runtime.attachInput`. The shared menu sends `keyboardBindings`, and the runtime applies
them to its keyboard input. Games using their own input handling must apply that field themselves. Escape remains a host
hotkey and cannot be rebound in the shared menu. List any additional `runtime.attachInput` hotkeys in the manifest's
`controlReservedKeys` array so the menu does not offer them as bindings.

## Mouse button bindings

Pass an optional `pointer.buttons` map in the `runtime.attachInput` mapping, for example
`pointer: { buttons: { "0": "attack", "2": "dodge" } }`. Keys are `PointerEvent.button` numbers;
the SDK suppresses the canvas context menu when button 2 is bound. Touch pointers do not trigger these bindings.
A button press and release between fixed input samples is delivered as a press in the next sample.

## Lazy asset groups

Register assets with `--phase lazy:backdrop-nim`; unmarked assets belong to boot. During the match countdown, call
`await assets.loadGroup('backdrop-nim', ({ loaded, total }) => updateProgress(loaded, total))` before using the backdrop.
Repeated calls reuse the loaded group; call `assets.unloadGroup('backdrop-nim')` when the match ends to release the SDK's
in-memory file and model cache. Lazy budgets default to 1.5 MiB mobile and 4 MiB desktop per group. Override byte limits
in `.gm/game.json`, for example `{"budgets":{"lazy":{"backdrop":{"mobile":1572864,"desktop":4194304}}}}`;
the `backdrop` entry applies to `backdrop-*` groups, and an exact group name takes precedence.

## Trusted host origin

Set the optional game-manifest `hostOrigin` to the exact HTTP(S) origin allowed to frame a build. `boot` prefers an
explicit `BootOptions.hostOrigin`, then the manifest value, and otherwise keeps the referrer-derived fallback for
existing builds. Paths, credentials, query strings, and fragments are not valid origins.

## Narration

Narration manifest entries use this shape:

```ts
type NarrationManifestEntry = {
  kind: 'narration';
  key: string;
  audio: string;
  alignment: string;
};
```

Load the two signed asset URLs after creating the SDK audio instance, unlock audio from a user gesture, and play on
the voice bus:

```ts
import { createAudio, SpokenText } from '@gm/sdk/audio';

const audio = createAudio({ rng });
await audio.unlock(); // Call from a user gesture.
const line = await SpokenText.load({ key, audioUrl, alignmentUrl });
line.play({ onSentence: (_index, sentence) => showCaption(sentence) });
```

Use `SpokenText.fromText(text, lang)` when rendered audio is unavailable. It keeps sentence callbacks and uses the
browser's `speechSynthesis` voice.

Preload packed cues before a busy scene and avoid an immediate repeated sample when choosing a variation:

```ts
await audio.preload(['theme', 'pickup-a', 'pickup-b']);
audio.playOneOf(['pickup-a', 'pickup-b'], { pan: -0.4 });
```

`pan` ranges from `-1` (left) to `1` (right); values outside that range are clamped. `playOneOf()` does not repeat the
same choice twice in a row when the candidate list stays the same.

Loop stems can share a fade and loop range while keeping independent gain and pan:

```ts
audio.musicStems(
  [
    { id: 'drums', gain: 0.7 },
    { id: 'melody', gain: 0.35, pan: 0.2 },
  ],
  { fade: 1.2, vol: 0.45, loop: [8, 40] },
);
```

For pattern songs, `audio.song(song, { onBar })` reports 1-based bar numbers and wraps them at `loopBars`; stopping the
returned handle clears the callback.

Shape the shared music bus without constructing another audio graph: `audio.musicBus.lowPass(1_200)` softens the
music, `duck(0.25)` lowers it under voice or a major effect, and `unduck()` restores it. Trailer captures preserve
these controls with the other music bus automation.

## Editor integration

Games describe their palette in the manifest: categories have an `id`, `label`, and `kind`; items name a `prefab`,
`label`, and category id, with optional `thumbnail`, `tag`, and `hint`. The host owns the palette UI. Use stable prefab
and category ids so the same editor can present a game's items without game-specific controls.

The host stores edits as design transactions and sends the resulting document and patches as `design.apply`. Implement
`GameInstance.applyDesign` to apply the validated document to the live game. A global control's value arrives at the
`path` the control declares, in the document and in the patches. Creator-placed entities use `origin: 'creator'` and
`props.pose.position`; transforms update `props.pose` and removal removes the entity. A game that keeps older design
data should continue to read it when adding support for these editor poses. Selection and placement validation reach
the optional `setSelection`, `pick`, and `validatePlacement` hooks; implement those hooks for the items the game
exposes. The host's selection and camera messages are not themselves persistent design changes.

For a camera-based editable surface, add `editor.project` to manifest capabilities and implement
`screenToWorld(nx, ny)` on the instance. The host supplies normalized frame coordinates; return a world-space position
or `null` when the ray misses. The editor uses the result for placement and translation, preserving negative world
coordinates. Games without the capability retain the legacy logical-coordinate mapping.

Implement `worldToScreen(id)` to say where a design entity or an arena placement is, as 0..1 of the frame, or `null` when
it is out of view. The SDK advertises the hook when the game is ready. While the editor is open it asks about what is
placed with `editor.track`, and the SDK reports the things that moved with `editor.screen`.

To draw a thing while the creator drags it over the game, implement `drawHeld(thing)`; see
[the held thing](../../skills/gm-tunables/references/held-thing.md).

To draw the ring under a selected thing on the game's own floor, behind the thing, implement `drawRings(rings)` beside
`worldToScreen`; see [the rings](../../skills/gm-tunables/references/rings.md). Without it the editor lays its ring over the
picture.

### Tests, time and moments

What a game can declare for its editor, and every hook, is in
[the editor contract](../../docs/reference/editor-contract.md). At `ready` the SDK sends the list of what this build can do,
worked out from its hooks. A game that runs on `runtime.onStep` gets slow, pause and single steps without any work; one
whose engine runs by itself boots with `ownLoop: true` and implements `setTime`. The dt of
`runtime.onFrame` slows with the clock and is 0 while it stands still; one step draws once. Move effects by that dt, or
multiply what runs on wall time by `runtime.timeRate`. In a scene of `createPhaserGame` the tweens, timers and animations
slow by themselves.

**Settings while playing.** Name up to seven in `editor.play`: the ones a person has to feel, such as speed, damage or
hearts. In play they are behind one small button. A change reaches `applyDesign` in the run that is going on, so return
`live` and start nothing again. Test values show there during an arena fight. A game's own button runs in play too when it
is named there: `editorAction` is then called with the game running.

```ts
editor: { play: ['hero.hearts', 'hero.damagetaken', 'test.safe', 'arena.spawn'] }
```

**Switches for one test.** Declare them in the manifest's `editor.test` and implement `setTest(values)`. The arena's gear
shows them under "Only this test", and they stay on from one try to the next.

```ts
// manifest
editor: { test: [
  { id: 'test.safe', label: "Can't die", widget: { kind: 'toggle' }, default: false },
  { id: 'test.still', label: 'Enemies still', widget: { kind: 'toggle' }, default: false },
  { id: 'test.unseen', label: 'Ignore me', widget: { kind: 'toggle' }, default: false } ] }
// game
setTest(values) { cheats.safe = values['test.safe'] === true; cheats.still = values['test.still'] === true; }
```

- `test.safe`: the player takes hits but does not lose. `test.still`: enemies neither move nor attack; they can be hit.
  `test.unseen`: enemies act as if the player were not there. Declare only what the game does.
- `setTest` gets every value each time, before the fight starts or while it runs. Change nothing else in it: the fight goes
  on.
- A test changes nothing in the story: no unlocks, no quest steps, no records. The SDK takes a snapshot before the first
  fight. When the arena closes it calls `editorArena({ phase: 'close' })`, gives `setTest` the defaults, and then calls
  `restore`.
- The one card of a Test button comes with the position `[0, 0, 0]`, which means no place: put it where a fight starts.
- "Clear all" sends `edit` with an empty layout, or `play` with one while the fight runs.
- `testRun` of `@gm/sdk/core` does the phases and reports each try, so the chat can tell how often the person lost:
  [example](../../docs/reference/editor-arena.md#one-test-run).

**Waves.** Declare `editor: { waves: true }` and the properties of a placed enemy get a "Wave" row, 1 to 20; each
placement then has its `wave`, absent for the first. `arenaWaves(layout)` of `@gm/sdk/core` gives the ids of each wave in
order, and a wave nobody is in is skipped:

```ts
arenaWaves([{ id: 'a', wave: 3 }, { id: 'b' }, { id: 'c', wave: 3 }]); // [['b'], ['a', 'c']]
```

- While editing (`edit`) show every wave, so each thing can be moved.
- `play` starts with the first wave. The next comes about a second after the last enemy of this one is down. `reset`
  starts at the first again.
- A wave's spot that is taken by then becomes the nearest free one.

### Opening saved scenes

Implement `GameInstance.loadScene(head, fields)` to open a saved scene (`head` is `{ rev, doc }`) from the editor's scene
list. The SDK advertises the hook when the game is ready. Apply the document to the running game synchronously. The game
owns its save and design state.
A scene-load request can contain up to 16,777,216 serialized characters, including the scene head and its envelope.

`fields` holds the creator's values for the scene fields the game declares (a `kind: 'scenes'` chip in
`editorCategories`), by field id: `{ type: 'room', theme: 'crypt', floors: [2, 3], chance: 35 }`. A value nobody set is
absent, so fall back to the default you declared. Check each one: the declaration may have changed since it was saved.

The hook is also the game's own check of the scene. Return nothing when the scene may play. Return
`{ refused: 'door not connected' }` for one you can show but not play: it stays a draft, out of the pool, and the creator
reads those words on it. Throw, before replacing the current scene, only when you can't show it at all.

Implement `GameInstance.checkScene(doc, fields)` to show the creator, while they draw, where the trouble is. It is asked
once after a change and answers `{ refused, at, openings }`: the words of `loadScene`, the cells that cause them, and the
cells where the place is entered or left. All three are optional, and an opening that is also in `at` leads nowhere. It
only looks: what is shown, the pool and the run stay as they are, and a slow question such as "does it fit anywhere" stays
in `loadScene`. `checkSpace` of `@gm/sdk/nav` finds what nobody can reach, for a room, a town block or a piece of track:

```ts
checkScene(doc) {
  const { cells, blocked, openings } = readDrawing(doc); // yours: which pieces are ground, stand on it, or lead out
  const { cutOff, loose } = checkSpace({ cells, blocked, openings });
  if (loose.length) return { refused: 'the finish is not on the track', at: loose, openings };
  return cutOff.length ? { refused: 'part of it is closed off', at: cutOff, openings } : { openings };
}
```

Implement `GameInstance.tryScene(head, fields)` as well for the editor's Try it button, which only builds with the hook
get. Start a fresh run that holds this scene for certain, whatever its own odds and floors say, with the player in it or
at its door. It is called in edit mode and play follows, unless you return `refused`. Back in edit mode, show the scene
last opened again.

`host.scenes.list()` returns the game's pool with each scene's `fields`, and `host.scenes.read(entry)` the listed
revision. Older hosts leave `fields` out.

### Live play and edit

Games can opt into the live-edit bridge by declaring `live-edit` in their manifest capabilities and implementing both
`GameInstance.liveEdit.setMode(mode)` and `GameInstance.liveEdit.applyScene(doc)`. The SDK advertises the capability
only when both hooks are present. The app's play/edit controls must also support the bridge before creators can use it.

The host sends `mode:edit {}` and `mode:play {}`. The SDK replies with
`mode.changed { mode: 'edit' | 'play', ok, error? }`, using `replyTo` to identify the request. In edit mode, the SDK
holds its fixed-step clock without calling the lifecycle pause hook; the game keeps rendering and controls its ambient
animation. `setMode` must also stop any simulation the game runs outside that clock. A separate lifecycle or network
pause remains in effect when edit mode ends; game-owned simulation must respect those separate pauses too. If a mode
hook fails or a live hook does not finish, the SDK disposes the game because its state can no longer be confirmed.
Live edit starts only outside a multiplayer room. Close an active Arena session before returning to Play.

The host sends `scene.apply { doc: SceneDoc }` while the edit hold is active. The SDK validates the scene and replies
`scene.applied { ok, error? }`. The game should validate its own assets and apply the scene in place, leaving the old
scene intact if it rejects the change. Both hooks may return a promise. The SDK processes live mode and scene requests,
design updates, scene loads, editor actions, and arena operations in order; acknowledgements follow the corresponding hook. A scene update has the
same 16,777,216-character envelope limit as a scene load. Existing `design.apply` transactions carry entity edits.
Hooks must finish within eight seconds; preload assets before a transition or scene update.
The host bridge coalesces pending snapshots and waits for the latest confirmed scene before returning to Play.

## LÖVE games

A game on the LÖVE preset gets its editor values and buttons in Lua. Pass them to `bootLoveGame`:

```ts
bootLoveGame({ config, manifest, build, design: { schema: designSchema, controls } });
```

`schema` gives the design its defaults. Only `global` controls are sent. Buttons are the manifest's `editorPanels`
actions. The game reads both in a port file, so its own files stay as the author wrote them:

```lua
if love.ogm then
  love.ogm.onDesign(function(design, changed)
    Rules.ROUNDS = design['rules.rounds']
    love.ogm.set(Player.new, 'SPEED', design['player.speed'])
  end)
  love.ogm.onAction(function(id) if id == 'player.heal' then player:heal() end end)
end
```

- `love.ogm.design` holds each control's value under its id, from the first line of `main.lua`.
- `love.ogm.onDesign(callback)` calls `callback` at once with every control, then after each change and undo.
  `changed[id]` is true for each control that changed. Every change applies live.
- `love.ogm.onAction(callback)` receives the id of each pressed button. Without one, a press only logs a warning.
- `love.ogm.set(fn, name, value)` gives a new value to a local that `fn` reads from outside itself, such as a file's
  `local SPEED = 5`, for every function that shares it. It returns false, with a warning, when there is none.
- A change to a paused game draws one picture with `love.draw`. No update runs and the game's clock does not move.
- Text arrives as data, never as code. An unpaired UTF-16 surrogate arrives as U+FFFD.
- An error in a callback is logged with the control's id, and the game goes on.

Saving works as it does without an editor.

## Editor camera

The host sends `editor.camera { mode: 'follow' | 'free', target?: entityId }` (a room watcher's Follow/Free toggle).
Any role may send it: the camera is presence, not design state. `boot` hands it to `GameInstance.setCamera(mode, target)`
and answers `error { code: 'unsupported' }` when the game has none; throw for an unknown `target`.

- `follow`: the camera tracks `target`, or the game's default player when it is absent.
- `free`: the editor pan/zoom (`EditorCamera` in 3D, `PhaserEditorCamera` in 2D): wheel zoom (and pinch in 3D),
  middle/right-button or touch drag to pan.

The editor's Hand tool sends `editor.camera { pan: [x, y], zoom }` instead, to a build that names `camera` in
`ready.editor`: one with `GameInstance.setView(view)`. It is the whole view each time, in shares of the frame:
`screen' = 0.5 + (screen - 0.5) * zoom + pan`. `boot` passes it on only in edit mode outside a room, and gives the game
`{ pan: [0, 0], zoom: 1 }` (home) by itself when play starts or a room attaches. The helpers of `@gm/sdk/camera` do the
work:

- three.js: `viewThree(camera, view)` on the camera that draws, and again when another camera takes over. It uses the
  camera's view offset, so a game that sets its own can't use it.
- Phaser: `const show = createPhaserView(camera, restore)`, then `show(view)`. Away from home the camera's bounds and
  follow are off; home puts zoom, scroll and bounds back and calls `restore`, where the game starts its follow again.

Obey `mode` only in edit mode; play mode keeps the manifest rig. `templates/game-2d` and `templates/game-3d` show both.

## Editor lighting (HD-2D)

A game that runs `createHd2d` from `@gm/sdk/hd2d` gets the map maker's lighting panel with no code of its own. The
facade links itself to `boot`, which reports the running scene's HD-2D document, biome and weather to the host as
`hd2d.scene` (`doc: null` once it is disposed) and again after every change. The host sends edits as
`hd2d.apply { doc, weather? }`: the facade validates the document and calls `applyScene`, and `weather` previews the
scene in that weather (`lighting.setConditions`). An invalid document answers `error { code: 'hd2d_rejected' }` and the
scene keeps the old one (the host leaves the game running); a scene without HD-2D answers `error { code: 'unsupported' }`. Like `design.apply`, only an owner or editor
may send it. When two scenes overlap, the newest `createHd2d` is the one the editor edits.

To have that light saved like any other setting, declare one control and name the scene:

```ts
{ id: 'look.scenes', label: 'Light', scope: 'global', path: '/globals/looks', widget: { kind: 'hd2d' }, default: {} }
createHd2d({ phaser: { scene } }, config, { id: 'forest' });
```

The value holds a whole document for each scene the creator changed, by `id`: at most 40, of 16 KB each and 96 KB
together. The SDK takes it out of the design before the game's schema reads it. The scene starts with the saved document
in place of `config`, whether the design came before it or after, follows each change, and has `config` again once it is
taken off. A document the SDK can't read is left out with a warning. `applyScene` still draws what the game gives it, so
don't name a scene that computes its light as it plays, nor one from a map, whose light is in the scene's own document.
`hd2d.scene` then also carries `id` and `base`, the game's own document. As with colours, the API must know the control
before such a game is published.

The editor shows that light in a `look` chip and saves it there. A scene without an `id`, or a game without the control,
has no light section: a change to it could not be kept.

## Authority modes

A game declares who simulates in its manifest:

```json
{ "net": { "authority": "per-seat", "maxSeats": 4 } }
```

- `'host'` (default, and what a manifest without `net` means) keeps the v1 path: the primary seat's browser runs the
  only simulation, sends a snapshot every third step (20 Hz), and peers draw 100 ms behind and interpolate.
- `'per-seat'` makes every seat simulate the whole game at the fixed 1/60 s step. Every seat applies every input, its
  own included, at least `net.inputDelayTicks` (default 3, 2–8) after it is sampled, with no round trip. A tick runs
  only once every seat's input for it has arrived, and no tick is ever skipped, so a slow link or machine slows the
  match for everyone instead of splitting it in two. The seats tell each other how early their
  input arrives, and each lengthens or shortens its own delay to just what the others need (up to 30 ticks,
  `localResponseMs`); `stalls` counts the waits. The owner's `capture({ seat })`
  is published at `net.seatStateHz` (10 Hz) and `digest()` is folded into a shared checksum at 2 Hz. If either
  disagrees, the seat holds, asks for a copy and restores it on the tick it was taken; four inside a minute report the
  seat `desynced` and stop the repairs until the minute has passed. A published slice that arrives late only shows
  the difference; it is never put in place. A value in `capture({ seat })` that `digest()` leaves out gets one repair.
- `'rollback'` is reserved: a manifest that declares it refuses to boot until its engine lands.

`gm.net.mode` is the gate for anything mode-specific; `gm.net.role` keeps its v1 editor-session meaning and is not a
per-seat authority signal. The per-seat surface is `localSeat`, `primarySeat`, `epoch`, `tick`,
`started`, `waiting`, `onSeats`, `onStart`, `now()`, `frameFor(seat, tick)`, `rng('shared' | seat)` and `digest()`,
plus the `net.*` counters in `renderInfo().net`.

When a per-seat match holds a tick for missing or offline seats, `gm.net.waiting` returns
`{ seats, waitingMs, sinceMs }` (read-only, seat indices ascending), and `null` as soon as ticks run again; it never
affects ticks, inputs or checksums. `describeWaiting(gm.net.waiting, gm.net.seats)` from `@gm/sdk/net` applies the
shared display thresholds (`WAIT_RING_AFTER_MS = 300`, `WAIT_LABEL_AFTER_MS = 1000`): nothing under 0.3 s, a loading
ring from 0.3 s, and `"Waiting for <player>"` from 1 s. The SDK has no shared pause or connection overlay, so games or
the host draw it themselves — keep the text in a polite live region (`aria-live="polite"`) and respect
`prefers-reduced-motion` on the ring.

For a connected per-seat room, call `gm.net.setReady(true)` when the local player is ready (or `false` to withdraw
readiness), then have the primary call `gm.net.requestStart()`. The room checks membership, readiness and primary-seat
authority before it broadcasts `onStart`; these calls do not create or join a room.

When a match is over, call `gm.net.requestEnd()` on every seat. The room closes the match and keeps the seats, and only
then accepts the next `requestStart()`. Every seat's readiness starts over, so call `setReady(true)` again. Only the
primary seat's call counts, repeated calls are harmless, and outside a running room match it does nothing. If the call
can come late, keep the match's `gm.net.epoch` and pass it, `gm.net.requestEnd(epoch)`: a late call then never ends
the next match.

In a per-seat match, call `gm.net.between(true)` when nothing the local player steers is moving, as when a piece has
landed and the next one has not appeared yet, and `gm.net.between(false)` when it moves again. The match then catches
up with the other seats only in those gaps, so a falling piece never speeds up, and it stretches such a gap a little for
a seat that is behind instead of holding in the middle of a fall. Only when ticks run changes, never what is in them. A
game that never calls it plays as before, and so does one that names no gap for 10 s or falls 1 s behind.

Use `gm.net.primarySeat` to identify the room's elected primary: the editor's `role` can belong to a different session.
Before a match it is `null` when no connected seat is eligible. During a match it retains the room's last elected
primary until the room elects another; `onSeats` fires when that primary changes.

Games can request a room with `await gm.net.createRoom(maxPlayers)`, which returns its link, `<app>/<game>/join/<code>`:
show the six-character code for a player to read out, and copy the link. `await gm.net.joinRoom(invite)` takes a link or
a code as the player typed it. The host authenticates both operations and keeps the room grant out
of the game. `gm.net.inRoom` reports whether a room is attached; call `await gm.net.leaveRoom()` to leave. Requests
reject on failure, disposal or timeout. The code lets any signed-in player who may play the game into the room until it
ends, so share it only with the intended players.

A per-seat manifest must implement `MultiplayerHooksV2`: `capture({ seat })` returns that seat's owned slice and
`capture({})` the shared one, `restore(snapshot)` applies exactly the slice it is given, and `digest()` returns
integers in canonical order — seats ascending, entity ids sorted by code unit, positions quantised with `toUnits`
(1/256 of a unit). Declaring the mode without those three hooks throws `ModeMismatchError` (`MODE_MISMATCH`) from
`boot` instead of silently running host authority.

## Scenery data

A game can keep `scenery.json` at its root. Version 1 records placed asset IDs and transforms, terrain bands, a lighting
preset, and camera framing. IDs must appear in `assets.lock.json`; the build validates the file and publishes it beside
the game. `gm scenery list`, `gm scenery add <id> <asset-id> --position x,y,z`, and `gm scenery move <id> --position
x,y,z` read and update the same file. `gm scenery render --out scenery.png` captures a standalone still using the locked models, even before a game build exists.

`@gm/sdk/scenery` exports `createScenery` for a Three.js group, `frameScenery` for a camera, and `SceneryHistory` for
undoable edits. `createSceneryController` swaps the rendered group when an edit finishes loading, ignoring stale loads. Pass a `loadAsset` callback that supplies a fresh object for each placement. Declare the game's world-space
X/Z play-area rectangle to omit any item or terrain segment whose bounds intersect it. The renderer owns terrain geometry
and materials; the caller owns loaded assets and is responsible for disposing the group when finished.

For the shared editor, `sceneryPalette` supplies the scenery categories and lock-filtered prefabs.
Pass each model's lockfile SHA as `sha256` to allow the editor to render its thumbnail only from matching locked bytes.
`sceneryToDesign` imports scene settings and placements into a design document using caller-supplied stable entity IDs;
`sceneryFromDesign` validates the effective document against the lock and produces the scene file format. Pose yaw is
stored in degrees in the editor and radians in scenery data. These adapters do not themselves persist transactions.
The Water tab paints grass, path, and water bands; each stroke is one undoable edit. Games that accept these edits
declare the global `scenery.terrain` custom control shown by the 3D template, so terrain survives a build switch.

### Painted scenes

Lock the backdrop and each transparent cut-out image as separate assets. Add their IDs to `scenery.json`:

```json
{
  "version": 1,
  "dimension": "2d",
  "viewport": { "width": 640, "height": 480 },
  "backdrop": {
    "assetId": "forest-background",
    "landscape": { "fit": "cover", "anchor": [0.5, 1] },
    "portrait": { "fit": "contain", "anchor": [0.5, 0.5] }
  },
  "items": [
    {
      "id": "oak-1",
      "assetId": "oak-cutout",
      "position": [240, 180, 0],
      "rotation": [0, 0, 0],
      "scale": [1, 1, 1],
      "layer": "mid",
      "parallax": 0.5
    }
  ],
  "terrain": [],
  "lighting": "warm-forest",
  "camera": { "position": [0, 0, 1], "target": [0, 0, 0], "zoom": 1 }
}
```

Set `dimension` to the game's dimension, so the no-build editor can offer models in a 3D scene before one is placed.
Set `viewport` to the game's logical size; the 2D template and no-build preview default to 640×480. The fit rule is
chosen by display aspect; anchors range from 0 (left/top) to 1 (right/bottom). Item positions and
image dimensions use game pixels, centred on the item; Z orders items within each back/mid/front layer. Scale multiplies
the image's intrinsic size, rotation Z is in radians, and parallax is the fraction of camera movement applied to the
item (1 follows the world, 0 stays fixed). The backdrop always stays behind the items. The editor can swap a locked
image as the backdrop and move, scale, delete, change depth, or adjust parallax on each cut-out. Once a game has wired
the shared renderer, changing this file and its lock changes the scene without changing game code.

For Canvas games, load each referenced image from the asset loader, put its source and intrinsic size in a map, and
call `drawPaintedScenery(context, sceneryFromDesign(doc, lockedAssets), images, viewport)` before drawing gameplay.
The viewport supplies logical width and height, optional physical `aspect`, and optional camera displacement. Phaser games can use
`createPaintedScenery` from `@gm/sdk/phaser`: supply the scene and a function resolving locked IDs to asset URLs,
call `update` when the design changes, `resize` when the viewport changes, and `dispose` on scene shutdown. See the
2D template for the game lifecycle integration. Games must preserve scenery globals and entities in their design
schema and expose picking and placement for the shared editor.
For games mixing world-space models with screen-space sprites, `screenToWorld(nx, ny, prefab)` receives the optional
prefab being placed or moved. Use it to select the appropriate projection; existing games may continue accepting only
the first two arguments.

Workers can reconcile creator edits by saving the latest `gm design current --json` result and running
`gm scenery sync --design <snapshot.json>` before changing `scenery.json`. Sync replaces the scene file with the
validated scenery in that snapshot; obtain a fresh snapshot first.

A game can opt in by declaring `scenery` in its manifest capabilities. The Vite artifact plugin maps
`scenery.json` into the build's design document with stable entity IDs (or initializes empty scene settings when the
file is absent). The 3D template demonstrates loading each locked model with `AssetLoader.object`, applying design
updates through the scenery controller, and protecting the game's play-area rectangle.

## Haptics

Call `host.haptics.pulse('light' | 'medium' | 'heavy')` for a short response, or pass an array of up to five integer millisecond durations (0–100 each), alternating vibration and pauses. The shell rate-limits requests and respects its haptics and reduced-motion settings. Older shells without haptics support silently ignore requests. Playback requires browser support and user activation; unsupported devices silently do nothing. iOS Safari does not expose the Vibration API, and its native switch feedback is not a reliable programmable fallback.

## HUD in the editor

Mark the HUD with `data-gm-hud` (hearts, counters, on-screen buttons the game draws itself). The SDK sets `data-gm-mode` (`play` or `edit`) on `<html>`. While the game is edited the editor reports the room its bars leave free in `viewport.hud`; the SDK moves each marked element into that room (by `viewport.hud` minus `viewport.safe`), clips it to its top 64 pixels, makes it unpressable and slides it back at Play. With no room (`viewport.hud` absent) it hides marked elements while edited. Do not set `visibility: visible` on anything inside a marked element: that shows it again. A HUD drawn on the canvas tests `runtime.mode` and draws nothing in `edit`, or draws its top row inside `viewport.hud`. `viewport.safe.top` includes the editor's top bar in Edit as in Play (except for a framed, fixed landscape game, which stands below the bar in Edit), so lay the HUD out by it and nothing moves at Play. `viewport.safe.bottom` includes the editor's message bar the same way, but only for a game whose manifest `capabilities` hold `safe-area`; any other game's frame ends above the bar at Play.

## Play-area measurement

Mark the visible board element with `data-gm-play-area`. For reserved control bands inside the game viewport, set `data-gm-control-top` and `data-gm-control-bottom` to their heights in CSS pixels. Fixed-aspect play areas can set `data-gm-play-area-aspect` to their width divided by height; the minimum fill then tracks the largest rectangle of that aspect that fits. The verification shell measures the board on each captured screen; see the `gm-verify` skill for thresholds and configuration.

Canvas-rendered HUD elements can participate in the play-area gate by calling `reportUiSprites(() => sprites)` from `@gm/sdk`. Return current visible sprite bounds as `{ name, left, top, width, height }` in game-frame CSS pixels; set `overlayAllowed: true` for intentional overlays. Call the returned cleanup function when the reporter is no longer active. Mark the game rendering canvas and intentional DOM overlays with `data-gm-overlay-allowed`. If the rendering canvas is fully opaque, also mark it `data-gm-opaque` so the gate can ignore elements entirely behind it.

## Movement and physics

`@gm/sdk/motion` moves one body against what is solid: `slide` seen from above, `fall` seen from the side. Examples:
`skills/gm-game-feel/references/solids.md`.

Bodies that push each other, stack or tumble need Rapier. It adds about 2 MB to a game, so start it only for those:

```ts
import { createPhysics } from '@gm/sdk/three';

const physics = await createPhysics(runtime); // steps on the game's clock
const { rapier, world } = physics;
world.createCollider(rapier.ColliderDesc.cuboid(10, 0.1, 10));
const crate = world.createRigidBody(rapier.RigidBodyDesc.dynamic().setTranslation(0, 5, 0));
world.createCollider(rapier.ColliderDesc.cuboid(0.5, 0.5, 0.5), crate);
```

`physics.snapshot()` belongs in the save and `physics.restore(bytes)` brings it back. Call `physics.dispose()` at the end.

## Effects (Effekseer)

`@gm/sdk/vfx` plays Effekseer `.efk` effects on a canvas laid over the game canvas, for Phaser (`phaserCamera`) and
three.js (`threeCamera`). `createVfx({ canvas, wasmUrl })` loads the runtime on first use; in Vite, import the wasm URL
with `import wasmUrl from '@gm/sdk/vfx/effekseer.wasm?url'`. Pixel games set `pixelSize`, and optionally a `palette`,
so effects render coarse and upscale with hard pixels. Each scene caps its effects and particles, and slow frames step
quality down to off. The `gm-vfx` skill covers authoring effects by script and the budget.

### Host Back button

Every screen but the title and live play shows the host Back. An open `createMenu` menu gets it by itself; pass `rootScreen: true` on the title and on a choice that is part of live play (an upgrade draft), where Back would end the run. For a screen drawn without `createMenu`, call `host.back?.set({ enabled: true, label: 'Back' })` and register its action with `host.back?.on(() => ...)`. Back runs those handlers while enabled, else the menu's `onBack`, else the host reloads the game at its title, leaving any room first. Declare screens no mode's tap path passes through in the manifest's `screens` (`{ id, tap }`) so `gm qa play-check` and conformance C12 walk them. Mark `root: true` on a path that ends on the title (past a splash screen).

### Host text entry

Use the host's text entry for initials, player names and codes. Players type into one field with their own keyboard, on a
phone with the phone's. Somebody on a controller gets a grid of letters. The host follows what was used last, also in the
middle of a name.

When the game shows a name box of its own, let phones and computers type right into it: put a real `<input>` over the box,
so a tap brings up the phone's keyboard. An iPhone opens it only for a tap on a field in the game's own page. Call
`textEntry.open()` only when the press came from a controller.

```ts
const initials = await host.textEntry?.open({ kind: 'initials', maxLength: 3 });
if (initials != null) saveInitials(initials);
```

Choose `kind` from `initials`, `name` and `code`, and pass a `maxLength` from 1 to 256 Unicode code points. Initials and
names use a QWERTY grid with Shift and Space. A typed name keeps its case and can have hyphens and apostrophes; initials
and codes come in capitals. An accented letter becomes its plain one, and anything else the kind doesn't take is dropped.
Code entry includes a number row. Pass `charset` to set the available characters and `initial` to prefill the entry. A
set with more than ten letters gets the same QWERTY grid: digits in their own row, Shift when the set has both cases, and
up to 27 symbols behind a key. A smaller set keeps your order. The heading says what the kind asks for ("Your name"); pass `title` (up to 60 characters, a longer one is ignored) when the
text is for someone or something else, such as "Your ship's name". Declare the kinds your portable game uses in
`portable.text`.

On a controller, Back deletes the last character and cancels an empty entry, and Start accepts the current value. With
fingers and keys, Done or Enter accepts, and Cancel or Escape cancels. The host suspends the game's menu input while the
entry is open. Cancellation resolves to `null`. Hosts that lack text-entry support leave `host.textEntry` undefined.

### Required app abilities

A game that depends on a newer web app feature can list it in its manifest under `appAbilities`, for example
`["textEntry.touch"]`. The field is optional and only accepts names from the shared `APP_ABILITIES` list in
`@ogm/contracts`. Deployed web apps advertise their supported list at `/ogm-build.json`, and `gm publish` refuses the
release while the live app lacks any declared ability (treating an older live app without a list as having none). Keep a
game-side fallback when `host.capabilities` does not advertise the ability at runtime.

### Editor developer panels

A game may declare `editorPanels` in its manifest to expose supported editor picks. Each panel names
`ControlDecl` IDs and optional transient actions (`id`, `label`, and optional `group`). Implement
`GameInstance.editorAction(id)` to handle those action IDs. The host sends actions only to an editor, and the SDK
accepts only actions declared by the running game while it is in edit mode. Actions affect the running session; use
`applyDesign` for persisted values. Omit unsupported panels and camera controls.

After restoring a save, a game can update editor panel state with `host.editor.setPanels(...)`. Pass each declared
panel's `id` and `visible` flag; optional `values` maps declared control IDs to the values the panel should display.
For example, `host.editor.setPanels([{ id: 'tuning', visible: true, values: { 'hero.speed': 4 } }])` shows the
tuning panel with the restored speed. These values are session display state; persist changes through the design/save
flow. Undeclared panel and control IDs are ignored, and hidden panels are removed from the editor rail.

# Screen parity parts

Screens compared with an approved design can expose their current visible bounds to capture tools with `reportParts(() => ({ board: { x, y, w, h } }))`. Coordinates are CSS pixels relative to the game frame. Return fresh bounds after layout changes, and call the returned cleanup function when the screen unmounts. Project Three.js objects into the game-frame viewport before reporting their bounds.

## Pixel-art 3D characters in Phaser

`createPixelCharacters` in `@gm/sdk/three` renders animated glTF rigs into Phaser canvas textures. One offscreen
Three.js renderer is shared by all characters in the system. The default render is downsampled with nearest-neighbor
sampling into a 128 × 128 cell, then given hard alpha, brightness bands, palette colors, and a one-pixel outer outline.
Colors use `#rrggbb`; `outline: null` disables the outline. `shadingBands` defaults to four and may be 2–256.
The finish reads pixels back to the CPU and uploads a texture for each character each frame. Profile the actual models
and palettes on the target device, especially detailed textures with many changing colors.

```ts
import { createPixelCharacters } from '@gm/sdk/three';

// Call from a Phaser Scene's create method. Use same-origin or CORS-enabled model resources.
const characters = createPixelCharacters(this);
const hero = await characters.load('/characters/hero.glb', {
  key: 'hero-3d',
  x: 120,
  y: 160,
  palette: ['#1a1c2c', '#3b5275', '#a94f38', '#e2ad78', '#ffffff'],
});
hero.play('walk');
hero.setDirection('south-east'); // eight compass directions, in 45° steps

// Later, in response to game events:
const run = () => hero.play('run', { fadeSeconds: 0.3 });
const attack = () => hero.play('attack', { fadeSeconds: 0.2, loop: false });
const aim = () => hero.setFacing(Math.PI / 3); // free angle in radians
const equip = () => hero.swapMesh('Hand', sword); // pass null to remove it

// In the scene's update method (Phaser's delta is milliseconds):
characters.update(delta / 1000);
// In scene shutdown:
characters.dispose();
```

`load` accepts glTF/GLB URLs and configures the existing meshopt decoder. For other extensions, provide a configured
`GLTFLoader` in the system's `loader` option. `add({ gltf, ... })` accepts an already loaded `{ scene, animations }`;
each instance clones the skeleton, so clips and hand attachments can change independently. `play` requires a named clip,
`swapMesh` requires a named bone, and the game owns any attached mesh. The camera frames the bind pose; set
`framingScale` (default 1.25) when long equipment or animations need more room. A loaded model is disposed by the system;
models passed to `add` remain owned by the caller, which should dispose shared geometry, materials, and textures after all
users are finished. Disposing a character removes its sprite and texture; disposing the system also disposes its own
renderer. A renderer supplied in options remains caller-owned and is configured to the requested offscreen size.
Use a dedicated renderer with an alpha-enabled WebGL context (`new WebGLRenderer({ alpha: true })`) because the system
changes its size, pixel ratio, and clear color. A custom loader supplied to `load` must return a model whose resources
are owned by that load; use `add` for models or textures shared with other owners.

For the procedural, pack-free demo, build and serve the SDK fixture on a machine authorized for GPU rendering:

```sh
pnpm --filter @gm/sdk exec tsx src/three/pixel-character/fixture/build.ts
pnpm --filter @gm/sdk exec tsx src/audio/fixture/server.ts
```

Open `http://127.0.0.1:4181/pixel-character/` for two characters. Use `?characters=1` and `?characters=3` for the
other measurements; add `&full-palette=1` to exercise a 120-color palette (the browser performance probe uses it).
The page and browser console report average frame interval, FPS, overlay update time, estimated
canvas bytes, renderer geometry/texture counts, and JavaScript heap when the browser exposes it. Browser APIs do not
expose total GPU memory; canvas bytes are an estimate, not a complete GPU-memory measurement. The demo cycles
walk → run → attack and swaps the hand equipment. Run its browser checks with
`pnpm --filter @gm/sdk exec playwright test --config playwright.config.ts src/three/pixel-character/browser.spec.ts`.
Set `GM_VERIFY_SOFTWARE_GL=1` for CI's software-rendering correctness run; performance measurements require a real GPU.
