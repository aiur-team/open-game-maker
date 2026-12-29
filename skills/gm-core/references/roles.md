# Ticket roles

Every game ticket carries `game:<slug>` and `area:<name>`, and may carry `role:<name>` labels. Two levels, no more: an
area groups roles, a role names its skills. A role on its own stands for its area.

**A ticket needs an area (`area:<name>`); a role (`role:<name>`) is the writer's hint. The implementer decides: first,
and again when the problem turns out to be another one, compare the hint with the problem, then take, add or drop
roles.** `gm skills role <name>` prints a role's skills to load, `gm skills role area:<name>` an area's roles, and
`gm skills search <words>` finds both, and the design concepts and game mechanics that go with them.

The pull request says it in one line of this form, with labels separated by commas or `none`:
`Roles: used <roles>; added <roles>; dropped <roles>`. Used is what the work took, added is what of that the ticket did
not name, dropped is what the ticket named and the work did not need.

A workflow labels a ticket that has no area with what `gm skills label` finds in its title, and leaves labels a person
set alone. `area:unsure` means nothing matched: the start text then lists every area and role, and the agent picks.
`gm skills preload --ticket <n>` prints that start text for any agent aiur does not start.

aiur inlines the skills of each label at the start (`agent.skills.by_label`): an area gives gm-core, and `gm context`
adds the area's short list to it; a role gives its mandatory skills. Nothing is inherited or merged.

These tables are the one source: `gm skills config` prints the aiur config from them, the builder writes its labels
into each game daemon's config, and `gm plan check` refuses a ticket whose area or role is not in them.

### area:play

Often with: `role:ui`, `role:vfx`, `role:audio`, `role:3d`

| Label | Work | Mandatory skills |
|---|---|---|
| `role:gameplay` | rules, controls, entities, camera follow, maps and game feel | gm-core, gm-input, gm-verify, gm-qa, gm-map-inspiration, gm-game-feel, gm-playtest |
| `role:controls` | input actions, controller and touch controls, remapping, focus and pause | gm-core, gm-controls, gm-input, gamedev-craft-controls, gm-game-feel, gm-verify |
| `role:combat` | attacks, defence, enemies, damage, difficulty and hit feel | gm-core, gm-combat, gm-game-feel, gm-input, gm-editor-tuning, gm-verify, gm-qa |
| `role:progression` | waves, drafts, economy, difficulty, onboarding, saves and unlocks | gm-core, gm-progression, gm-editor-tuning, gm-playtest, gm-qa |
| `role:multiplayer` | rooms, shared state and netcode | gm-core, gm-multiplayer-ready, gm-qa, gm-qa-multiplayer, gamedev-craft-coop |

### area:world

Often with: `role:visual`, `role:sprite`, `role:vfx`, `role:gameplay`

| Label | Work | Mandatory skills |
|---|---|---|
| `role:setting` | maps, levels, ground, paths, lighting and environment dressing | gm-core, gm-map-inspiration, gm-level-design, gm-assets, gm-design-loop, gm-verify, gm-image-mock |
| `role:3d` | models, rigs, clips, 3D scenes, cameras and assets | gm-core, gm-3d, gm-reference-qa, gm-verify |
| `role:assets` | pack adapters, variants and showcases | gm-core, gm-verify, gm-asset-variants, gm-pack-adapter, gm-asset-showcase, gm-dream-loop |

### area:look

Often with: `role:controls`, `role:3d`, `role:assets`, `role:audio`

| Label | Work | Mandatory skills |
|---|---|---|
| `role:visual` | art style, palette, key art and the finish of a whole picture | gm-core, impeccable, gm-verify, gm-pixel-art, gm-ui-hud, gm-image-mock, gm-dream-loop |
| `role:ui` | HUD, menus, prompts, on-screen controls and readable text | gm-core, gm-design-loop, impeccable, gm-ui-hud, gm-input, gm-verify, gamedev-craft-feedback, gamedev-craft-onboarding, gamedev-craft-visual-readability |
| `role:design` | a screen built from an approved design source, matched part for part | gm-core, gm-design-implement, gm-design-loop, impeccable, gm-ui-hud, gm-verify |
| `role:concept` | image mocks, art direction and concept rounds | gm-core, gm-design-mock, gm-image-mock, gm-assets, gm-verify |
| `role:sprite` | 2D sprites, sheets, frame timing and pixel finish | gm-core, gm-sprite-animation, gm-pixel-art, gm-asset-variants, gm-verify |
| `role:vfx` | effects, shaders, post-processing, frame rate and quality tiers | gm-core, gm-vfx, gm-performance, gm-verify, gamedev-craft-frame-pacing, gamedev-craft-loading |

