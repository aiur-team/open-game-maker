# Lane C: resources, admin review, shared engine (read 2027-01-01, core c15fb8d97)

No browser work (the app update unit was still active; nothing here needed it). "Saw" = I ran or read it; "doc" = a document says it.

## Rain tomorrow: what the worker sees
- Saw: `gm skills route "add rain to my pixel game"` (also "Add rain", "make the water reflect the trees") matches nothing. The chat's fallback ticket uses the maker's words as title and criterion, so an app ticket gets no role. A longer planner text can hit by chance ("weather effect" gives role:vfx, through "effect").
- From code (codex-prompt.py, not run on a rain ticket): skills come from labels only, so a new game's ticket with no role starts with no skill inlined. Blobs, Goblin Cellar, Dusk Helm get two general ones from the game label.
- Saw: `gm skills search rain` returns only mechanics; `gm assets search rain --kind tool` finds xprite-phase (needs the asset library). pixelfx has `rain` and `rain-splash`; gm-vfx says pixelfx does weather. Wet Pixels is listed (line 493) and in gm-pixel-art (living-water.md, Godot stage), which role:vfx does not load.
- Smallest fix (small): add rain, snow, weather, fog, reflection to the effects words in `skills/gm-core/references/capabilities.json` (whole-word match, so "terrain" is safe), and one "Weather and water" row in gm-vfx: pixelfx rain, xprite-phase, living-water; Wet Pixels for Godot only. The worker then starts with gm-core, gm-vfx, gm-performance, gm-verify and reads the right tool.

## Real prompts
Saw, two app-made game tickets run today (open-games 2387, 2388): roles reached them (gm-core, plus the role's skills). Resources did not: only a pointer "check external-resources.md". Neither run's tool calls searched skills or opened the list. No prompt on disk maps role:vfx, so a visual-effect prompt is unproven.

## Flows
Kinds: ND no drawing, NC exists but not connected, CNT claimed but never tried.

| flow | asked | design / approval | code / PR | live, switch | tried: expected, seen | kind | ticket | next |
|---|---|---|---|---|---|---|---|---|
| 1 Start context: roles, skills, resources by request, engine, style | Nov 29, Jan 1 | none needed | roles.md, preload, role-tables.py; no resource search | roles on; resources none | see above: rain tool expected, nothing seen | NC | #5196, #1627 | rain fix, then resource file |
| 2 Compare local with current alternatives; record findings | Jan 1 approved | none | gm-core says "skills, then list"; nothing says look online or record a dated finding | text only | read only; not tried | NC | #5196 (does not cover it) | one rule in gm-core plus where to record (comment) |
| 3 The ten search requests; prompt; old tickets; game repos; launcher; lost links | Jan 1 | n/a | #5196 table; #5201; role-tables.py | launcher generated, `--check` current (37 and 41 labels) | saw: 0 of 310 open core tickets lack role/area; games 67 of 115; sand3d/Inspora in the list; rain, water still miss; full ten not rerun | NC | #5196, open-games#2393 | #2393 workflow and sweep |
| 4 Baseline vs instance vs game: list effective config, propose, show origin, upgrades | Jan 1 | ND | layers core, instance, game exist (#4403 closed); `gm skills list/search/config`; no propose, no origin view beyond layer | saw: the live API has no OGM_SHARED_DIR, so no instance layer is loaded | not tried | NC | #4709; new ticket | connect instance repo, then requests |
| 5 Every shared change needs admin approval | Jan 1 approved | ND | none | none | read only: no propose/accept path; test of "no effect before" impossible | ND | new ticket | draw, then build |
| 6 Claude Design view of instance requests | Jan 1 | compare: Tasks/Requests (AppTaskScopes, GamesOpenRequest) | Requests list with chat/game/all scopes; core work already appears beside games | live list | not tried in the app | ND | new ticket | draw (below) |
| Shared engine: 2D on the 3D foundation | Jan 1 research | none | templates game-2d (Phaser), game-3d (three) | app default `game-2d@1`, no override found in the API env | read only; no proof run | CNT: no | new ticket | small proof later |

## Smallest instance request (flows 4 to 6)
Propose: an agent or maker writes the change as a branch/PR on the instance's shared repository; the app lists it. Difference: the PR's files. Affected: the roles that load the changed skill or entry, the number of games and makers. Accept/decline: instance admins only. No effect before: the instance loads the **commit the admin approved** (stored by OGM), not the branch head, so it does not depend on GitHub branch rules. Decline closes it; nothing moves. Using a tool inside one game stays free.

To draw (phone and desktop), reusing the Tasks window:
1. A row in Requests under the instance's name (no game, an icon instead of a screenshot): "Change role: effects", who proposed, age. It shows in "all" scope for admins; add one "Instance" filter.
2. The opened card: what changes (file names, before/after lines), who is affected, Accept, Decline with a note. No new chrome beyond the existing review card.
3. States: accepted, declined, out of date (someone else changed it), load error.
4. The proposer's line in chat: "Waiting for an admin".

## 2D in 3D
- A new app game gets `game-2d@1` (code default). The one recent app-made 3D game (mossy-hollow) carries `game-3d`; its build commit added that folder. I did not trace who chose. gm-new-game tells the planner: three.js for 3D, Phaser for 2D.
- Read from manifests and editor code, not tried. 2D lacks: new empty scene (`canCreateScene` is 3d only), lighting control, game options, rotate handle, sample place blocks. 3D lacks: level width/platform placing and painted 2D scenery. Both have level, arena, feel, music.
- A proof compares, on one level built both ways: pixel sharpness (whole-number scale, no shimmer when the camera moves), download size and time to play, frame time on a modest phone, memory; which editor controls work; lighting, particles, collisions, map data; turning the camera later; effort to bring over an existing 2D game.

## Record corrections
resources-and-roles.md is partly stale: launcher table is now generated (all roles and areas), core old tickets are swept, sand3d and Inspora are listed, Wet Pixels is merged, `gm assets search rain` now answers.

