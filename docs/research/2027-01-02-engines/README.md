# Engines and libraries: what to reuse (looked 2027-01-02)

## Recommendation

1. Don't build a new engine. Keep Phaser for 2D games and three.js for 3D games. Both are popular, free and updated this month.
2. Don't write our own picture-and-tile drawing for flat games on three.js. Phaser already has it.
3. Stop adding to our own particle code (sparks, smoke, weather). We keep three systems for that.
4. Before writing new 3D walking, jumping or camera code, use the ready-made library.
5. No other full engine is worth moving to: a move means redoing games and tools, for little gain.
6. The editor stays ours. No ready editor found does "change the running game, from a phone, by chat".
7. Online play: our server tool (Colyseus) now does some of what our own code does. Check that before adding more.
8. Not measured: speed on real phones.

## Parts

"Lines" are non-test lines in `packages/sdk/src`. The SDK is about 47,000 in all.

| Part | What we have | Existing library | Switch | Why |
| --- | --- | --- | --- | --- |
| 2D sprites, tile maps | Phaser, plus `phaser/` (468 lines) | Phaser built in (Tiled loader, GPU tile layer) | no | Already reused. |
| Same on three.js | nothing | three-flatland: sprites, tiles, Tiled and LDtk, MIT, but alpha, 38 stars, 127 downloads a week [S9] | no, don't build; later look again | Under our 1,000-star rule. No popular one found. |
| Particles, effects | three systems: `fx/sprites3d` (459 lines), `hd2d/particles` (about 1,000), Effekseer behind `vfx/` | Effekseer (in use); three.quarks (1.7k stars, 84k/wk); Phaser's own emitters | yes: freeze now, merge later | `Fx3d`: no import found in current games or templates (a skill still names it). `hd2d` is used by Dusk Helm (on hold) and the editor, so it can't just be deleted. |
| Screen effects | `hd2d/focus`, `hd2d/lighting`, `vfx/finish` | pmndrs postprocessing (3.5k, 1.9M/wk, Zlib), three.js only | later | Use it for new three.js passes. Ours also serve Phaser. |
| 3D physics | `three/physics` (55 lines) on Rapier | already Rapier | no | Note: the old rapier.js repo is archived; the code moved into dimforge/rapier [S8]. |
| 2D physics | `motion/fall` (47 lines); Phaser Arcade unused | Phaser Arcade; Rapier 2D; planck (5.3k) | no | Tiny, predictable, also used by the multiplayer template. Use Arcade or Rapier when a game needs more, don't grow `fall`. |
| 3D character movement | `motion/slide` (110 lines) | Rapier's character controller (ships with the Rapier we have); ecctrl (835 stars, needs React) | yes, for anything new | Slopes, steps and jumps are the point where not to extend `slide`. Flat rooms can stay. |
| Cameras | `camera/` (about 970 lines) | camera-controls (2.5k, 6.1M/wk, MIT), three.js only; already listed "available" | yes for the free/watching 3D camera; no for game rigs | Orbit, damping, fit-to-box and collision are done there. Small follow rigs are fine as ours. |
| Animation | Phaser and three.js players; `three/pixel-character` | same | no | Our part is the look, not the player. |
| Entity system | none | bitECS, koota, miniplex | no | Rejected before; no new reason. |
| Level format | own `level.json`, scene documents, `iso/tiled` reader | Tiled JSON; LDtk | yes for 2D tile maps: Tiled JSON | Phaser reads Tiled itself; its parsers folder has no LDtk [S7]. Placed things can stay ours. |
| Map editor | in-app map editor (cells, brushes, pool) | Tiled (13k stars), LDtk (5.3k): desktop programs | no | Not usable inside our app on a phone. Accept their files as import if wanted. Konva is listed for a future 2D canvas. |
| Move/turn handles | `editor-rings`, `editor-projection` (200 lines) | three.js TransformControls (in three.js) | no | Ours answers over messages and works for both engines. |
| Scene editor, undo | `apps/web/src/features/editor` (about 32,000 lines of TypeScript) | PlayCanvas editor (front end MIT, back end closed [S10]); Phaser Editor ($12/month, closed [S11]); Triplex (1.3k, React only) | no | None fits our hooks or can be self-hosted as a whole. |
| Pathfinding | `nav/grid` (146 lines); recast optional | recast-navigation (478 stars), navcat (317 stars); easystarjs (last release 2020) | no | Cells are too small to replace. Recast is under 1,000 stars; the code already says an exception is pending. |
| Audio | own Web Audio buses, zzfx, Tone optional | Howler (25k, last release 2023) | no | Howler was rejected before; nothing new. |
| Networking | `net/` (about 4,200 lines) on a Colyseus 0.18 room server | Colyseus 0.18 built-in prediction, rollback, interpolation, lag compensation [S12] | later: compare | Possible overlap, the biggest one here by size. We already run 0.18. Lockstep support not confirmed. |
| Input, touch, controller | `input/` (880 lines), host draws touch buttons | nipplejs (2k) | no | One controller layer is a product rule. |
| Noise, compression, schemas | fastnoise-lite, meshoptimizer, zod | already reused | no | |

