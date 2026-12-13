# Blobs VS Blocks on the Miyoo Mini Flip (the MVP subject)

**2026-12-11 · design for tickets HX-50 to HX-58 · decisions D19–D25 in [decisions.md](decisions.md) ·
runtime evidence in [research/blobs-flip-spike.md](research/blobs-flip-spike.md).**

> "blobs on flip is my MVP" (Kevin, 2026-12-11)

## Acceptance

The MVP is done when Kevin plays Blobs VS Blocks on his Miyoo Mini Flip:

- **Modes:** solo Endless and Versus-CPU at least; online comes later.
- **Install and update the planned easy way:** download from the app, unzip once, then "Update all" over Wi-Fi.
- **Controls:** the Flip's own buttons.
- **Score sync:** his score syncs back and shows on the Blobs tile in OGM.
- **Look:** it reads as Blobs (anime battle, intense) at phone-size quality, not a debug board.
- **Look approval:** Kevin approves stills of the Flip build in the harness before he touches hardware (HX-56).

## 1. What runs, and what is new

| Part | Source | Status |
|---|---|---|
| Rules: Blocks, Blobs, Both, attack, match lifecycle, solo Endless | `games/blobs/src/features/rules/**`, `src/features/solo.ts`, `src/features/score.ts` | **Unchanged.** The spike ran them in QuickJS-ng with V8-identical digests |
| CPU opponent, levels 1–5 | `src/features/cpu/**`, `design/game/level.json` presets | **Unchanged code.** It runs on the Player's second core (HX-57). The Flip offers levels 1–3 until a search optimisation lands |
| Mini entry and flow | New `games/blobs/src/main.mini.ts` + `src/mini/**` | **New** (HX-50). Boots the SDK fixed step and drives the title → mode → character → match → results flow with the canvas menu backend (PGS-11) |
| Mini renderer | New `games/blobs/src/mini/render/**` | **New** (HX-52). Mini Canvas2D subset only (standard §4.7) |
| Mini art | Baked from the existing three.js render and the approved HUD | **New pipeline, no new art** (HX-51) |
| Mini audio | The existing tracks, SFX and voice, re-encoded for the `mini` tier | **New tier** (HX-53) |
| Input | Blobs' declared actions (`gm.manifest.json` `inputs.actions`), bound by the host's Miyoo profile | **New mapping** (HX-54) |
| Scores | `src/features/profile.ts` tables → `@gm/sdk/scores` | **Moved into the MVP** (HX-55; previously part of PGS-21) |

The web build keeps its three.js renderer. `main.mini.ts` is a second entry over the same simulation (standard S2),
declared in the manifest's `portable.entries.mini`.

## 2. Screen and layout

**Native resolution, not 320×240 at 2×.** Blobs draws at the panel's native **752×560**, with a **640×480** layout for
firmwares that run the panel at 640×480 (D21).

D5's 320×240-at-2× stays the rule for pixel-art games. Blobs' pieces are lit, anti-aliased 3D renders, so halving
them would read as a debug board. The `pixel-integer-scale` preference governs pixel art, and nothing here is scaled:
sprites are baked at the size they are drawn.

| Screen | 752×560 layout | 640×480 layout |
|---|---|---|
| **Versus-CPU** (Blobs v Blocks, Blobs v Blobs, Blocks v Blocks, Both) | Two boards side by side. Board area 440 px tall: Blobs board 6×12 at **36 px** cells (216×432), Blocks board 10×20 at **22 px** cells (220×440). Centre column 200 px: each side's NEXT tray and HOLD, the incoming-pressure queue and the chain counter. Bottom band 96 px (the anime HUD's own `animeHudReserve` cap): two combo bars, the clash, and each side's fighter strip standing between the bars | Same layout scaled by 0.85, re-baked rather than scaled: Blobs 30 px cells (180×360), Blocks 18 px cells (180×360), 80 px band |
| **Solo Endless** | One board centred, at 40 px Blobs cells or 24 px Blocks cells. The left column holds score, level and lines or chains; the right column holds NEXT and HOLD. The 96 px band carries the player's fighter and the combo bar | Same, at 34 px or 20 px cells |
| **Menus** (title, mode, CPU level, character, results) | The approved title and menu art from `source-assets/menu-r3/` and `assets/generated/`, cropped to 4:3, with canvas-menu gem buttons baked from `src/assets/gem-button-*.webp` | Same art, own crop |

