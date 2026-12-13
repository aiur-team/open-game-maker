# Spike: can the mini runtime carry Blobs VS Blocks on the Flip?

**2026-12-11 · measured in this cloud container · feeds decisions D19–D25 and tickets HX-50 to HX-58.**

Kevin's MVP is now "blobs on flip" (his words, 2026-12-11). Before moving Blobs into the MVP, this spike checks the
claim the earlier plan never had to test: that the D1 runtime (QuickJS-ng plus the mini Canvas2D subset) can run
Blobs' real rules and CPU code at the Flip's frame rate. Rendering is not tested here, because the Blobs mini renderer
does not exist yet. The draw-cost estimate below says so.

## What ran

- **Code under test:** `its-everdred/open-games` `games/blobs` at `c1dbef8`. The whole match path is unchanged:
  `src/features/rules/**` (engines, attack, match lifecycle) and `src/features/cpu/**` (controller, search, evaluate),
  through `runHeadlessMatch` (`src/features/cpu/autoplay.ts:150`). The only outside imports are `zod` (4.6.7) and
  `@ogm/contracts` (the game's vendored tarball). Neither touches the DOM, three.js or any clock.
- **Timing:** the spike copied `autoplay.ts` and wrapped two calls with `performance.now()`: `controller.frame(view)`
  (CPU) and `stepMatch` (rules). Nothing else in it changed.
- **Engines:**
  - QuickJS-ng `6ec2310` (2026-12-03), the commit the harness note pinned, built with `cmake` Release:
    `qjs` is 1.43 MB and its compiler reports `0.18.0`.
  - Node 22 (V8 JIT) as the browser reference.
- **Bundle:** esbuild 0.24, `--format=esm --target=es2023 --platform=neutral`. The rules and CPU minify to
  **578 KB (134 KB gzip)**, zod included.
- **Host:** an Intel Xeon (family 6, model 173), 4 vCPUs.

```sh
git clone --depth 1 https://github.com/quickjs-ng/quickjs.git qjs && cmake -S qjs -B qjs/build -DCMAKE_BUILD_TYPE=Release && cmake --build qjs/build -j8
npm i esbuild@0.24.0 zod@4.6.7 <open-games>/vendor/core/d535be9b6e52/ogm-contracts.tgz
esbuild entry.ts --bundle --format=esm --target=es2023 --platform=neutral --main-fields=module,main --outfile=b.js
cat polyfill.js b.js > bq.js && node bq.js && qjs/build/qjs -m bq.js
```

## Finding 1: QuickJS-ng has no `structuredClone`, and Blobs calls it

The first QuickJS run stopped with `ReferenceError: structuredClone is not defined`. The stack ran
`capture → cloneBoard → scorePlan → enumerateDepth1 → search`. A grep of `quickjs.c` and `quickjs-libc.c` at
`6ec2310` finds no `structuredClone`. Blobs calls it at 12 call sites in the rules (14 with `src/features/local-save.ts`); the CPU reaches them
through its board clones (`src/features/rules/colour-pair/engine.ts:504,521,577,590`, `rules/state.ts:327,366`, `rules/attack/spec.ts:69`,
`rules/attack/tunables.ts:41`, `rules/alternating/slices.ts:79,119`, `rules/alternating/fusion.ts:357,364`).

The fix belongs in the runtime, not the game. The Player provides `structuredClone` as a host global (HX-57).

The spike used a 15-line JS polyfill (appendix) that handles plain objects, arrays, Map, Set, typed arrays and Date.
Cloning is not the cost driver: it took 1.6–7.2 ms of the 440–2,190 ms of CPU time per run below.

## Finding 2: the same seed gives the same match on V8 and QuickJS-ng

Every case ended with identical round winners, tick counts and final digests on both engines. For example, the mixed
CPU 3 vs CPU 3 match took 3,581 ticks, seat 1 won, and the digest began `3942,0,1` on both.

The rules and CPU are deterministic across engines. Replays and the HX-39 parity check can therefore use Blobs as
the reference game.

## Finding 3: the rules are cheap and the CPU search is the cost

Each case is a CPU seat against an idle seat (the Versus-CPU shape: one CPU seat thinks), with seed 777 and one round.
"Search" means a `frame()` call over 0.5 ms; it is one per piece.

| Case | Engine | Rules, ms per tick (both seats) | Search, ms median | Search, ms p90 | Search, ms max |
|---|---|---|---|---|---|
| Blobs board, CPU level 1 | V8 | 0.017 | 4.4 | 19.8 | 19.8 |
| Blobs board, CPU level 1 | QuickJS-ng x86 | 0.087 | 72.9 | 76.7 | 76.7 |
| Blobs board, CPU level 3 | QuickJS-ng x86 | 0.089 | 82.0 | 83.5 | 83.5 |
| Blobs board, CPU level 4 (depth 2) | QuickJS-ng x86 | 0.089 | 311.3 | 319.2 | 319.2 |
| Blocks board, CPU level 1 | QuickJS-ng x86 | 0.097 | 16.1 | 17.2 | 30.9 |
| Blocks board, CPU level 3 | QuickJS-ng x86 | 0.098 | 32.7 | 35.7 | 40.6 |

Full CPU-vs-CPU best-of-three matches agree. For the mirror Blobs match at level 5 vs level 5, the worst search took
633 ms on QuickJS-ng x86 and 30 ms on V8. The level 5 Blocks mirror averaged 10.8 ms of CPU time per seat-tick.

- **Peak memory:** QuickJS-ng peaked at **14.1 MB resident** (VmHWM) over all three full matches.
- **Boot time:** evaluating the minified bundle and creating a two-seat match took **36 ms** (three runs: 35–37 ms).

## What this means on the Flip's SoC

**Device.** The Flip uses a SigmaStar SSD202D: 2× Cortex-A7, which the firmwares clock at 1.2–1.6 GHz. It has a
32 KB L1 cache, a 256 KB shared L2 cache, DDR3 memory and no GPU
([devices note](devices-firmware-runtime.md) S12 and S4).

**Scaling factor (an estimate).** I could not fetch a published A7 benchmark from this session: the proxy blocked
cpubenchmark.net, and searches found no QuickJS figure for the A7 or for the Pi 2. The harness note's search found
none either. This plan therefore uses **10–20×** slower than this Xeon, per core, for interpreter work [INF].

- The A7 is a partial dual-issue, in-order core with about 1.9 DMIPS/MHz (Arm's figure [INF]). It runs at about half
  this Xeon's clock.
- Its small caches hurt a bytecode interpreter more than they hurt compiled code.

HX-14 replaces this factor with a measured one on Kevin's Flip by running this exact bundle.

| Work | x86 QuickJS-ng | Flip estimate (×10–20) | Budget | Verdict |
|---|---|---|---|---|
| Rules, both seats, per 60 Hz tick | 0.09–0.11 ms | 0.9–2.2 ms | 16.7 ms tick | **Fits** (≤ 13% of a tick) |
| Blocks CPU search, levels 1–3 | 16–41 ms | 0.16–0.8 s | Off the frame thread | Fits on core 2 (the CPU acts 0.2–0.8 s after a spawn; level 3's `thinkTicks` is 0.3 s) |
| Blobs CPU search, levels 1–3 | 73–84 ms | 0.7–1.7 s | Off the frame thread | Fits on core 2, as a slower-reacting CPU. A pair at early gravity takes several seconds to fall, so the CPU still places it |
| Blobs CPU search, levels 4–5 (depth 2) | 311–633 ms | 3–13 s | — | **Does not fit.** Hide levels 4–5 on the Flip until a search optimisation lands (later) |
| Boot, bundle eval | 36 ms | 0.4–0.7 s | Under 3 s to the title | Fits. `qjsc` bytecode is optional |
| JS heap | 14.1 MB RSS | about the same (memory does not scale with the CPU) | 48 MB peak budget [UNV] | Fits, with room for the atlases (about 13 MB, see blobs-flip.md) |

**Searching on the frame thread would freeze the game.** `controller.frame()` runs the whole search in one tick when
`nextActionTick` arrives (`src/features/cpu/controller.ts:273`). On the Flip that is a 0.7–1.7 s freeze at every
Blobs spawn, and the plan cannot accept it.

**The CPU therefore runs on the second core** (decision D20, ticket HX-57). It runs in a second QuickJS runtime on a
pthread. The main thread posts the seat view, which is small: a 6×12 or 10×20 grid, the queue and the pressure. The
worker posts back the controller's `ActionFrame`, and the main thread applies it through the ordinary `applyInput`.

The CPU is just an input source, so replays record its frames and stay deterministic. Parity tests run the worker in
synchronous mode.

## Draw cost (estimate only; HX-58 and HX-14 measure)

This estimate is for a full 752×560 frame in Versus:

- One background blit of 421 k pixels, with a dirty-rect cache once the background is static.
- About 300 board sprites of 36–44 px.
- The HUD and effect flipbooks.

That totals about **1.0–1.5 M blended pixels per frame**, or 30–45 Mpx/s at 30 fps. A NEON alpha blend on one A7 core
should manage roughly 100–200 Mpx/s [INF], and MI_GFX can take plain blits and fills
([devices note](devices-firmware-runtime.md) S13).

On the JS side, about 400 draw calls per frame at an estimated 15–30 µs per binding call on the A7 [INF] costs 6–12 ms.

Rendering at 30 fps, while the simulation stays at 60 Hz, leaves 33 ms per frame: about 4 ms for rules, 6–12 ms for
draw calls and 8–15 ms for the blits. That fits, though not with a wide margin. The first lever is dirty rectangles,
which redraw only the boards and the HUD bands. The second is MI_GFX blits.

## Runtime alternatives re-checked for Blobs specifically

| Option | For Blobs | Verdict |
|---|---|---|
| **QuickJS-ng + mini subset (D1) + native `structuredClone` + CPU worker on core 2** | Rules fit easily. CPU levels 1–3 fit off-thread. One codebase with the web and online builds. A 1.4 MB binary and a 14 MB heap | **Keep (MVP)** |
| Node.js / V8 for armv7 with its JIT | The search is about 17× faster than QuickJS here (4.4 ms vs 72.9 ms), so levels 4–5 would fit. But Node has no canvas (it would still need the native ogm2d binding), and V8's baseline RSS of about 30–40 MB [INF] on a 128 MB device, plus a binary near 90 MB [INF], breaks the 48 MB budget. The device's glibc version is unverified (devices note) | **Reserve.** Reopen only if HX-14 shows that levels 1–3 cannot finish a search before the piece lands |
| Port the rules and CPU to C | Fast, but it forks the rules from the web and online builds, so a desync becomes a matter of when, not if | Rejected |
| libretro core first | No network inside a core, so no Wi-Fi updates or sync (D3) | Rejected for the MVP |
| Video or pre-rendered play | Not interactive | Rejected |

## Appendix: spike sources

`polyfill.js` (the shape of the HX-57 native global):

```js
if (typeof globalThis.structuredClone !== 'function') {
  const clone = (v, seen) => {
    if (v === null || typeof v !== 'object') return v;
    if (seen.has(v)) return seen.get(v);
    let o;
    if (Array.isArray(v)) { o = new Array(v.length); seen.set(v, o); for (let i = 0; i < v.length; i++) o[i] = clone(v[i], seen); return o; }
    if (ArrayBuffer.isView(v)) { o = v.slice(); seen.set(v, o); return o; }
    if (v instanceof Map) { o = new Map(); seen.set(v, o); for (const [k, x] of v) o.set(clone(k, seen), clone(x, seen)); return o; }
    if (v instanceof Set) { o = new Set(); seen.set(v, o); for (const x of v) o.add(clone(x, seen)); return o; }
    if (v instanceof Date) return new Date(v.getTime());
    o = {}; seen.set(v, o); for (const k of Object.keys(v)) o[k] = clone(v[k], seen); return o;
  };
  globalThis.structuredClone = (v) => clone(v, new Map());
}
if (typeof globalThis.performance === 'undefined') globalThis.performance = { now: () => Date.now() };
```

The timing entry:

```ts
import { runHeadlessMatch, T } from './autoplay-timed.ts'; // autoplay.ts + T.cpu/T.rules timers around frame() and stepMatch()
import { RULESETS } from '<blobs>/src/data/rulesets.ts';
const blobsOnly = RULESETS.filter((r) => r.style === 'colour-pair');
const blocksOnly = RULESETS.filter((r) => r.style === 'tetromino');
for (const [rs, lvl] of [[blobsOnly, 1], [blobsOnly, 3], [blocksOnly, 1], [blocksOnly, 3], [blobsOnly, 4]]) {
  runHeadlessMatch({ seats: [{ seat: 0, controller: 'script', script: {} }, { seat: 1, controller: lvl }],
    rulesets: rs, roundSeed: 777, rounds: 1, maxTicksPerRound: 6000 });
  // report T.rules mean, and median/p90/max of T.cpu entries > 0.5 ms (one search per piece)
}
```

HX-14 adds the same bundle to the bring-up app, so the Flip prints the real numbers next to these.

## Sources

| Source | Used for |
|---|---|
| `open-games` `games/blobs` @ `c1dbef8`: `src/features/cpu/{autoplay,controller,search,spec}.ts`, `src/features/rules/**`, `design/game/level.json` (`globals.cpu.presets`: thinkTicks 40/29/18/12/6; depth 1,1,1,2,2) | Code under test, CPU cadence |
| https://github.com/quickjs-ng/quickjs @ `6ec2310` | Engine, `structuredClone` absence (grep) |
| [research/devices-firmware-runtime.md](devices-firmware-runtime.md) S4, S12, S13 | SSD202D cores, clocks, caches, MI_GFX |
| [research/local-emulation-harness.md](local-emulation-harness.md) §L1 | Earlier V8 vs QuickJS ratio (66 vs 676 ms) and the absence of an A7 QuickJS benchmark |
| https://bellard.org/quickjs/bench.html (search extract) | QuickJS is an interpreter and slower than JIT engines; no ARM figures |
