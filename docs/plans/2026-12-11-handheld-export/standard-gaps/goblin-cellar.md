# Goblin Cellar: portable gap note

3D iso roguelite dungeon crawl (three.js), solo.

## 2026-12-16 profile census

Open Games `936a8865eb28b85c80fb9df92fd25717728e1c33` declares zero portable targets for Goblin Cellar. The reduced
rendering tier and compact HUD landed with a passing checkout build. The merge record leaves Deck and Android handheld
journeys and the 30% frame-time comparison for the asset host. Build size, peak memory and profile verdicts are
unmeasured. [Manifest](https://github.com/its-everdred/open-games/blob/936a8865eb28b85c80fb9df92fd25717728e1c33/games/goblin-cellar/gm.manifest.json) · [Reduced tier and compact HUD](https://github.com/its-everdred/open-games/pull/1868)

## Initial findings

| Area | Finding | Evidence |
|---|---|---|
| Render | three.js 0.186.1 WebGL via SDK `createRenderer` (`powerPreference: high-performance`) | `src/main.ts:103`; `packages/sdk/src/three/renderer.ts:34-39` |
| Cost centres | PCF shadows (1024² cellar, 2048² outdoors), ACES tone mapping, point light per torch, fog-of-war shader patch, full-screen blur pass, Effekseer WASM | `src/main.ts:104-105`, `src/scene.ts:62,180,333`, `src/lighting.ts:9-34`, `src/view-blur.ts:61-98`, `src/main.ts:8-9,162-172` |
| Tiers | Only DPR and AA change; shadows, post and lights always on | `packages/sdk/src/assets/tier.ts:61-70` |
| Assets | 193 lock entries: 154 GLB, 33 MP3, 1 WAV, 4 PNG, 1 TTF; lazy walls/music/ambience; budgets only for lazy groups | `assets.lock.json`, `gm.manifest.json:413-429` |
| Input | Actions `move`, `aim` (sticks) + 7 buttons; two-stick touch with tap-to-attack; reads only SDK frames | `gm.manifest.json:10-138`, `src/main.ts:197-199`, `src/game.ts:508-524` |
| Pad issues | Game passes rig-style map (`south/west/east`, `rightStick→look`) that does not match host names or its own `aim`; host default puts `potion` and `block` on RB; D-pad not bound to `move` | `src/main.ts:198-199`; `packages/host/src/gamepad.ts:38-49,220` |
| Text | Initials `<input>` with raw listeners (stick+confirm also works) | `src/ui.ts:81-94,139-147` |
| Saves / scores | SDK saves; local top 10 `{initials, score}` | `gm.manifest.json:353`, `src/game.ts:23-31,466-467`, `src/features/score.mjs:31-34` |
| Net | `capabilities: []`, solo, offline once cached | `gm.manifest.json:7` |
| Host coupling | Registers `/game-cache.js` with scope `/g/` | `src/main.ts:332` |
| Screen | any orientation, `minLogical` 360×640; fixed-px HUD (38 px chips, 76 px inset); no 4:3 art | `gm.manifest.json:155-161`, `design/ui/cellar-ui.css:67`, `src/ui.css:22` |

## Initial profile recommendations

**deck (S–M) / handheld-android (M), PGS-22**
- `portable.pad`: `aim` → right stick, `attack` south, `use` west, `block` l1, `potion` r1, `healthPotion` north,
  `firePotion` east (decide final layout in a review round); drop the rig-style map at `src/main.ts:198-199`.
  D-pad drives `move` via host synthesis on stickless profiles.
- Initials → `host.textEntry({ kind: 'initials', maxLength: 3 })`; top 10 → `@gm/sdk/scores` table `run/best`.
- Real `low` tier (standard §4.7): shadows off, blur pass off, torch point lights baked to emissive/vertex light,
  Effekseer swapped for SDK sprite FX. Copy the `hd2d` governor pattern (`packages/sdk/src/hd2d/quality.ts:34-45`).
- Do not register the host service worker when not under `/g/` (export builds).
- HUD reflow for 640×480 and `handheld-4x3` title art.

**handheld-linux (L, later):** WASM Effekseer and the shadow path must be proven on Mali-G31; the low tier above is
the precondition.

**mini (XL, deferred):** would need pre-rendered iso sprites from the GLBs (gm-sprite-forge `from-model`) and a Canvas2D
renderer; memory for 154 models is out of reach otherwise.
