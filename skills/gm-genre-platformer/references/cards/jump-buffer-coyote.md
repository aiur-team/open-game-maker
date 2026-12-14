---
topic: jump-buffer-coyote
aliases: [jump, coyote, buffer]
engine: phaser
tokens: ~650
tunables:
  - { name: jumpBufferMs, range: [100, 150], unit: ms, from: "snappy vs forgiving input" }
  - { name: coyoteMs, range: [80, 120], unit: ms, from: "strict vs forgiving ledges" }
  - { name: apexSeconds, range: [0.30, 0.40], unit: s, from: "weighty vs floaty arc" }
  - { name: jumpHeightPx, range: [48, 112], unit: px, from: "scope geometry" }
  - { name: fallGravityMultiplier, range: [1.5, 2.0], unit: ratio, from: "floaty vs weighty fall" }
  - { name: jumpCutMultiplier, range: [0.4, 0.6], unit: ratio, from: "short vs tall tap hop" }
license: Apache-2.0
source: gamedev-skills/awesome-gamedev-agent-skills@184b72be02884f782a0058f2eeae2ce4277453e4 skills/genres/platformer (ideas and ranges)
---

# Jump buffer and coyote window

Use this for a responsive jump: a fresh press buffers before landing (holding never re-buffers), a grace window
follows leaving a surface, and an early release cuts the rise once. Gravity and launch come from height and apex.

## Pattern

```ts
import type { ActionFrame } from '@ogm/contracts';

export const tunableRanges = {
  jumpBufferMs: [100, 150], coyoteMs: [80, 120], apexSeconds: [0.3, 0.4],
  jumpHeightPx: [48, 112], fallGravityMultiplier: [1.5, 2], jumpCutMultiplier: [0.4, 0.6],
} as const;
export const tunables = {
  jumpBufferMs: /* pick from the brief range */ 0, coyoteMs: /* pick from the brief range */ 0,
  apexSeconds: /* pick from the brief range */ 0, jumpHeightPx: /* pick from the brief range */ 0,
  fallGravityMultiplier: /* pick from the brief range */ 0, jumpCutMultiplier: /* pick from the brief range */ 0,
};
export const fromRange = (range: readonly [number, number], amount: number) =>
  range[0] + (range[1] - range[0]) * Math.min(1, Math.max(0, amount));
export const chooseJumpFeel = (weight: number, forgiveness: number) => ({
  jumpBufferMs: fromRange(tunableRanges.jumpBufferMs, forgiveness),
  coyoteMs: fromRange(tunableRanges.coyoteMs, forgiveness),
  apexSeconds: fromRange(tunableRanges.apexSeconds, 1 - weight),
  jumpHeightPx: fromRange(tunableRanges.jumpHeightPx, 0.5),
  fallGravityMultiplier: fromRange(tunableRanges.fallGravityMultiplier, weight),
  jumpCutMultiplier: fromRange(tunableRanges.jumpCutMultiplier, 1 - weight),
});

export class JumpController {
  readonly body = { vy: 0 };
  #coyote = 0; #buffer = 0; #grounded = false; #held = false; #pressed = false; #rising = false;
  constructor(private readonly feel: ReturnType<typeof chooseJumpFeel>) {}
  input(frame: ActionFrame, grounded: boolean): void {
    const held = frame.actions.jump === true;
    this.#pressed ||= held && !this.#held; this.#held = held; this.#grounded = grounded;
  }
  step(deltaMs: number): void {
    this.#coyote = this.#grounded ? this.feel.coyoteMs : Math.max(0, this.#coyote - deltaMs);
    this.#buffer = this.#pressed ? this.feel.jumpBufferMs : Math.max(0, this.#buffer - deltaMs);
    if (this.#rising && !this.#held && this.body.vy < 0) {
      this.body.vy *= this.feel.jumpCutMultiplier; this.#rising = false;
    }
    if (this.#buffer > 0 && this.#coyote > 0) {
      this.body.vy = -(2 * this.feel.jumpHeightPx) / this.feel.apexSeconds;
      this.#buffer = 0; this.#coyote = 0; this.#grounded = false; this.#rising = true;
    }
    const riseGravity = (2 * this.feel.jumpHeightPx) / this.feel.apexSeconds ** 2;
    this.body.vy += riseGravity * (this.body.vy > 0 ? this.feel.fallGravityMultiplier : 1) * deltaMs / 1000;
    this.#pressed = false;
  }
}
```

## When to use / when not

Real-time platforming only; not turn-based movement, auto-jump, or frame-perfect scopes.

## No obvious extras

No double jump, wall jump, dash, score, lives, Hazard, or Pickup.

## Test

```ts
const player = new JumpController(chooseJumpFeel(0.35, 0.65));
player.input({ playerIndex: 0, tick: 0, source: 'keyboard', actions: { jump: true } }, true); advanceTime(player, 17);
expect(player.body.vy).toBeLessThan(0);
```
