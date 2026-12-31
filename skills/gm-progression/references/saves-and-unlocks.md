# Saves and unlocks

The host owns saving and loading: its pause menu, slots and storage. The game owns what a save contains and when the
state is safe to keep. Never write to
`localStorage` or IndexedDB yourself.

## The contract (`@ogm/contracts` game.ts)

- `gm.manifest.json` sets `saves: true` for a game that keeps progress; `manualSaveSlots: true` adds player-picked
  slots beside the automatic one.
- `GameModule.mount(host, design, save?)` receives the save to resume from. `GameInstance.serialize()` returns
  `{ saveSchemaVersion, data }`; `restore(save)` applies one; `migrate(prev)` upgrades an older one.
- The SDK fills `saveSchema` and `migratesFrom` in the ready handshake from the mounted instance, so the host can
  judge a stored slot before it offers Load. A build without `migrate` or `migrateAsync` cannot claim a migration.
- Imported games may use `serializeAsync`, `restoreAsync`, and `migrateAsync` for native save files. Flush only
  declared save/config paths at a safe checkpoint and hydrate them before the native engine reads them. Keep
  `serialize()` as the last complete safe snapshot. See `packages/sdk/README.md` for the bundle and compatibility contract.
- The SDK writes automatically on pause, when the tab is hidden and every 30 s, but only when state changed. Emitting
  `host.events.emit('checkpoint', payload)` writes now: emit it at safe boundaries (wave cleared, level done, run
  ended, an unlock earned).
- `canSaveNow()` (optional on `GameInstance`; the SDK save machine reads it) returning `false` makes a write reuse the last safe save. Return `false` mid-wave or mid-draft so a reload
  never lands inside a fight with half its state.
- A scenario run (`?scenario=`) never restores or keeps saves. Test persistence on a normal boot, not a scenario.
- A named snapshot keeps one moment of play: the host's "Share this moment" (game menu) and every filed bug ask the
  game to `serialize()` now (refused while `canSaveNow()` is `false`) and store it apart from the player's slots. Its
  link, `/g/<game>?build=<build>&snapshot=<id>`, boots that build with the payload restored and the scenario run's
  isolation: no restore from, and no writes to, the player's saves. A payload one schema older goes through `migrate`;
  older ones report that the snapshot cannot open. So `serialize()` must capture any moment a player can reach, not
  only checkpoints. Named snapshot links do not support imported binary bundles; player save slots still do.
- A snapshot of unpublished editor changes requires draft access to the game, which includes QA accounts. A rollback can make a
  player's link unavailable. Snapshots created before design capture cannot reopen safely because those records lack
  the design shown at capture. Capture a new moment with the current app; a cached old app must refresh first.

## What to keep

| Keep | Do not keep |
|---|---|
| meta unlocks, currencies, best scores, settings the game owns | engine objects, scene nodes, derived effects |
| the current run when runs are long (wave, build, seed, rng state) | transient feedback (shake, flash, banners) |
| assist level and bad-luck offsets (a reload must not reset them) | anything another seat owns in a room |

Keep data, rebuild objects from it on `restore`. Store the run's seed and rng state so a resumed run continues the
same sequence.

## Read a save as if a stranger wrote it

`restore` and `migrate` get data from an older build, another device or a damaged file. Check before use:

- the fields are there and have the right type; numbers are finite and inside their range;
- every id (item, level, upgrade) still exists in this build. If not, use a stated replacement or drop it and say so in the log;
- references agree: the equipped item is in the bag, the current level is unlocked.

What fails is refused with a clear error, never half applied: build the new state first, then swap it in.

Two traps in JSON: `NaN` and `Infinity` are written as `null`, and whole numbers above 2^53 lose digits (keep them as
text). Never run anything from a save as code.

## Changing the shape

1. Bump the save schema version the instance writes.
2. Implement `migrate(prev)` from the previous version (the host reads one older version, `migratesFrom`).
3. Add a game test that restores a fixture save of the old version and checks the migrated state, then a
   serialize-restore round trip of the new one.

## Unlocks and the meta loop

- An unlock adds an option to a pool (a new upgrade in the draft, a character, a mode), not raw power that makes
  early content trivial. Show it in the run where it can appear, on the spot plus the host's corner toast.
- Award celebrated unlocks with `createAchievements(host, runtime.build).award(key)` and milestones with
  `.progress(key, value)`; the host draws the toast. In draft and test builds it only shows a test toast.
- Order unlocks so each session ends with a visible next goal (one more go). The order is a creator decision
  (`meta-run-structure` in the decision inventory).
- What a failed run keeps (currency, unlock progress, nothing) is a creator decision too; default to keeping some
  progress so failure still moves the player forward.

## Verify

- Before a release: `gm-qa` "Old saves on a new build".

- `gm test`: round trip, migration fixture, and a checkpoint test (state after the checkpoint is what reload gives).
- On a normal boot in the app shell (`gm-qa` `--app` drive, or the creator's phone), earn an unlock, reload, and
  confirm it is still there; record it in the playtest notes. A scenario cannot prove persistence.

## Source

The checks on reading: ideas from `save-systems` in gamedev-skills/awesome-gamedev-agent-skills@184b72be (Apache-2.0,
Copyright 2026 Abhishek Barali; licence and list of changes in `vendor/gamedev/`).
