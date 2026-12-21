# Blobs VS Blocks: portable gap note

3D iso falling-block versus puzzle (template game-3d, set kaykit, `gm.lock.json`).

## 2026-12-16 profile census

Blobs declares `web`, `deck`, and `handheld-android`. The static checker passed all three with the matching release’s
asset budget files. Web reported 20 texture warnings at its 1,024 px ceiling. Deck and Android handheld had no static
findings. The merged game change moved gameplay to host controls, kept the existing scoreboards, and added the Android
journey. [Manifest](https://github.com/its-everdred/open-games/blob/936a8865eb28b85c80fb9df92fd25717728e1c33/games/blobs/gm.manifest.json) · [Conformance change](https://github.com/its-everdred/open-games/pull/1871)

The installed release at `936a8865eb28b85c80fb9df92fd25717728e1c33` measures 174,677,386 bytes on disk.
The capture shell asks for test mode, which the published build refuses. Its release smoke returned a boot failure in
all four Deck and Android browser lanes. The asset-backed draft measures 80,291,877 bytes. Its Deck journey failed to
capture a nonblank frame within 30 seconds in both lanes. The Android handheld command reached its four-minute timeout
without writing a report. A separate diagnostic sampled 28,973,324 bytes at Deck boot (1280×800) and 28,658,872 bytes
at Android handheld boot (640×480). [Measurement method](README.md#verification)

The signed-in Web journey needs a current QA session. The standalone `laptop-keys` journey loaded the title and timed
out taking a screenshot after the first Enter press.

## Initial findings

| Area | Finding | Evidence |
|---|---|---|
| Render | three.js 0.186.1, one SDK `WebGLRenderer`, `antialias: true` forced on every tier; 4 scissor passes per frame | `src/main.ts:744-747`, `:1755-1766`; `packages/sdk/src/three/renderer.ts:34` |
| Shaders | `ShaderMaterial` in board, metaball, group-surface (FloatType `DataTexture`), fluid, rivets | `src/render/board.ts:456`, `metaball-layer.ts:31`, `group-surface.ts:23,262` |
| HUD | Anime VS HUD: Canvas2D plus a second WebGL2 context, on by default (`?animehud=off`) | `src/ui/anime-hud/vendor/aura-gl.js:1110`, `src/ui/anime-hud/index.ts:22` |
| No-WebGL | Boot error rethrown; no Canvas path | `src/main.ts:1931-1944` |
| Bundle | 5.28 MB JS (1.9 MB gzip) + 527 KB basis transcoder | `docs/evidence/99/build.txt:38-41` |
| Assets | 385 lock entries, all `lazy:*`; 248 voice mp3s, 12 music tracks; only budget `lazy.music` 16 MiB | `assets.lock.json`, `gm.manifest.json:24` |
| Input | Actions + tap sets declared (`gm.manifest.json:68-108`) **but** the game polls the Gamepad API itself, with confirm on Start, and adds raw touch/pointer listeners | `src/ui/controls.ts:462`, `src/input/gamepad.ts:21-51`, `src/ui/touch.ts:45-48`, `src/ui/controls.ts:349` |
| Text | Room invite code `<input>` | `src/ui/lobby.ts:214` |
| Saves | SDK saves (`saves: true`); `GameSave{match, profile, entities?, local?, start?}` | `gm.manifest.json:275`, `src/game.ts:120-133` |
| Scores | Profile high-score tables keyed `<mode>/<runStyle>`, top 5 | `src/features/profile.ts:16-45` |
| Net | 4 seats, per-seat authority; solo Endless and Versus-CPU fully local | `gm.manifest.json:59-66`, `src/features/solo.ts`, `src/features/cpu/` |
| Screen | orientation any, `minLogical` 360×640, responsive; safe-inset layout; 5 per-ratio art variants | `gm.manifest.json:109`, `src/render/layout.ts:97-128` |
| Sim split | Rules and CPU are renderer-free | `src/features/rules/`, `src/features/cpu/` |

## Initial profile recommendations

**deck / handheld-android (S), PGS-21**
- Delete the game's own Gamepad poller and raw touch/pointer listeners; rely on host frames (standard §4.1). Map menu
  confirm to the device confirm role, not Start.
- Room code entry → `host.textEntry({ kind: 'code' })`; hide online modes when `multiplayer` is absent (§4.6).
- Scores: done by HX-55 in the MVP (profile tables → `@gm/sdk/scores`); PGS-21 consumes it.
- `portable` block: targets `web, deck, handheld-android`, `requires: [webgl2, dom]`, `offlineModes: [solo, cpu]`.
- Pass `gm verify profile deck` and `handheld-android` (1280×800 and 640×480 layout check; text ≥ 9 px at 1280×800).

**handheld-linux (M–L, later):** DOM/glass menus need the canvas menu backend; `backdrop-filter` (19 uses) has no
equivalent; WebGL2 FloatType textures and the second WebGL2 context must be proven on Mali-G31 / GE8300.

**mini (XL) — now the MVP (decision D19, 2026-12-11: "blobs on flip is my MVP").** Design:
[blobs-flip.md](../blobs-flip.md); runtime evidence: [research/blobs-flip-spike.md](../research/blobs-flip-spike.md).

- *Was:* "a `src/main.mini.ts` Canvas2D renderer … no avatars, metaballs or voice; 4:3 layout at 320×240 … Not in the
  MVP." Superseded as follows.
- **Sim:** rules, solo and CPU run unchanged in QuickJS-ng. The spike gave V8-identical digests, 14 MB RSS and
  0.09–0.11 ms/tick for the rules on x86. Two runtime needs: a native `structuredClone` (12 call sites in the rules,
  2 in `local-save.ts`) and the CPU on the second core (searches of 16–84 ms on x86 at levels 1–3), both HX-57. The
  Flip offers CPU levels 1–3.
- **Entry and flow:** `src/main.mini.ts` + `src/mini/**`. Title → Endless / Versus-CPU → run style → CPU level →
  fighter → match → results, on the canvas menu backend. No online modes. (HX-50)
- **Look:** native **752×560** (and 640×480), not 320×240 at 2×. The goo connections and faces, wooden blocks, VS
  band (combo bars, clash, blast), fighter strips and menu art are all baked from the existing render and HUD by
  `tools/mini-bake.mjs`; no new art (HX-51, HX-52). Kevin approves harness stills before hardware (HX-56).
- **Input:** `portable.pad` for the Miyoo profile: A rotate/confirm, B rotate back/back, X hold, Y swap, d-pad
  move/drops, Start = host pause (HX-54). The web build's own Gamepad poller is untouched by the mini entry and is
  still removed for the deck in PGS-21.
- **Audio:** the mini tier carries 3 streamed tracks, the Endless/Versus SFX cues and the six fighters' match voice
  lines. The six `none` combo-flames SFX and the goblin fighter never ship (HX-53, D23).
- **Scores:** profile tables → `@gm/sdk/scores`, moved from PGS-21 into the MVP (HX-55).
- **Budgets:** pak ≈ 13–15 MB of the 24 MB cap, peak ≈ 40 MB of the 48 MB [UNV] (HX-58).
- **Effort:** still XL in total, now split across nine MVP tickets (HX-50–HX-58).
