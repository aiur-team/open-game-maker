# RestoreBound: portable gap note

Earthbound-inspired RPG opening by Kevin's family (github.com/its-everdred/finn @ b5fa049), four classic global
scripts on Kaboom.js 3000, wrapped by an OGM bridge.

## 2026-12-16 profile census

RestoreBound declares `deck` and `handheld-android`. Both static checks failed on the raw `keydown` and `keyup`
listeners in `src/standalone.ts` (lines 13 and 22) and warned about a missing generated asset budget report. The merged
game change added pad-driven startup, host text entry, SDK saves and two browser journeys.
[Manifest](https://github.com/its-everdred/open-games/blob/936a8865eb28b85c80fb9df92fd25717728e1c33/games/restorebound/gm.manifest.json) · [Conformance change](https://github.com/its-everdred/open-games/pull/1873)

The installed release from `1c6ec8d3790094d9d3bf809171ec7e65ee97f44b` measures 14,975,287 bytes on disk. The game
directory is identical at the census revision. The asset-backed draft measures 11,841,506 bytes. The Deck profile
command reached its four-minute timeout without a report. The Android handheld command also reached that timeout. Its
report recorded a screenshot timeout at 640×480 and a closed browser at 1920×1080. A separate diagnostic sampled
20,385,320 bytes at Deck boot (1280×800) and 21,003,296 bytes at Android handheld boot (640×480).
[Measurement method](README.md#verification)

## Initial findings

| Area | Finding | Evidence |
|---|---|---|
| Source | `public/game.js` 225 KB, `sprites.js` 202 KB (palette-letter pixel grids), `music.js` 54 KB, `decor.js` 9 KB; local overrides recorded | `source.json`, `README.md:7-13` |
| Render | Kaboom WebGL only; logical 320×240, but `scale: 3` keeps a 960×720 framebuffer; integer fit; atlases cut to 1024² | `public/game.js:8-15`, `src/pixel-fit.ts:1-8`, `scripts/kaboom-atlas-plugin.mjs:1-21` |
| Input | Manifest actions `move`, `confirm`, `back`; host events turned into synthetic KeyboardEvents; game reads raw Kaboom keys and one `onClick` | `gm.manifest.json:13-30`, `src/host-input.ts:4-31`, `public/game.js:88-90,118,276-279` |
| Blockers | Start gate is a DOM `<button>` closed only by `click`; name entry needs typed text (Enter accepts defaults) | `public/page.js:12-19`, `index.html:55`, `public/game.js:425-450` |
| Saves | Own localStorage `restorebound.save.v1` {scene, flags}; host saves off | `public/game.js:44-51,84`, `src/game.ts:58` |
| Audio | Chiptune synthesized live with Web Audio oscillators | `public/music.js:38,99-130` |
| Screen | Native 4:3; 640×480 is exactly 2×; most text size 8 → 16 px at 640×480 | `index.html:36`, `public/game.js` |
| Memory | Target 300 MB PSS on WebKit | `README.md:44-48` |
| Rights | No `RIGHTS.md`; pack art from LimeZu (`audience: private`) | folder listing, `src/setting-art.ts` |

## Initial profile recommendations

**deck / handheld-android / handheld-linux (M), PGS-24**
- Start gate accepts host `confirm` (pad or key), not only click.
- Names via `host.textEntry({ kind: 'name', maxLength: 8 })`.
- Save through the SDK (`saves: true`, serialize {scene, flags}); migrate the localStorage key once.
- Replace synthetic KeyboardEvents with action reads in a thin adapter (keeps the original scripts mostly untouched).

**mini (L, MVP stretch), PGS-25:** best first web-game port.
- A `src/main.mini.ts` that provides a Kaboom-shaped facade (`add`, `sprite`, `pos`, `text`, `onKeyPress`→actions, …)
  drawing with the mini subset at 1× (320×240), so `game.js` runs mostly unmodified.
- Rasterise `sprites.js` grids to 1× indexed images at build time; bitmap font for text.
- Audio: keep the oscillator synth through the SDK audio facade (no samples needed).
- Prove ≤ 48 MB peak under the profile harness; replace LimeZu-derived art or resolve D1 before any shared export.
- Spike first (go/no-go on how much of the Kaboom API `game.js` uses).
