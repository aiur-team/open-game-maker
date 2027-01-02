# Scene model for the map maker (#1207)

Part of the map maker epic (#1191). This note picks how a scene is stored, revised and handed between Kevin and the
agents. The code ships with it: `packages/contracts/src/scene.ts` (schema), `packages/design-log/src/scene.ts` and
`scene-migrate.ts` (revisions, rebase, conflicts, migrations) and `gm scene pull` / `gm scene push` (`packages/gm-cli/src/commands/scene/`).

## What exists today

- **Dusk Helm scenes are TypeScript.** `games/dusk-helm/src/features/*/map.ts` builds a Tiled-style iso map (`floor`,
  `wall`, `decor`, `roof` tile layers and a `spawns` object layer) that `@gm/pack-smallscaleint`'s `IsoMap` renders.
  Nothing but a code edit can change one, and an agent rewrites the whole file each round.
- **The design log** (`packages/design-log`, `packages/contracts/src/design-log.ts`, `services/api/src/design/`) stores
  editor transactions for 3D scenery: immer patches over `{ globals, entities }`, a branch `headRev`, `baseRev` on every
  write (a stale write is refused with `StaleBaseRev`), an edit lease and a `buildId`. `reduce` folds transactions into a
  working set that `reapply` carries onto the next build. Its `actor` is a user id; it does not say whether the change
  came from Kevin or an agent, from the editor or the CLI.
- **Branches and releases** (`branches.ts`, `releases.ts`) fork and merge design-log branches per game.

What is missing: a game-agnostic scene document (tile layers, placed objects, HD-2D settings), the author and source of
each change, and a rule that keeps an agent from overwriting Kevin's edits.

## Prior art

- **Tiled (TMX/JSON):** layers of gid arrays plus object groups; tile identity lives in tilesets. Compact for the
  runtime, but a gid array has no per-cell identity, so two writers' edits to one layer cannot be told apart.
- **LDtk:** a JSON project with levels, typed layer instances, entity instances with stable `iid`s and a
  `jsonVersion` that the editor migrates on open. Stable ids per placed thing and explicit versioned migrations are the
  two ideas worth taking.
- **CRDTs (Automerge, Yjs):** merge any concurrent edits automatically and keep full history. They resolve conflicts by
  a fixed rule (last writer by logical clock), so "Kevin always wins" would be a layer on top, and they carry per-field
  metadata that a JSON file in a game repo should not. Our writers are one creator and agents taking turns, not peers
  editing offline at once.
- **Revision + rebase (Git, the design log's `baseRev`):** a linear log with a server-ordered head. A writer names the
  revision it started from; the store replays its changes on the current head and decides each clash with an explicit
  policy.

## Recommendation: a unit-level revision log with creator precedence

One scene is one JSON document plus a linear revision log. No CRDT.

**Document (`SceneDoc`, schema version 1).** `game`, `scene`, `packAdapter` id, `layers` (each `tiles` or `objects`,
with an `order`), `objects` keyed by id (asset ref, layer, pose, rotation, facing, flip, props) and an `hd2d` block
(`lighting`, `focus`, `atmosphere`, `occlusion`, `particles`, whose settings follow the HD-2D core schemas from
#1172–#1174 and are validated with them by `gm scene`). Tiles live in their layer keyed by cell (`"x,y"`), so every
painted cell has its own identity without a gid array. Ids are short readable slugs, because agents write this file.

**Units.** Merging and locking work on units, not on the whole file: `meta` (the pack adapter id), each layer's own
settings, each tile cell, each object, and each HD-2D section. A unit is the smallest thing Kevin would think of as
"mine": the tree he moved, the cell he painted, the light rig he tuned.

**Revisions.** Every write appends a `SceneRevision`: `rev`, `parentRev` (the head it was applied on), `baseRev` (what
the writer started from), `author` (`kevin` or `agent:<ticket>`), `source` (`editor`, `cli`, `migration`), a label, a
timestamp, the unit changes with their before and after values, and the hash of the resulting document. The before
values let the store rebuild any earlier revision from the head. A write appends to the log, then replaces the head;
the head is the commit point, so a revision logged past it (a write that stopped between the two, even mid-line) is
dropped on the next read, and a log with no head at all is discarded.

**Ownership.** When a creator revision changes a unit, the unit gets `lockedBy: "creator"` (objects, tile cells, layers
and HD-2D sections carry the field; a locked layer covers its tiles and objects). Agents can never set or clear it.

**Rebase and conflicts.** A push names its `baseRev`. The store diffs the pushed document against that base unit by
unit, then applies the changes on the current head:

- a unit Kevin has locked (or one inside a locked layer) refuses any agent change, even if Kevin touched it before the
  agent's base;
- a unit someone else changed after the base, to a different value, refuses the change (stale);
- a tile or object left in a layer that is gone (one writer deleted the layer while another added to it) goes with the
  layer when Kevin deleted it, brings the layer back (locked) when an agent deleted it and Kevin's stale save edits
  inside it, and refuses the agent's change otherwise;
- anything else applies, and a stale base rebases silently.

If any change is refused, the whole push is refused with a list of conflicts naming each unit, why, and Kevin's value.
The agent pulls again and redoes its change around his. Creator revisions are never refused; Kevin's edit wins. So the
head after Kevin saves is always what the next agent turn starts from.

**Migrations.** `schemaVersion` is checked on every read; `migrateScene` runs each registered step in order up to the
current version, and the store records the upgrade as a `migration` revision. A migration must be lossless (the tests
round-trip a sample scene through one).

**Pack adapters.** Pack rules stay out of the document. `ScenePackAdapter` (in contracts) declares an asset's drawn
facings and placement kind (cell, edge, free), snapping, brushes and an autotile hook. The document only names the
adapter; #1208 implements SmallScaleInt's.

For model scenes, `packAdapter: "models-3d"` uses an objects layer and the game's locked GLB catalogue. In a 3D
game, the existing New scene control creates a blank scene at revision 1. The map maker previews models at a shared
world scale and preserves their rotation on scene objects. Games remain responsible for loading and validating models
and applying scene content to their generators.

The optional `host.scenes` API lists scene IDs, revisions and content hashes; `read(ref)` returns that exact head.
A missing, changed, oversized or unavailable head rejects; games may retry the listing or use their own fallback.
An editor's game receives the current saved heads. Other players receive only the scenes explicitly included in the
published build they are playing. Neither path grants the game edit authority.

To approve scenes for a published game, include `scene-pool.v1.json` at the root of its built artifact. Its shape is
`{ "version": 1, "scenes": [{ "rev": 1, "doc": { ... } }] }`, validated by `ScenePoolSchema` from
`@ogm/contracts/browser`. In the game's daemon context, pull each approved saved scene with
`gm scene pull <game> <scene>` and use the working copy's `baseRev` as `rev` and its `doc` as `doc`. Pull returns the
latest head: check that it is the approved revision before packaging it, and do not rewrite the document. Its `game`
may be the game's current or retired slug, or a verified fork source's slug. Each scene ID must be unique, each
revision must be positive, and the whole file is limited to 2 MiB and 1,000 scenes. Commit the pool where the game build
copies it into the artifact (for Vite, `public/scene-pool.v1.json`); adding it only to `dist/` is not enough. Publish a new build
to change the player pool; later editor saves do not alter an already published pool. A build with no pool file has an
empty pool. Each individual scene response must also fit within the host bridge's 256 KiB message limit (including
its envelope); oversized scenes are listed but their reads reject. Games remain responsible for validating scene
content and handling missing or unavailable pools.

**In the game's repository (#4912).** A save is stored in the studio and answered at once. A studio worker then commits it
to `main`: `scenes/<id>.scene.json`, `scenes/<id>.revs.jsonl` and `scenes/<id>.settings.json`, and for named saves
`editor/presets/<id>.json` and `editor/fights/<id>.json`. An imported game keeps them in `ogm/`. Deleting one in the
editor deletes its files. A creator is only ever `creator` there; who it was stays in the studio. A commit that fails is
tried again, and after an hour the operator gets an attention line.

In a repository that everyone can read, a save goes in only once a build made after it is released, and a draft scene not
before a creator puts it in the pool. Until then it stays in the studio. The game's owner can let everything go in at
once (`unreleasedInGit` on `PATCH /games/:id`), also when the game builds from these files.

A repository can also be made public on GitHub itself (#4963). Before it commits unreleased work the commit service asks
GitHub, and no clear answer counts as public. Every five minutes the studio asks about each repository it knows as
private and a game has for itself. On a clear "public" its record follows and each game's owner is told once, with the unreleased work everyone can read.
A folder in the shared repository keeps its record, as its operator decides who reads that one. The branches that agents
push are not covered yet.

A game may build from these files, so what an agent pushes reaches `main` only with its pull request, or once a creator
saves the scene again on top of it. If the pull request conflicts in one of these files, take the version on `main`. A
scene that an agent starts is out of the pool until a creator puts it there.

A version other than Main keeps its design on a branch of its own, `branch/<version id>`, made with its first change from
the commit it started at. Its name and its maker stay in the studio. If somebody else pushes to that branch, the studio
stops committing there and says so in the Versions window; the changes stay saved in the studio. Saving Main after a
merge names the merged version's branch as a parent. In a repository that everyone can read a version gets no branch:
what it brings goes into git with Main.

A copy of a game starts with the scenes, settings, presets and fights that the copied release's commit holds.

**Two creators, or two tabs.** Saves that change different pieces are put together. A save that would undo a piece
somebody else saved since is refused with `409 scene_changed` and the newest revision; sending that revision as
`replaces` says that the creator knows. Settings, presets and fights work the same way with `seen`.

**Settings and the pool (#3020).** What the creator decides about a scene lives beside its document, in
`scene_settings`: its name, the values for the `fields` the game declares (`editorCategories`, kind `scenes`), whether
it is in the pool, and what the game's own check last said about it. The document does not change, because every build
parses it strictly. A scene nobody has decided about is in the creator's own pool, as before. A scene that is out of
the pool, refused by the game or deleted is not. Deleting keeps the scene's history and its id.

A game that declares a pool commits no pool file for its creator's scenes. Publishing writes them into the build's
`scene-pool.v1.json` before the build is hashed and sealed, scene by scene:

- in the pool, and accepted by the game at exactly its current revision and values: that revision goes in, with its
  `fields`;
- out of the pool, refused or deleted: it stays out, even when the build's own file holds it;
- in the pool but not checked since it last changed: nothing changes, so only a copy the build's own file already holds
  plays;
- in the build's own file only, such as a fork's scenes from its original: it stays.

Production has no build folders, so the pool file travels in the promotion of the version and production answers players
from there (#3681). Going back to an earlier version brings its pool back too.

A pool over the limits, or a file that does not parse, fails the publish with the reason instead of shipping a part.

## Storage

The revision rules live in `@ogm/design-log` as pure functions (`commitScene`, `diffScene`, `migrateScene`) over a
`SceneStore`-shaped head and log, so the API can reuse them. This ticket ships a file store in the game's folder, which
the game builds from and which the agent commits:

- `scenes/<scene>.scene.json`: the head (`rev` and `doc`);
- `scenes/<scene>.revs.jsonl`: the revision log, one revision per line.

`gm scene pull <game> <scene>` writes a working copy to `.gm/scenes/<game>/<scene>.json` (`baseRev` and `doc`); the
agent edits its `doc` and runs `gm scene push <game> <scene>`, which commits as `agent:<ticket>` from the `cli` source,
rebases, or prints the conflicts and exits non-zero. A push takes a lock file so two pushes cannot interleave.

The map maker (#1209) saves Kevin's edits with the same `commitScene`, `author: kevin` and `source: editor`. An agent
works in its own checkout, which the API never sees, so the shared copy lives in the API: `scene_heads` and
`scene_revisions` hold the same head and log. The first open (or an agent's first pull) starts them from the game
folder's files. Inside a daemon, `gm scene pull`/`push` read and commit there over the internal API, then rewrite the
game folder's files to match, so the build and git keep carrying the scene. Without the API (a local run) they work on
the files as before. The rules do not change.

## Opening a scene in the game

2026-12-12 (#2607). In a solo 3D editor whose game can load scenes, New scene writes revision 1 through
`POST /games/:gameId/editor/scenes/:scene` (#2535). The Scenes strip reads the shared store, and still lists shared
scenes while the game's checkout is offline.

Selecting a saved scene in the editor sends its current head to the existing game frame.
Games opt in through `GameInstance.loadScene` and decide how to render and play that scene. Scenario chips still
start the scenario declared by the build. The scene pool from #2486 serves generation, where the game chooses which
saved scenes to read. Opening an explicit scene is an editor action.
Play waits for any pending map save and for the game's acknowledgement of the selected head. That play session
keeps its scene out of player saves and snapshots. If the read or load fails, Play opens the ordinary game.
Reloading Play also returns to ordinary play with its usual save behavior.

2026-12-22 (#3020). In the new editor the Scenes panel replaces the strip. A game whose `scenes` chip declares a pool
also gets, with each head, the values the creator set for its `fields`: those on screen, saved or not. Its answer to
`loadScene` is its check of the scene. A reason keeps the scene a draft and shows on its row and in its settings;
returning nothing accepts it. The API keeps that answer with the exact revision and values it was given for. The
scene opens again when a setting changes, since the check may depend on it.

Try it sends the scene as it is drawn now with `try: true`, then plays. The game must build a floor that holds the
scene, whether or not it is in the pool, or refuse it with a reason. Only a build that announces `tryScene` gets the
button. Edit goes back to the scene.

## Why not extend design-log transactions

Design-log transactions patch 3D entity props against a build, under a lease, and `reapply` carries them onto the next
build. A scene document is the source itself, not an override on a build, and its writers take turns without a lease.
Folding scenes into `{ globals, entities }` would lose tile layers and per-unit locks, and would make every scene write
depend on a build id. The scene log reuses the design log's ideas (`baseRev`, canonical JSON, content hashes) and its
`canonical` and `sha256Canonical` helpers, but keeps its own document.