Not reviewed: saves, offline asset cache, the shims that run imported games (not asked).

## Engines

Stars from the GitHub API; downloads = npm, 26 Dec 2026 to 1 Jan 2027; all read 2027-01-02.
Size = my own `gzip -9` of the whole minified build from jsDelivr. A real game that bundles only what it uses is often smaller. "n/m" = not measured.
Phone speed: I measured none. Only our own software-drawn comparison exists [S1].
Editor column is my judgement: our editor talks to a game by messages and hooks, so in-page JavaScript can answer it.

| Engine | Stars / weekly downloads / latest release | Licence | Size gz | 2D / 3D | Agent writes plain code | Our editor can read and change it |
| --- | --- | --- | --- | --- | --- | --- |
| three.js (ours) | 124k / 50.5M / 0.188.0, 12-21 | MIT | about 198 KB (two files) | both, 2D by hand | yes | yes, today |
| Phaser (ours) | 41k / 968k / 4.3.0, 12-10 | MIT | 408 KB | 2D only | yes; official agent skills | yes, today |
| PixiJS | 49k / 1.8M / 8.24.0, 12-18 | MIT | 257 KB | 2D drawing only, no game parts | yes | yes, with hooks |
| Babylon.js | 27k / 525k / 9.40.0, 12-14 | Apache-2.0 | 1.98 MB whole; modules far smaller (n/m) | 3D first, 2D possible | yes | yes, with hooks |
| PlayCanvas (engine) | 17.7k / 193k / 2.25.0, 12-17 | MIT | 773 KB | 3D first | yes; its cloud editor is a separate product | yes, with hooks |
| react-three-fiber + drei | 35k / 8.1M / 9.8.2, 2026-10-14; drei 10.4k / 5.3M | MIT | n/m (adds React on top of three.js) | 3D | yes, as React | yes, with hooks; games become React |
| Threlte | 3.4k / 139k / 8.7.0, 11-02 | MIT | n/m | 3D, needs Svelte | yes | yes, with hooks |
| Needle Engine | 616 / 7.9k / 6.0.0-alpha.10 (npm "latest"), 12-21 | free only for non-commercial, Pro about 49 EUR per user per month [S13] | n/m | 3D | partly; built around Unity/Blender export | likely, with hooks |
| Rogue Engine | not on GitHub or npm under that name | "fair licence", pay if earning [S14] | n/m | 3D | yes, three.js inside its own desktop editor | n/m |
| Godot web export | 123k / none / repo active 12-27 | MIT | engine file large, about 1/4 after gzip [S15] | both | text files, own language; web builds can't use C# | only through a bridge written in Godot; our SDK doesn't run inside |
| Defold | 6.6k / none / repo active 01-02 | own licence: free for games, may not be sold as an engine [S16] | n/m | mainly 2D | Lua, text files | same bridge problem |
| Excalibur | 2.4k / 24k / 1.0.1, 11-13 | BSD-2 | n/m | 2D | yes, TypeScript; Tiled and LDtk plugins | yes, with hooks |
| KAPLAY | 1.9k / 11k / 3001.0.19, 2025-06-15 | MIT | 69 KB | 2D | yes, very simple | yes, with hooks |
| LittleJS | 4.5k / 7.2k / 1.31.13, 01-02 | MIT | 205 KB | 2D | yes | yes, with hooks |
| melonJS | 6.6k / 3.8k / 20.27.0, 01-02 | MIT | n/m | 2D | yes | yes, with hooks |
| GDevelop | 30.9k / not an npm engine / repo active 01-02 | mixed ("NOASSERTION" on GitHub) | n/m | both | no: event sheets in its own editor | no fit |
| Cocos | 10k / n/m / repo active 12-17 | "NOASSERTION" on GitHub | n/m | both | TypeScript, but editor-centred | n/m |
| Galacean | 5.9k / 3k / 1.6.14, 11-20 | MIT | n/m | both | yes | n/m |