### area:sound

Often with: `role:combat`, `role:gameplay`, `role:vfx`

| Label | Work | Mandatory skills |
|---|---|---|
| `role:audio` | music, sound effects and voice | gm-core, gm-audio, gm-voiceover, gamedev-craft-audio |

### area:plan

Often with: `role:concept`, `role:setting`, `role:gameplay`

| Label | Work | Mandatory skills |
|---|---|---|
| `role:game-design` | scope, flow, plans and creator options | gm-core, gm-research, gm-new-game, gm-image-mock |
| `role:import-game` | existing games brought into OGM: research, first playable version, one specialist per vertical | gm-core, gm-import-game |

### area:check

Often with: `role:controls`, `role:multiplayer`, `role:ui`, `role:vfx`

| Label | Work | Mandatory skills |
|---|---|---|
| `role:qa` | playtests, journeys and verification | gm-core, gm-qa, gm-verify, gm-playtest, gamedev-craft-playtesting, gamedev-craft-audit |

### area:software

Often with: `role:ui`, `role:design`, `role:qa`, `role:multiplayer`

| Label | Work | Mandatory skills |
|---|---|---|
| `role:app` | the web app: its screens, editor, chat, settings and studio pages | gm-core, gm-glass, impeccable, gm-design-implement |
| `role:service` | the API, rooms server, database, jobs, sign-in and hosting | gm-core, gm-research, gm-qa |
| `role:tooling` | the gm CLI, CI, scripts, checks and skills | gm-core, gm-research |

## Every role

