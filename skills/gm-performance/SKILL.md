---
name: gm-performance
description: Load when a ticket touches frame rate or runtime cost - a stutter, hitch or slow phone, many bullets, enemies, debris or damage numbers, a new shader, effect, post pass or big texture, quality tiers, the game loop or interpolation, first-play hitches, or a stress test before release. iPhone Safari (WebKit) is the target device. Load gm-vfx for what effects look like.
---

# Performance

The creator plays on an iPhone in Safari, inside the OGM app. A game that hitches on the first hit or drops frames in
a crowd feels broken, however good it looks. Budget the frame, keep allocation out of it, warm everything before
play, scale with quality tiers, and prove it with numbers on a stress scenario.

## The frame budget

- **Targets:** 60 fps (16.7 ms) is the aim on every device; 30 fps (33.3 ms) is the floor the SDK's governors
  enforce (`DEFAULT_FRAME_BUDGET`). A hitch is any frame over 50 ms (three missed vsyncs); one on the first hit or
  first spawn is a defect even when the average is fine.
- **Split at 60 fps:** simulation at most 4 ms, rendering at most 8 ms, the rest left to the browser, compositing and
  GC. The `low` tier must fit the same split on a 4x-throttled CPU.
- **iPhone caps you cannot change:** Safari runs `requestAnimationFrame` at 60 Hz even on 120 Hz screens, at 30 Hz in
  Low Power Mode, and at 30 Hz in a cross-origin iframe until the player taps it. Games run in the app's cross-origin iframe, so
  the first tap (the title's Play) lifts that cap: never judge frame rate before it. Never tie speed to frame rate: the fixed step below makes 30, 60 and 120 Hz
  play the same.
- **Memory, not download, kills iPhone tabs.** Details, numbers and the WebKit gotchas:
  [references/webkit-iphone.md](references/webkit-iphone.md).
- **Resource budgets per tier** (download, draw calls, triangles, texture bytes) are measured by `gm perf` and
  `gm build assets --budget mobile`; an `over` blocks the PR (gm-verify).

## Fixed step, interpolated render

The SDK runtime already steps simulation at a fixed 60 Hz (`FixedClock`, `STEP_MS`) and clamps a long frame to 50 ms
(at most three catch-up steps, so a stall can never spiral; online rooms: see the reference below). Keep it that way:

1. Game rules, movement, timers, cooldowns and hit-stop run in `runtime.onStep` and count ticks, never in
   `onFrame` with `dt`. The same inputs give the same game on every device, which `gm test` and replays rely on.
2. Rendering runs in `onFrame((dt, alpha) => ...)` and draws each moving thing between its previous and current step
   positions with the `alpha` it passes (0 to 1 through the next step; also `runtime.clock.alpha`). Keep `prev` and `curr` per entity; copy `curr` to `prev` at the
   start of each step. A teleport, respawn or scene cut sets both, so nothing slides across the screen.
3. Cameras follow the interpolated position, never the raw step position (the jitter a follow camera shows at 120 Hz).

Code and a working example (Blobs): [references/loop-pool-warmup.md](references/loop-pool-warmup.md).

## No allocation in the frame

- **Pool** every bullet, enemy shot, debris chip, hit spark sprite and damage number with `createPool` from
  `@gm/sdk/core`: it makes `size` items while the scene loads, `acquire` takes a free one, `release` returns it.
  Cosmetic pools pass `whenFull: 'recycle'` (the oldest makes room); gameplay pools (shots that can hit) keep the
  default `'refuse'` (`acquire` returns `null`), and the cap is a tested design limit.
- **Instance** many copies of one mesh or sprite: three.js `InstancedMesh` (or `BatchedMesh` for mixed meshes), Phaser
  one texture atlas per layer so sprites batch. Draw calls are a `gm perf` budget.
- **Floating text** is pooled `BitmapText` (Phaser) or pooled sprites from a glyph atlas; never a new `Text` per hit
  (each one rasterises a canvas and uploads a texture).
- No closures, arrays, object literals or string building in per-frame paths of hot loops; reuse scratch vectors.
  WebKit's GC pauses show as hitches.
- Effect systems have their own caps (gm-vfx, Caps). Remove or pool what leaves the screen; never `destroy()` and
  re-create per shot.

## Warm everything before play

The first use of a shader, texture, sound, video or effect costs a compile, upload or decode, and on WebKit that
lands on the frame where it is first needed: the first hit, the first outfit change, the first boss. Do it on the title
or loading screen, one piece per frame so the screen keeps animating: compile shaders with the production lights and
every material variant, upload each texture atlas, decode every sound, decode the first frame of each video, play
every effect and outfit once off screen. The sequence, per engine: [references/loop-pool-warmup.md](references/loop-pool-warmup.md).
Then prove it: the first-hit moment shows no hitch in `gm perf --frames`.

## Three automatic quality tiers

The SDK's tiers are `high`, `low` and `off` (effects only). `pickQuality({ dpr, isMobile, webgl })` from `@gm/sdk/hd2d`
picks the start (phones and screens above 2x get `low`); `createFrameGovernor` drops one tier after about 2 s of net
slow frames and never climbs back. A game with both HD-2D and effects runs one tier for both: create each with
`budget: false`, `add` them to one `createQualityController({ quality })` and call `controller.sample(frameMs)` once
per frame, so one slow-frame count steps everything down together. Each game writes one
tier table in `src/quality.ts` naming what every tier changes, for example:

| Setting | high | low | off |
|---|---|---|---|
| render scale (CSS px x DPR) | min(DPR, 2) | min(DPR, 1.5) | 1 |
| post passes | game's full set | one | none |
| particles and effects | caps | about 40 %, `maxEffects` halved | ambient off, hit effects as single sprites |
| shadows, lights | full | 4 lights, no soft shadows | baked or none |

Pixel-art games render at their native resolution and upscale with hard pixels instead of changing render scale.
Captures (`gm run`, gm-trailer) pin the tier and turn the governor off (`budget: false` for `createHd2d` and
`createVfx`, or no `sample` calls on the controller), or a slow capture host switches effects off mid-shot.

## Measure

Add a `stress` scenario to the game module (`scenarios.stress`): the worst moment the design allows, with the most
enemies, every pool at its cap and every effect playing. Then from the game directory:

1. `gm build assets --budget mobile` and `gm perf --device iphone13 --cpu 4 --tier mobile`: load time and resource
   budgets (exit 1 on any `over`).
2. Frame cadence and hitches, in Chromium with a 4x slower CPU and in WebKit:
   `gm perf --frames --scenario stress --cpu 4 --seconds 30` and `gm perf --frames --scenario stress --browser webkit
   --seconds 30`. It prints p50/p95/p99, the share over budget, each hitch over 50 ms and the game's
   `window.__gm.renderInfo()` (draw calls, triangles, texture bytes). It holds a capture slot and waits up to
   `--quiet-wait` seconds (300) for host load to fall to 1 per core. Exit 0 pass, 1 fail, 3 when the host stayed too
   busy to judge (report it as unchecked; never as a pass). Compare before and after on the same host; headless
   numbers are not iPhone numbers.
3. Inside the game: `vfx.stats()` (`updateMs`, `drawMs`) and per-system timings from the game's `probes()`.
4. On a published build: `gm qa health-check <game id> <build id> --role owner --device iphone --out <dir>` opens it in
   WebKit from its real signed-in tile. The creator's phone is the final word; name it as unchecked until he plays it.

Read the worst frames, not only the percentiles: one long frame in a hundred can sit just past p99. Report the longest frame
and the longest run of frames over budget as well (idea from `frame-pacing` in ndragun92/gamedev-craft, MIT).

Report the tier, the numbers and the scenario in the PR, before and after. Fix the biggest cost first: the slowest
system in the stress frame, then the first hitch.

## References

- [references/loop-pool-warmup.md](references/loop-pool-warmup.md): fixed step with interpolation, pools, warm-up code.
- [references/physics.md](references/physics.md): through walls, masks, unstable stacks, a changed step rate.
- [references/webkit-iphone.md](references/webkit-iphone.md): iPhone Safari limits, memory and context loss, sources.
- gm-hd2d (tier behaviour of lighting, blur and particles), gm-vfx (effect caps), gm-game-feel (hit-stop in ticks).
- On demand: `gm-three/references/performance.md`, `gm-three/references/textures.md`,
  `gm-phaser/references/particles.md`, `gm-phaser/references/groups-and-containers.md`.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § QA and capture](../gm-core/references/external-resources.md#qa-and-capture).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm build assets`, `gm perf` (`--frames` for cadence and hitches), `gm qa health-check`, `gm run`, `gm test`.