## 2D games: keep Phaser

- Phaser gives sprites, animation, tile maps, particles, cameras and text. On three.js we would write or adopt each one.
- Our own comparison [S1]: three.js downloaded less (320 against 590 KB) and started sooner, with the same frame time in a
  software-drawn browser. The editor worked the same. Blur came from a setting, not the engine. It tested plain boxes only.
- PixiJS is the popular drawing-only choice; we would then own the whole game layer. No reason to move.
- Choose again only if a maintained three.js sprite and tile library passes 1,000 stars, or a maker needs a turning camera.

Stop building now:

- Sprite-sheet and tile-map drawing for flat games on three.js.
- New effect kinds in `fx/sprites3d` and a second particle feature set in `hd2d` where Effekseer or Phaser emitters do it.
- A tile-map file format of our own.
- New slope, step or jump code in `slide`; new orbit or watch-camera code.
- New netcode features, until compared with Colyseus 0.18.

Small wins named by the comparison: offer whole-number scaling in the 2D starter; "New scene" for 2D games.

## Uncertain

- Phone speed and battery: nothing measured for any engine.
- Sizes are whole builds, not what a game would ship; several not measured.
- "No import found" for `Fx3d` is from local checkouts of the core and open-games, not every game anywhere.
- Colyseus overlap is from its front page, not from reading both codebases.
- Editor fit for engines we don't run is judgement, not tried.
- Unreal 5.9 reportedly has an experimental web build (seen in search results only, not checked, source build needed).
- Rogue Engine's current terms: older listings only.
- Download counts include automated installs; compare them only roughly.

## Sources (all read 2027-01-02)

- Stars, licences, activity: `https://api.github.com/repos/<owner>/<repo>` for each project.
- Downloads and releases: `https://api.npmjs.org/downloads/point/last-week/<package>`, `https://registry.npmjs.org/<package>`.
- Sizes: `https://cdn.jsdelivr.net/npm/<package>@<version>/<minified file>`.
- [S1] `git show nucgm/5218:prototypes/2d-on-3d/README.md`
- [S2] `packages/sdk/README.md`, `packages/sdk/src`
- [S3] `docs/architecture/editor-kit.md`
- [S4] `skills/gm-core/references/external-resources.md`
- [S5] `docs/research/v0.3/A4-engine-sdk-editor.md`
- [S7] https://github.com/phaserjs/phaser/tree/v4.3.0/src/tilemaps/parsers
- [S8] https://github.com/dimforge/rapier.js (README notice)
- [S9] https://github.com/thejustinwalsh/three-flatland
- [S10] https://blog.playcanvas.com/playcanvas-editor-frontend-is-now-open-source (and its forum thread, via search)
- [S11] https://phaser.io/editor
- [S12] https://docs.colyseus.io/
- [S13] https://needle.tools/pricing (via search summary)
- [S14] https://beardscript.itch.io/rogueengine (via search summary)
- [S15] https://docs.godotengine.org/en/stable/tutorials/export/exporting_for_web.html
- [S16] https://defold.com/license/