Every role set starts with gm-core: its [Load when… index](../SKILL.md#load-when) lists every other skill and its
[Other tools](../SKILL.md#other-tools) every tool (gm CLI, generators, packs and catalogue, vendored skills, host steps).

## Routing an ask

Filing a ticket, run `gm skills route "<title and body>"` and add the labels it prints: the area, and up to three roles
with the words that matched. A weak match gives the area only; add no role you are not sure of. Its table,
[capabilities.json](capabilities.json), maps each kind of work to its labels, with the words that identify it and, where
skills compete (UI and design), why the chosen set wins and the evidence. A screen built from an approved design source
gets `role:design` as well as `role:ui`; an OGM app screen gets `build-lane:web` (gm-glass). When a bake-off picks a
new winner, change the role row above and the kind's `why` and `evidence` together.

## The game label

`game:<slug>` maps to `gm-core`, `gm-design-review` (any game ticket can owe the creator a round) and the set skill
`gm-set-<set>`, where `<set>` is the `set` in `games/<slug>/gm.lock.json` (a game with no set gets no set skill). It
carries game-wide context only; the work skills come from the roles.

Skills stay general. What one game, pack or tool has taught us is in its context doc (Open-Games
`docs/<slug>/CONTEXT.md`, `docs/packs/<pack>.md`; core `docs/tools/<tool>.md`), named on the ticket's `Context:` line
and read before work (gm-core, Context docs). The set skill is only the adapter route; its pack doc holds the learnings.

## Recommended manuals and vendored skills

A role's recommended pages are loaded on demand: open one when the step it names comes up. They never replace the
role's mandatory skills, which are inlined at the start. Paths are relative to `.claude/skills/`.

Three.js games load the `gm-three` rows, Phaser games the `gm-phaser` rows; `gamedev` rows suit both.

### role:3d

| Skill | Load when |
|---|---|
| `gm-three/references/lighting.md` | adding or tuning lights, shadows, or environment lighting |
| `gm-three/references/materials.md` | choosing or tuning a material |
| `gm-three/references/textures.md` | colour spaces, UVs, or texture memory |
| `gm-three/references/postprocessing.md` | bloom, ambient occlusion, or another screen effect |
| `gm-three/references/performance.md` | draw calls, instancing, LOD, or a frame budget |
| `gm-three/references/scene-setup.md` | the renderer, scene, resize, or render loop |
| `gm-three/references/materials-lighting.md` | a model that looks black, flat, or wrong |
| `vendor/gamedev/camera-systems/SKILL.md` | a follow, orbit, or framing camera |
| `gm-three/references/animation.md` | the mixer, crossfades, or `SkeletonUtils.clone` |
| `gm-three/references/loaders.md` | loading GLB, textures, or Draco/Meshopt data |
| `gm-three/references/gltf-loading.md` | a GLB that loads wrong (scale, axes, skins) |

`gm-dream-loop` matches a whole render to approved concept art; open it for look milestones.

### role:visual

| Skill | Load when |
|---|---|
| `vendor/gamedev/game-ui-ux/SKILL.md` | HUD, menus, anchors, safe areas, or focus order |
| `gm-three/references/postprocessing.md` | a screen effect in a three.js game |
| `gm-phaser/references/scale-and-responsive.md` | scaling and aspect in a Phaser game |
| `gm-phaser/references/text-and-bitmaptext.md` | readable text in a Phaser game |
| `gm-phaser/references/filters-and-postfx.md` | a screen effect in a Phaser game |
| `vendor/frontend-design/frontend-design/SKILL.md` | layout and type of menus, HUD and app screens; the approved targets and the app's prototype palette tokens win |
| `vendor/sprite-forge/generate2dsprite/SKILL.md` | a 2D sprite no pack has (images through the broker: gm-asset-variants, Generation) |
| `vendor/video-to-game/references/study-the-video.md` | the creator's clip is the look to match, or a build is compared with it |

### role:gameplay

| Skill | Load when |
|---|---|
| `vendor/gamedev/game-feel/SKILL.md` | trauma math or easing behind gm-game-feel's numbers |
| `vendor/gamedev/input-systems/SKILL.md` | actions, buffering, coyote time, rebinding, or touch |
| `gm-phaser/references/input-keyboard-mouse-touch.md` | pointer, keyboard, or touch input in a Phaser game |
| `gm-phaser/references/physics-arcade.md` | movement and collision in a Phaser game |
| `gm-phaser/references/tweens.md` | eased motion in a Phaser game |
| `gm-phaser/references/cameras.md` | follow, shake, or zoom in a Phaser game |

A camera, easing or "built, but feels wrong" note: gm-game-feel's
[camera and motion](../../gm-game-feel/references/camera-and-motion.md).

`gm-combat`, `gm-progression` and `gm-performance` are the first on-demand skills for gameplay: open them when the
ticket touches attacks and enemies, pacing and rewards, or frame rate.

### role:combat

| Skill | Load when |
|---|---|
| `vendor/gamedev/game-feel/SKILL.md` | trauma math or easing curves behind gm-game-feel's tiers |
| `vendor/gamedev/physics-tuning/SKILL.md` | a fixed step, tunnelling, or continuous collision |
| `gm-phaser/references/tweens.md` | eased motion in a Phaser game |
| `gm-phaser/references/cameras.md` | shake or camera push in a Phaser game |
| `gm-phaser/references/physics-arcade.md` | hitboxes and knockback in a Phaser game |

### role:qa

| Skill | Load when |
|---|---|
| `vendor/gamedev-craft/gamedev-craft-shipping/SKILL.md` | checking a build before a release or public demo |
| `vendor/gamedev-craft/gamedev-craft-vertical-slice/SKILL.md` | judging whether a slice is ready to show |

### role:progression

| Skill | Load when |
|---|---|
| `vendor/gamedev/save-systems/SKILL.md` | save slots, versions, or migrations |
| `vendor/gamedev/procedural-gen/SKILL.md` | seeded runs, waves, or generated rewards |
| `vendor/gamedev/level-design/SKILL.md` | pacing a level or a run |
| `vendor/gamedev/prototype-fast/SKILL.md` | a timeboxed slice that tests one loop |

### role:sprite

| Skill | Load when |
|---|---|
| `vendor/sprite-forge/generate2dsprite/SKILL.md` | a 2D character, prop or FX sheet no pack has |
| `vendor/sprite-forge/video2dsprite/SKILL.md` | turning a clip the creator supplies into 2D frames |
| `vendor/sprite-forge/codeart2d/SKILL.md` | an explicit last resort: sprites drawn in code |

### role:ui

| Skill | Load when |
|---|---|
| `vendor/gamedev/game-ui-ux/SKILL.md` | HUD anchors, safe areas, focus order, or the screen stack |
| `vendor/gamedev/input-systems/SKILL.md` | rebinding or buffering |
| `vendor/frontend-design/frontend-design/SKILL.md` | type and layout of menus and HUD; the approved targets win |
| `gm-phaser/references/scale-and-responsive.md` | scaling and aspect in a Phaser game |
| `gm-phaser/references/text-and-bitmaptext.md` | readable text in a Phaser game |
| `gm-phaser/references/input-keyboard-mouse-touch.md` | pointer, keyboard, or touch input in a Phaser game |

### role:vfx

| Skill | Load when |
|---|---|
| `gm-three/references/performance.md` | draw calls, instancing, or a frame budget |
| `gm-three/references/postprocessing.md` | bloom or another screen effect in a three.js game |
| `gm-three/references/shaders.md` | a custom shader |
| `gm-phaser/references/particles.md` | emitters in a Phaser game (cap with `maxAliveParticles`) |
| `gm-phaser/references/filters-and-postfx.md` | a screen effect in a Phaser game |
| `vendor/gamedev/physics-tuning/SKILL.md` | the fixed step behind render interpolation |

### role:setting

| Skill | Load when |
|---|---|
| `vendor/gamedev/level-design/SKILL.md` | blockout, gating, or encounter spaces |
| `vendor/gamedev/procedural-gen/SKILL.md` | scattered or generated dressing |
| `gm-phaser/references/tilemaps.md` | a tile-based level in a Phaser game |

Open `gm-hd2d` when the game uses `@gm/sdk/hd2d`, and `gm-design-implement` (`references/scene-clone.md`) for the build round of an approved scene mock.

### role:audio

| Skill | Load when |
|---|---|
| `vendor/gamedev/audio-design/SKILL.md` | buses, ducking, adaptive music, or SFX variation |
| `gm-phaser/references/audio-and-sound.md` | playing sound in a Phaser game |

Open `gm-game-feel` for the timing a hit, combo or pickup sound lines up with, and `gm-trailer` for a review clip with
game audio.

### role:game-design

| Skill | Load when |
|---|---|
| `vendor/gamedev-craft/gamedev-craft-vertical-slice/SKILL.md` | scoping a first playable or public demo |
| `vendor/gamedev/prototype-fast/SKILL.md` | a timeboxed slice that answers one question |
| `vendor/gamedev/level-design/SKILL.md` | blockout, pacing, gating, or encounters |
| `gm-phaser/references/tilemaps.md` | a tile-based level in a Phaser game |
| `vendor/video-to-game/references/study-the-video.md` | the creator's clip is the look to match |

### role:assets

| Skill | Load when |
|---|---|
| `vendor/sprite-forge/generate2dsprite/SKILL.md` | a 2D character, prop or FX sheet no pack has |
| `vendor/sprite-forge/generate2dmap/SKILL.md` | a 2D tilemap, prop pack or parallax background |
| `vendor/sprite-forge/video2dsprite/SKILL.md` | turning a clip the creator supplies into 2D frames (its one-clip pipeline, never Generate) |

Sprite Forge rows are for 2D games and follow gm-asset-variants (Generation): generation needs no ask, images go only
through the broker (`gm-image-mock`), pack references only when their rights include `style-reference`, no provider key.

## Everything else is on demand

Every first-party skill is listed once, with when to load it, in gm-core's
[Load when… index](../SKILL.md#load-when); open any of them when the step it names comes up. Find others with
`gm skills search <words>` and read one with `gm skills show <name>`. The index and the catalog are for discovery;
they never replace the inlined set.
