# Dusk Helm: portable gap note

2D isometric pixel-art action RPG on Phaser 4 with HD-2D effects.

## 2026-12-16 profile census

Open Games `936a8865eb28b85c80fb9df92fd25717728e1c33` declares zero portable targets for Dusk Helm. The Deck and Android
handheld journeys and the ≤ 32 MB decoded-audio target remain open. Build size, peak memory and profile verdicts are
unmeasured. [Manifest](https://github.com/its-everdred/open-games/blob/936a8865eb28b85c80fb9df92fd25717728e1c33/games/dusk-helm/gm.manifest.json) · [Dusk Helm conformance](https://github.com/its-everdred/open-games/issues/1843)

## Initial findings

| Area | Finding | Evidence |
|---|---|---|
| Disk | 729 MB folder, 711 MB of it `review/` media; nothing in `review/`, `design/`, `tests/`, `qa/` ships; `public/` is rebuilt from the blob store | `.gitignore:2`, `scripts/stage-media.mjs:7` |
| Render | Phaser 4.2.1 `Phaser.AUTO` (Canvas possible); HD-2D lighting, focus blur and particles; `pickQuality` returns `off` without WebGL; frame governor high→low→off at 30 fps; stall guard | `packages/sdk/src/phaser/game.ts:37-38`, `src/main.ts:493`, `packages/sdk/src/hd2d/quality.ts:16,34-45`, `src/features/hd2d-guard.ts:13-30` |
| Second canvas | Character-select backdrop forces `Phaser.WEBGL`; failure is caught | `src/features/camp-select-scene.ts:89`, `src/features/character-select.ts:44-49` |
| Assets | 392 lock entries (347 png, 26 mp3, 15 wav, 4 ogg), nearly all `lazy:*`; no `assetBudgets`; build tiers `mobile,desktop` only; 2.5 MB/2.4 MB/1.5 MB title PNGs imported raw | `assets.lock.json`, `package.json:10`, `src/title.ts:57-60` |
| Input | `move` + 7 buttons; reads host frames; host default clamps button 7 so `map` and `inventory` share RB, nothing on Select/Start; game's `attachInput` pad map covers only move/attack/use | `gm.manifest.json:13-22`, `src/input/combat.ts:15-30`, `packages/host/src/gamepad.ts:41-46`, `packages/sdk/src/camera/mapping.ts:18-24`, `src/main.ts:566` |
| Layout | Fixed 230 px touch band; orbs shrink below 500 px height | `src/ui/layout.ts:3,14,26` |
| Saves | `Saves` class through host checkpoint to SDK cloud saves; standalone host advertises no capabilities | `src/saves/index.ts:26-127`, `src/game.ts:704-705`, `src/standalone.ts:28` |
| Net | Room hooks exist; `capabilities: []`; standalone boot works | `src/game.ts:706-711`, `src/standalone.ts` |
| Audio | Whole tracks decoded with `decodeAudioData` and cached with no eviction (~40 MB PCM per 2-min stereo track) | `src/audio/soundtrack.ts:18,30-33` |

## Initial profile recommendations

**deck (S–M) / handheld-android (M), PGS-23**
- `portable.pad`: `attack` south, `roll` east, `use` west, `charge` north, `block` l1/r1 per review, `map` select,
  `inventory` r1 (Start stays host pause). Remove the rig map at `src/main.ts:566`.
- Replace the fixed 230 px band with `viewport.controlsInset` (standard §4.1, needs PGS-04 and architecture T5).
- Music: stream or chunk-decode and evict (standard §4.7); this is also the biggest memory risk on Android handhelds.
- Build the `low` tier (`gm build assets --tier mobile,desktop,low`); convert title PNGs through the image pipeline;
  add `handheld-4x3` title and loading art.
- Local saves through the SDK local mode (PGS-06) so the standalone/export build keeps progress.

**handheld-linux (L, later):** prove every scene on Phaser's Canvas renderer (or WebGL2 on GLES3), DOM menus via the
canvas menu backend.

**mini (XL, deferred):** Phaser plus the asset set exceed the subset and 48 MB; would need a mini entry with its own
renderer. Not in the MVP.
