---
topic: run-accel-turn
aliases: [run, walk, movement, acceleration, deceleration, turning, inertia, air-control, slippery]
engine: both
tokens: ~600
tunables:
  - { name: runSpeedPx, range: [60, 200], unit: px/s, from: "scope geometry and pace" }
  - { name: accelFrames, range: [3, 12], unit: frames, from: "snappy vs weighty start (Celeste about 6)" }
  - { name: stopFrames, range: [2, 10], unit: frames, from: "precise vs sliding stop" }
  - { name: turnBoost, range: [1.5, 2.5], unit: ratio, from: "drifting vs sharp turns" }
  - { name: airControl, range: [0.5, 1.0], unit: ratio, from: "committed vs steerable jumps (Celeste 0.65)" }
license: MIT
source: OGM gm-game-feel; frame-based acceleration after Celeste Player.cs (RunAccel, RunReduce, AirMult; NoelFB/Celeste, MIT code)
---

# Run acceleration and turning

Use this when the scope asks for horizontal movement that feels responsive with some weight. Speed approaches the
stick's target by a fixed step per frame: reaching top speed from standstill takes `accelFrames`, stopping takes
`stopFrames`, pushing against the current velocity turns `turnBoost` times faster, and airborne steps scale by
`airControl`. The same model serves top-down movement per axis.

## Pattern

```ts
import type { ActionFrame } from '@ogm/contracts';

export const tunableRanges = {
  runSpeedPx: [60, 200], accelFrames: [3, 12], stopFrames: [2, 10], turnBoost: [1.5, 2.5], airControl: [0.5, 1],
} as const;
export const tunables = {
  runSpeedPx: /* pick from the brief range */ 0, accelFrames: /* pick from the brief range */ 0,
  stopFrames: /* pick from the brief range */ 0, turnBoost: /* pick from the brief range */ 0,
  airControl: /* pick from the brief range */ 0,
};
export type RunFeel = { [K in keyof typeof tunables]: number };

export class RunController {
  readonly body = { vx: 0 };
  #x = 0; #grounded = true;
  constructor(private readonly feel: RunFeel) {}
  input(frame: ActionFrame, grounded: boolean): void {
    const move = frame.actions.move;
    const x = typeof move === 'object' ? move.x : typeof move === 'number' ? move : 0;
    this.#x = Math.max(-1, Math.min(1, x)); this.#grounded = grounded;
  }
  step(deltaMs: number): void {
    const { runSpeedPx, accelFrames, stopFrames, turnBoost, airControl } = this.feel;
    const target = this.#x * runSpeedPx;
    const turning = this.#x !== 0 && this.body.vx !== 0 && Math.sign(this.#x) !== Math.sign(this.body.vx);
    const perFrame = this.#x === 0 ? runSpeedPx / stopFrames : (runSpeedPx / accelFrames) * (turning ? turnBoost : 1);
    const delta = perFrame * (this.#grounded ? 1 : airControl) * deltaMs / (1000 / 60);
    const gap = target - this.body.vx;
    this.body.vx = Math.abs(gap) <= delta + 1e-9 ? target : this.body.vx + Math.sign(gap) * delta;
  }
}
```

## When to use / when not

Use for run and walk in side, top-down and isometric views. Not for grid movement or tank controls.

## No obvious extras

This card adds no dash, sprint, slopes, wall slide, Hazard, or Pickup behavior.

## Test

```ts
const runner = new RunController({ runSpeedPx: 90, accelFrames: 6, stopFrames: 4, turnBoost: 2, airControl: 0.65 });
runner.input({ playerIndex: 0, tick: 0, source: 'keyboard', actions: { move: { x: 1, y: 0 } } }, true);
```
