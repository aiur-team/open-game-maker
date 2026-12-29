# Fixed step, pools and warm-up: code

## Fixed step with render interpolation

The SDK runtime owns the loop: `FixedClock` steps at `STEP_MS` (1000/60) and the live loop clamps each real frame to
50 ms, so at most three steps run per frame. In an online room the cap is 500 ms, because the other seats wait for this
one's input, and catching up may take only half the time of the last frame.
Simulation goes in `onStep`, drawing in `onFrame`.

```ts
type Body = { prevX: number; prevY: number; x: number; y: number; sprite: { setPosition(x: number, y: number): void } };

runtime.onStep((dt, frames) => {
  for (const b of bodies) { b.prevX = b.x; b.prevY = b.y; }   // first, every step
  simulate(dt, frames);                                       // rules, movement, hit-stop ticks
});

runtime.onFrame((_dt, alpha) => {                             // alpha: 0..1 through the next step
  for (const b of bodies) b.sprite.setPosition(b.prevX + (b.x - b.prevX) * alpha, b.prevY + (b.y - b.prevY) * alpha);
  camera.follow(interpolated(player, alpha));
});

function teleport(b: Body, x: number, y: number) { b.x = b.prevX = x; b.y = b.prevY = y; } // never slide across
```

Outside `onFrame`, `runtime.clock.alpha` is the same value. Rotation interpolates on the short
arc (or slerp in 3D). Hit-stop pauses the step for the frozen actors only, counted in ticks (gm-game-feel), and the
render keeps drawing at the frozen positions. Detail on step size and tunnelling: `vendor/gamedev/physics-tuning`,
`references/timestep-and-ccd.md`.

## Pools with hard caps

```ts
import { createPool } from '@gm/sdk/core';

const sparks = createPool({
  size: 64,                                                   // made now, while loading; never grown in play
  create: () => scene.add.image(0, 0, 'fx', 'spark'),
  reset: (spark) => spark.setVisible(true),
  park: (spark) => spark.setVisible(false),
  whenFull: 'recycle',                                        // cosmetic: the oldest makes room
});
const shots = createPool({ size: 12, create: makeShot, reset: showShot, park: hideShot }); // gameplay: null past 12

const spark = sparks.acquire();
// at the end of its life: sparks.release(spark)
```

- Debris, sparks, damage numbers: `whenFull: 'recycle'`. Shots that can hit: the default `'refuse'`, and a `gm test` that fires past
  the cap proves the refusal is graceful.
- Phaser: a `Group` with `maxSize` and `get()` / `killAndHide()` is the same pool; sprites in one atlas batch into one
  draw. three.js: one `InstancedMesh` per mesh with `count` set to the live total and unused instances scaled to zero
  (the pattern `Fx3d` uses).
- Release on leaving the screen or the end of life, never by `destroy()`. Keep each item's lifetime on the item (set in
  `reset`): a recycled spark belongs to its new holder, so an outside timer must never release it for the old one.
- Expose `live.size` per pool from the instance's `probes()` so tests and the frame-time report can read it.

## Warm-up on the title or loading screen

Queue each first-use cost as a task and run tasks until about 6 ms of the frame is spent, so the title keeps moving:

```ts
const tasks: Array<() => unknown | Promise<unknown>> = [];
async function warm(budgetMs = 6) {
  while (tasks.length) {
    const start = performance.now();
    while (tasks.length && performance.now() - start < budgetMs) await tasks.shift()!();
    await new Promise(requestAnimationFrame);
  }
}
```

| First-use cost | Warm it with |
|---|---|
| three.js shader programs | add every material variant (skinned, morphs, transparent, each light and shadow set) to the scene with the production lights, then `await renderer.compileAsync(scene, camera)`; hidden objects are skipped, so compile before hiding |
| three.js textures | `renderer.initTexture(texture)` per texture |
| Phaser shaders and filters | render one frame with every filter, light and pipeline the game uses, on objects inside the camera at near-zero alpha (`alpha = 0` objects are skipped) |
| Phaser textures | draw one frame of each atlas the same way, then hide them |
| sounds | decode every effect sound during load (Phaser's loader decodes; for raw WebAudio `decodeAudioData`); audio unlock on the first tap is gm-audio's |
| video | load muted, `play()` to the first frame, `pause()`; keep the element |
| Effekseer | `vfx.load` every effect, then `play` each once off camera and `stop()` it |
| pixelfx | `renderEffect` each effect and seed during load, never on first use |
| outfits, gear layers, palette swaps | build and draw each combination the first scene can show once, off screen |
| first fight, first boss | run each enemy's attack effect once off screen |

`KHR_parallel_shader_compile` makes `compileAsync` truly async where the browser has it (Safari does); without it
the work still moves to the loading screen, which is the point. Prove the warm-up with the frame-time probe on a
scenario that starts with the first hit.

## Sources

- Glenn Fiedler, "Fix Your Timestep!": https://gafferongames.com/post/fix_your_timestep/
- three.js `WebGLRenderer.compileAsync`: https://threejs.org/docs/pages/WebGLRenderer.html
- Phaser `maxAliveParticles` vs `maxParticles`: https://docs.phaser.io/api-documentation/class/gameobjects-particles-particleemitter