- **Text:** Fredoka (OFL, `src/ui/fonts/Fredoka.woff2`), baked into SDK bitmap fonts at 16, 20, 24 and 40 px. The
  smallest glyph is 16 device px, which meets the standard's `mini` minimum (§1.4: 8 logical px at 320×240 = 16 device
  px). PGS-09's `mini` text check measures it.
- **Prompts:** controller icons, never letters (preference `controller-icons`).

## 3. Look: anime battle at phone-size quality

Blobs' direction is anime battle: intense and full of action. On the Flip that comes from four things, all drawn from
the art Kevin already approved:

1. **Pieces that look like the game's pieces.** The goo blobs keep their faces and the wooden blocks keep their rivets.
2. **The VS band.** The speed-line background, the combo bars filling in coloured layers, the clash when both sides
   chain, and the blast that lands on the other board (the anime HUD, approved 2026-12-02, #1253).
3. **The fighters.** Each side's chosen character stands in the band, idling, and swings on every chain link
   (`src/ui/anime-hud/fighters.ts`).
4. **Feedback.** Chain and combo callouts, a board shake on a big clear, a hit flash, and the announcer and fighter
   voice lines.

### 3.1 How every pixel is derived (HX-51)

The rule: **no new invented art.** Every mini sprite is a capture of what the web build already draws. Each one is
captured in headless Chromium by the game's own code, at the exact pixel size the Flip draws it, then registered with
its sources.

| Mini asset | Derived from | How (existing pipeline) |
|---|---|---|
| Blob sprites: 6 colours × 16 neighbour-connection masks (N/E/S/W), idle and 3 squash frames | The goo layer (`src/render/goo.ts` `createGooLayer`) with `MEADOW_PALETTE.colourFill` | Generalise `scripts/piece-choice-render.ts`, which already renders transparent blob and block PNGs from the in-play geometry and faces. Render each mask at the cell size per layout (36/30/40/34 px + 4 px bleed) |
| Blob faces: idle, blink, cheer, worried | `assets/face/faces-versus.png` (`tools/face-atlas.mjs`, #1495) | Downscale with sharp (Lanczos) to the face box per cell size; composite at draw time |
| Wooden blocks: 7 colours, active, settled, ghost, nuisance | `createBlockFactory` (`src/render/board.ts`, `wood-block.ts`, `wood-block-rivets.ts`) | Same `piece-choice-render` path, one cell per colour; the ghost is drawn with `globalAlpha` |
| Clear pops and chain bursts (6–8 frame flipbooks) | The web build's clear effects | Step `?capture` scenarios (`src/features/declared-scenarios.ts`), crop each cell's region |
| VS band: speed-line background loop (4 frames), combo bars per colour layer, clash and blast flipbooks | The anime HUD's own Canvas2D path (`?nogl` forces it; `?capture` hands its clock to the harness) | Playwright at 752×560 and 640×480 with `?animehud=on&nogl&capture`, stepping the clock. Frame grabs go to atlases ≤ 512 px |
| Board frames | `src/ui/anime-hud/board-frames.ts` | Same capture, one 9-slice per board size |
| Fighters: idle and attack strips for hob, pip, nim, mossbeard, widow and cinder | `TINY_ROSTER` strips (`src/data/tiny-roster.ts`, `assets/sprites/tiny-*.png`, public in-build) | Already 2D. Crop with the existing `ATTACK_SHIFT` table and re-pack; no redraw |
| Title, mode, character and results backgrounds | `source-assets/menu-r3/title-r3.png`, `solo-end-r3.png`, `assets/generated/select-clearing-landscape.webp`, `roster-select-background.webp` (all public, free) | 4:3 crop at 752×560 and 640×480 via `tools/menu-stills.mjs` with `MENU_SIZES=752x560,640x480` |
| Mode icons, gem buttons, versus-clash badge | `src/assets/pieces-*.webp`, `gem-button-*.webp`, `versus-clash.webp` | Downscale only |
| Bitmap fonts | `src/ui/fonts/Fredoka.woff2` (OFL) | Bake with the PGS-10 bitmap-font tool at 16/20/24/40 px |

- **Provenance.** Each baked file is registered with `gm assets register --made-by-agent`, and its source asset ids
  are recorded as `derivedFrom`. The rights of the derived file are the most restrictive of its sources (HX-18 reads
  them).
- **Pipeline.** The bake is one script, `games/blobs/tools/mini-bake.mjs`. It is re-runnable, so a change to the web
  art re-bakes the Flip art in one command.
- **Check before review.** `gm-reference-qa` compares each baked cell against the same capture at phone size,
  downscaled, before the review card. It catches crops, wrong colours and missing faces.

### 3.2 Review card before hardware (HX-56)

Before Kevin installs anything, the harness renders the real Flip build in `ogmrt` at 752×560, using scripted replays
(`ogmrt blobs.js --replay <scenario> --dump <tick>:<png>`):

- The title screen and the mode and CPU-level select.
- Solo Endless: a Blobs board mid-chain, and a Blocks board after a 4-line clear.
- Versus-CPU: Blobs v Blocks at a clash, with both combo bars filling.
- Results, with the score and the "Synced to OGM" toast.

Next to each still sits the same moment from the phone build (`scripts/review-targets.mjs`, `tools/menu-stills.mjs`).
The card also carries:

- a 10 s GIF of Versus-CPU from the dumps;
- the contact sheet of baked sprites.

It is posted with `gm review post` under `gm-design-review`, with one question per screen. HX-40's device run waits on
Kevin's approval (gate `kevin-review`). "Needs changes" goes back to HX-51 or HX-52, never to a new ticket.

## 4. Input on the Flip (HX-54)

**How the host binds it.** The host binds Blobs' declared actions through the Miyoo input profile (HX-03), and the
game never reads keys (preference `controller-layer`). The profile codes come from Onion `keymap_hw.h` and MinUI
`platform.h` ([controller note §1.4](research/controller-onscreen-controls.md)). Confirm follows the device: A, which
sits on the east (D7).

**Where the bindings live.** They are declared in `gm.manifest.json` as `portable.pad` (PGS-03), so the browser
`mini` profile journeys (HX-36) and the Flip use the same table.

| Flip button | Position | In a match | In menus |
|---|---|---|---|
| D-pad ← → | dpad | `left` / `right` (hold repeats via the rules' DAS) | Previous / next |
| D-pad ↓ | dpad | `softDrop` (hold) | Next row |
| D-pad ↑ | dpad | `hardDrop` | Previous row |
| A | east | `rotateCW` | `confirm` |
| B | south | `rotateCCW` | `back` |
| X | north | `hold` | — |
| Y | west | `swap` (Both mode) | — |
| L1 / R1 | l1 / r1 | `rotateCCW` / `rotateCW` (alternate thumbs) | Page |
| L2 / R2 | l2 / r2 | unbound (reserved; present on the Flip per the profile draft, confirmed in HX-14) | — |
| Select | select | host Back (standard §1.1) | host Back |
| Start | start | **host pause** (standard S4) | host pause |
| Menu | menu | host menu | host menu |
| Lid close | — | `lifecycle.suspend`: the match pauses and the save flushes (PGS-06) | — |

- **Stick fallback.** The `move` stick action falls back to the D-pad (HX-04), because the Flip has no sticks.
- **No touch.** The Flip has no touchscreen, so on-screen controls never show (`onScreenControls` is not offered on a
  physical-only profile).
- **Prompts.** In-game prompts use the controller-icon set with Miyoo face labels (HX-07 later adds per-device glyph
  badges; the MVP uses the position icons plus "A"/"B" labels drawn from the profile).

## 5. Audio tier and size budget (HX-53)

Mini tier per the standard: MP3, mono, 22.05 kHz, about 64 kbps. SFX are decoded at load and capped at 4 MB of PCM.
Music is streamed.

| Group | Source (assets.lock) | Flip selection | Est. size |
|---|---|---|---|
| Music | 12 tracks (`assets/audio/soundtrack/*`, Pixabay, `private` / `in-build`) | Menu: `menu-driving-rock`. Match: `match-power-surge`, `match-cyberpunk-action` | 3 × ~2.5 min at 64 kbps ≈ **3.6 MB** |
| SFX | 36 (Kenney CC0 and others) | The 20–24 cues `src/audio/cues.ts` uses in Endless and Versus. The 6 `combo-flames/*` files are `private` / `none` (GameDevMarket Pro), so they **never ship**: the tier maps their cues to existing public SFX already in the lock | ≈ 0.6 MB on disk, ≤ 2 MB decoded |
| Voice | 248 lines, 8 casts (`assets/voice/*`, made by agent, public, free) | The 6 Flip fighters' lines for match start, chain, attack sent or received, win and lose (≈ 12 per fighter). Decoded one line at a time into a voice slot | 72 × ~20 KB ≈ **1.5 MB** |

**Rights.**

- Music is `private` / `in-build`. Personal exports ship it under Q1's recommended answer ("allow for my devices per
  pack after a licence read"). Pixabay's licence permits use inside a game, so it is read and allowed (D23).
- Shareable exports drop the music and log the blocker (S8).
- `none` never ships in any mode: the goblin fighter's PixelFrog sprites and the six combo-flame SFX stay off the Flip.

**Size budget.** The `.ogmpak` must stay ≤ 24 MB (standard §1.3).

| Item | Size |
|---|---|
| Art: about 14 atlases ≤ 512 px, plus 4 backgrounds per layout | ≈ 6–8 MB PNG |
| Audio | ≈ 5.7 MB |
| Code | ≈ 0.6 MB |
| **Expected total** | **≈ 13–15 MB** |

HX-19 fails the pack above 24 MB and lists the largest files.

**Memory budget.** Peak use must stay ≤ 48 MB [UNV].

| Item | Size |
|---|---|
| Main JS heap | ≈ 14 MB (spike) |
| CPU worker heap | ≈ 8 MB [INF] |
| Atlases decoded at 32 bpp (premultiplied) for one layout: about 3 Mpx | ≈ 12.6 MB |
| Background cache, 752×560 RGB565 | 0.8 MB |
| Decoded SFX and voice slot | ≤ 2.2 MB |
| Music stream buffers | < 2 MB |
| **Expected total** | **≈ 40 MB** |

HX-58 turns these estimates into gates once HX-14 measures them.

## 6. Frame rate and performance (HX-57, HX-58)

| Item | Target or result |
|---|---|
| Simulation | 60 Hz fixed step (the SDK clock, unchanged) |
| Render target | 30 fps floor (standard §1.3), 60 fps where dirty rectangles allow |
| Rules on the Flip | ≈ 0.9–2.2 ms per tick [INF from the spike's x86 0.09–0.11 ms × 10–20] |
| CPU opponent | On core 2 (a QuickJS worker runtime). Levels 1–3 only on the Flip at MVP; levels 4–5 are hidden by the mini CPU spec (data, not code) until a later search-optimisation ticket |
| Draw | Dirty rectangles: static backgrounds are cached, and only the boards, centre column and band redraw. Plain blits and fills go to MI_GFX where the presenter allows |
| Perf gate | HX-38 work units for three Blobs replays (Endless 3 min Blobs, Endless 3 min Blocks, Versus-CPU level 3 Blobs v Blocks), calibrated by HX-14's `msPerWorkUnit` |

## 7. Scores (HX-55)

- **Boards.** Blobs' local profile tables, keyed `<mode>/<runStyle>` with a top 5 (`src/features/profile.ts:16-45`),
  become `@gm/sdk/scores` boards. They are declared in `portable.scores` as `endless/tetromino`,
  `endless/colour-pair`, `endless/alternating` and `versus-cpu/wins-L<n>`.
- **Sync path.** On the Flip a submit appends a signed line to `OGM/data/blobs/scores.jsonl` (HX-11, HX-29). The Wi-Fi
  sync (HX-30) carries it to OGM, and the Blobs tile shows the household best (HX-28, S5).
- **Migration.** Existing web profile entries migrate once, on first load.

## 8. Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| A7 is slower than the 10–20× estimate, so Blobs CPU searches outlast a piece | Medium | HX-14 runs the spike bundle first, in wave 4. Fallbacks in order: fewer candidates per level (the mini CPU spec is data), level 1–2 only, then the Node/V8 reserve (D20) |
| Software draw at 752×560 misses 30 fps | Medium | Dirty rectangles; MI_GFX blits; drop to the 640×480 layout (36% fewer pixels) |
| Baked art reads flat next to the phone build | Medium | Bake at exact draw size from the real render; `gm-reference-qa`; Kevin's review card before hardware |
| 48 MB memory budget [UNV] | Low–medium | Atlases per layout only; 16-bit atlases for opaque art; HX-14 measures free RAM |
| Wi-Fi on the Flip is flaky in `launch.sh` | Medium | The zip install needs no Wi-Fi. HX-31 (SD import) is promoted from later if HX-14 shows Wi-Fi unusable |
| Kevin overrides Q1 (no `private` packs on personal exports) | Low | HX-53 has a music-off fallback with public SFX only; the export still passes |
