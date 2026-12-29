---
name: gm-core
description: Load first in every Game Maker build. Routes the work, keeps the brief in control, and defines done.
---

# Game Maker core

## The job
Build the game in `gm scope`. The scope owns theme, art, names, palette and mechanics. Templates, skills, pattern cards and engine references guide implementation. Add only scoped mechanics and suggest new ones in build chat. For loading art and async startup, follow [loading and handover](../gm-ui-hud/references/menus-and-motion.md#loading-and-handover) and run `gm check`.

Before coding, write a five-line plan and a short list titled "defaults I'd reach for." Drop each default or justify it against the scope. Templates are scaffolds, not game designs: do not inherit a theme, entity, HUD, name, or mechanic. Play spends no paid API unless `gm policy` says an admin turned it on (default off): bake LLM, voice and media at build time; never put a provider key in the game. Publishing refuses both.

## Context docs
Skills are general; each game, pack and tool has a context doc. Read every one your ticket touches (its `Context:` line) before work, append dated learnings before the PR, and give every ticket you file a `Context:` line: [context-docs.md](references/context-docs.md).

## Keep the layers honest
Skills load from core, then the instance's shared repository, then the game (`.claude/skills/`, names without `gm-`); `gm skills search` finds all three. Where two disagree, follow the later layer. Pack facts go on asset cards or in the set adapter, never in the game. Call adapters for rendering, collision, and maps; keep gameplay in `src/features/`. If the second game on the same set would copy a rule unchanged, note it under `## Promote` for L2. If the second set or dimension reuses adapter code unchanged, propose L1. Until that evidence exists, write the rule once in L3 before promoting it. Pattern cards stay copyable guidance; an ejected adapter becomes game-owned L3 until its package can serve the game again.

## Choose assets before making them
Start from approved work: `gm context` lists what this game's earlier tickets got approved (kits, biomes, ground maps, generators); it is inlined below as **Build on this approved work** when it found any. Reuse or extend it, never rebuild it, and say in the workpad what you reused or why none applied. On a UI ticket it also inlines the game's **Game UI library** (`design/ui-library.json`): build UI from those components, never a new copy of one. Reuse means the systems (ground blending, scatter generators, layouts); the palette they draw from widens: search the whole set by kind (`gm-assets`, "Search the whole set for variety") before reusing an approved kit's sprites, and list in the workpad how many kinds per category you used and from which packs. Then use this order and say when you move down a tier: (1) installed packs: search, inspect, and make a labelled lineup before choosing; (2) mirrors, when the installed set has no fit; (3) variants: clone a selected source and register the derived asset, never edit an original; (4) made from scratch, only when the first three cannot satisfy the scope. Keep one style family per game. Use `gm assets sheet` for visual choices and record why the chosen items fit.

**Never re-offer a rejected option.** `design/feedback.json` is the creator's rejection ledger and each entry's rule holds: run `gm options check` before the creator sees options; record a new rejection with `gm options reject`. Give each option its provenance (`gm decide … --provenance <id>=@<file>.json`): the check reads its packs, assets, generator and build time, and a ledger-carrying game refuses an option nobody can check.

**An inaccessible pack blocks asset work.** If `gm assets search` fails or the library or a card's files are inaccessible,
give the Executor the path and error under `Executor:` in the workpad. Keep stand-ins, primitives and placeholders out of creator choices.

DOM/CSS UI: in a game, `gm-ui-hud`; OGM app chrome, `gm-glass` (approved designs: `prototypes/ui/`); both load [impeccable](../vendor/impeccable/impeccable/SKILL.md), whose worker environment is set in `gm-build`.

## Product guardrails
Generic core, games supply data; stylised web games; nothing sexually explicit, ever; never auto-publish; never cut scope silently; agents never invite: [guardrails.md](references/guardrails.md).

## Build loop
**Roles.** A ticket needs an area (`area:<name>`); a role (`role:<name>`) is the writer's hint. The implementer decides: first, and again when the problem turns out to be another one, compare the hint with the problem, then take, add or drop roles. `gm skills role <name>` prints a role's skills to load, `gm skills role area:<name>` an area's roles. The pull request says it in one line: `Roles: used <roles>; added <roles>; dropped <roles>` ([roles.md](references/roles.md)).<br> For a new external import, load [gm-import-game](../gm-import-game/SKILL.md). For adapter work, follow the [external adapter guide](../gm-input/references/external-game-adapter.md). Before building any core or game ticket, run `gm work search <ticket topic>` from the relevant repository. Read matching tickets, open/recent PRs and tracked package, service, and skill paths. Reuse or extend a fit, and record why none apply in the workpad. If no Aiur feature matches, use ticket and path matches too; do not treat that as an empty result.<br>
**Ask, don't assume.** Never wait: product choices are raised non-blocking while the recommendation ships; engineering is decided, never asked. Before deciding anything a player would notice, ask with `gm decide`: a 2-5 word `--topic`, options showing the thing itself (`--media`, `--audio`, or `--playable` with `--preview`), and `--recommend` with a `--reason`; related questions share a topic, `--decision <id>` names the inventory entry it asks, and `design/decisions.json` and answered inventory entries refuse repeats unless reopened with `--revisit`. Engineering and operations questions never go to the creator: decide or tell the Executor. **You think of the decisions; the creator makes them:** `docs/<slug>/decisions.json` lists every product decision and tickets name ids under `## Creator decisions` (`references/decision-inventory.md`). When a round is due, what it shows, how to post it (`gm decisions raise`, `gm review post`), why it never blocks and what each verdict does: `gm-design-review`, loaded on every game ticket.
A playable build that changes what the creator can do or see is delivered only with its prototype review (`gm-design-review`). After each `gm run`, send one still or clip via `gm chat post`. Verify the running build against the brief and design using `gm check`, `gm test` and `gm run`. Inspect the evidence, attach it to the PR checklist, and fix failures.

**Progress.** At the start, after each clear step and at least every 10 minutes: `gm work progress <owner/name>#<n> <percent> "<reason>"`, counting steps left until live (untested ≤50, in review ≤80, 100 only live; down is fine, say why): [progress.md](references/progress.md). **App messages.** A launch or `--resume` note naming `gm work messages <owner/name>#<n>` means the creator sent this ticket messages from the app: run it on the host, treat each message as creator input to the ticket, and carry on. If it fails, record that in the workpad as a blocker for the Executor; do not guess the message.

## Energy
Run `gm energy --json` in the job workspace at the start. It reads the job-start snapshot. Use its `level`, `preference`, `binding` resource and reset, and service badges. Treat a missing binding or badge as unknown, not proof of a cap. If the command fails or has no reading, use the Unknown rule. Apply this table to the work and ticket hints:

| Ring | Save | Balanced | Best |
|---|---|---|---|
| Healthy | Lower effort; cheaper model hint; paid generation asks the Executor first | Default effort and default model; paid generation within caps | Strongest model, high effort; paid generation within caps |
| Limited | Lower effort; cheaper model hint; defer optional work; paid generation asks the Executor first; scope cuts via `gm decide` | Lower effort one step; keep the default model; paid generation asks the Executor first; propose scope cuts through `gm decide` | Keep model and high effort; paid generation asks the Executor first |
| Critical | Wait for the reset before new builds | Wait for the reset before new builds | Wait for the reset before new builds |
| Unknown | Use Balanced model choice and default effort; paid generation requires a known cap | Use Balanced model choice and default effort; paid generation requires a known cap | Use Balanced model choice and default effort; paid generation requires a known cap |

Paid generation at Save or Limited requires Executor approval. Unknown requires a known cap. Critical waits for reset. Before any paid call, follow [the approval and ledger procedure](references/guardrails.md#paid-media). Aiur assigns providers and accounts. Keep the scope and quality gates in force.
## Activity markers
Wrap long work in the Agent Workpad with `<!-- gm-activity: <activity> start -->` and `<!-- gm-activity: <activity> end -->`. Use one of: `asset_pipeline`, `level_and_map_building`, `gameplay_code`, `animation_and_vfx`, `audio`, `ui_and_hud`, `playtesting_and_verification`, `deploy_and_release`, `writing`.

## `gm` cheat sheet
<!-- game-owned-assets:start -->
Lock named assets, keep packs on the host, skip Atlas, and follow [gm-assets](../gm-assets/SKILL.md) to vendor game-owned files.
<!-- game-owned-assets:end -->
See the [command cheat sheet](references/command-cheat-sheet.md) for assets, scenes, validation, reviews and publishing.

## Other tools
Use `gm help <command>` for flags and [tool locations](references/external-resources.md#game-maker-tool-locations)
for the catalogue, generation, verification and host workflows. Images go through the gm-image-mock broker.

## Load when…
**Before building anything:** 1) check our skills (`gm skills search <words>`); 2) then check [external-resources.md](references/external-resources.md) for a tool that fits (its [By skill](references/external-resources.md#by-skill) rows list each area's tools, preferred first); record in the workpad what you checked.
| Skill | Load when… |
|---|---|
| gm-new-game | Entry skill of the New Game chat agent: the design conversation, first decisions, scope, then tickets, build order and queue (`references/planning.md`, also for tester planners and the Executor). |
| gm-editor | Entry skill of the editor chat and voice-edit agent: classify one creator request in an existing game and route it. |
| gm-research | Before scoping a new game, system, setting or redesign, or researching a ticket before building: finding and studying successful games in the genre, OGM inputs, where findings go (wraps research-spike). |
| gm-improve-game | Making a playable game more satisfying, immersive or rewarding as a whole: play it, research, prototypes compared by playing, a build order. |
| gm-build-order | Turning a plan, a research project or a list of improvements into ordered tickets: wraps build-order and aiur v1's planner. |
| gm-core | Starting or resuming any Game Maker build. Your ticket's `role:*` labels inlined the skills of the writer's hint (`references/roles.md`); this table is the one index of every skill: open any row when its step comes up, or find roles and skills with `gm skills search <words>`, `gm skills show <name>`. |
| gm-assets | Selecting and recording assets for a game or scene. |
| gm-asset-showcase | Building or verifying a pre-rendered asset-set showcase for the style picker or a review reel. |
| gm-map-inspiration | Building the first map, a level, dungeon, world layout, or terrain: search the map library first. |
| gm-level-design | Designing, dressing, lighting or checking any setting, map, level, dungeon, town or arena (layout check, natural dressing). |
| gm-asset-variants | Recolouring a model, attaching a prop to a rig joint, or making any variant of a library asset. |
| gm-sprite-forge | `lane:clone`, sprites that must match a pack exactly, 3D-to-2D sheets, base bodies and gear layers. |
| gm-sprite-animation | Any 2D sprite or animation: frame counts and timing, attacks and hit reactions on sprites, pixel standards, sheet export. |
| gm-pixel-art | Pixel-art craft for any pixel scene, setting, screen or sprite: laws, plan and frame spec, light, ramps, depth planes, motion, look rounds. |
| gm-trailer | Making or refreshing a game's gameplay trailer: inventory, shot list on the music, capture, self-check. |
| gm-video | Rendering a short deterministic title card, trailer beat, or motion graphic locally. |
| gm-voiceover | Voice samples and lines: voice options, generation, captions. |
| gm-hd2d | Turning on HD-2D lighting, focus or particles, or editing an HD-2D scene document. |
| gm-vfx | Any visual effect, screen effect or post pass: fire, torch, cast, hit, aura; which SDK effect system to use. |
| gm-performance | Frame rate, hitches, pools, quality tiers, warm-up, fixed step, iPhone Safari limits. |
| gm-3d | Any 3D model, rig, clip, LOD or budget, export, or 3D render work. |
| gm-dream-loop | Matching a game render to approved concept art. |
| gm-reference-qa | Comparing a 3D asset (in Blender and in game) to its reference before review. |
| gm-release-version | Before merging a game ticket: classify the change and record its concise release note for `gm publish`. |
| gm-build | Installing or building in the network-off sandbox. |
| gm-import-game | Bringing an existing game into OGM: research, first playable version, then one specialist per vertical (screen, controls, menus, online, saves, speed, …). |
| gm-verify | Checking behavior, visuals, accessibility, performance, or evidence. |
| gm-qa | QA-ing a hosted build like a player: phone and desktop, journeys, rooms across devices, report. |
| gm-qa-multiplayer | Playing a complete two-account match with crossed-state evidence and a side-by-side clip. |
| gm-qa-mobile | Typing and on-screen controls on a real Android phone, before a change players touch on a phone is done. |
| gm-qa-control | Rerunning a red QA check on the last good build before blaming the game. |
| gm-qa-slow-phone | Checking that a title does not wait for sounds, music or video, and counting its first download, before a change adds files to the first screen. |
| gm-qa-reach | Playing a built game with the keyboard alone, then touch alone, to catch screens where no input answers. |
| gm-playtest | Before every Play link: the playtest pass on each playable rung, and the playtest notes a round ships with. |
| gm-game-feel | Hit feedback, juice, controls feel and camera: hit-stop, flash, shake, knockback, haptics by tier; deadzone, easing, usual mistakes. |
| gm-combat | Attacks, defence, enemies, damage, i-frames, attack tokens and fair difficulty. |
| gm-progression | Waves, drafts, economy, difficulty curves, onboarding, saves and unlocks. |
| gm-genre-platformer | Building or tuning a platformer. |
| gm-controls | Choosing a new game's one on-screen controller layout: D-pad or floating stick, which buttons, where in the diamond. |
| gm-input | Input actions, on-screen controls and icons, prompts, buffering, remapping, hold/tap access. |
| gm-ui-hud | HUD, menus, prompts, banners, damage and pickup feedback on screen, readable text; owns the no-stretch image rule. |
| gm-glass | OGM app chrome only: the web shell, app menus, editor chrome and app screens. |
| gm-audio | Music, sound effects, the mix and loudness, hit and combo sound recipes. |
| gm-multiplayer-ready | Structuring player state or building multiplayer. |
| gm-image-mock | Making any one generated image: broker, art brief, aspect sets, critique. |
| gm-design-pixel-sprite | A new pixel-art character sheet with walk cycle from words, no pack to clone: one pipeline over gm-pixel-art, gm-sprite-animation and gm-sprite-forge. |
| gm-scope-options | Redirect only (split 2026-12-08): New Game → gm-new-game; an edit → gm-editor. |
| gm-design-loop | Any look request (from gm-new-game or gm-editor): the mock → prototype → implement wrapper; see [gm-design-loop](../gm-design-loop/SKILL.md). |
| gm-design-review | Any creator round or decision: when, what it shows, posting, never blocking, verdicts. |
| gm-bake-off | Any bake-off or multi-arm comparison: the arm record (model, labelled tools, time, tokens, cost), the budget and the one card (`gm bakeoff table`). |
| gm-design-mock | `phase:mock`: what a mock round delivers, in what order, and its gates; writes the game's art direction. |
| gm-design-prototype | Executor only: `phase:prototype` Claude Design work (variations on a canvas, exported source); a worker asks with `Executor:` in the workpad. |
| gm-design-implement | `phase:build` / `phase:polish`, building UI from exported design source, or rebuilding an approved scene mock in the engine (`references/scene-clone.md`). |
| gm-design-pixelart | A new pixel-art character sheet (4-direction walk) by image generation from a style master plus a pose-mannequin card; grid-exact extraction and a pilot gate. |
| gm-editor-tuning | The code contract for `src/tunables.ts`, editor categories, and arena placement and playtests. |
| gm-repair | Repairing a failed build or verification gate. |
| gm-set-<set> | Using a set's adapter named by `gm.lock.json`; its pack doc holds the learnings. |
| gm-pack-adapter | Changing shared pack code or proposing a promotion. |
| gm-phaser | Phaser 4's API, one page per topic: scenes, input, physics, tilemaps, tweens, particles, moving from Phaser 3. |
| gm-three | three.js's API, one page per topic: renderer, loaders, materials, lighting, clips, shaders, post-processing. |
| vendor/gamedev, vendor/gamedev-craft | Game-development reference; load only the capability needed; `.claude/skills/gm-core/references/roles.md` lists each role's picks. |

## Standing preferences
Run `gm prefs list --scope <your game, role or lane>` before deciding anything a player sees. It adds the instance's and the game's own to core's [creator preferences](references/creator-preferences.md); on one topic the later layer stands, and `fixed` entries always hold. They win over every skill line. Cite a preference by id (`preserve-functional-controls`), never restate it. On a conflict within one layer the newest wins, or raise both quotes and dates (`preference-conflicts`). A new standing preference goes in the `preferences/` of its layer: this game's, the instance's for all its games, core's for how the product works (its README: exact words, date, source, a check or why it needs review), never only in a skill or memory.
