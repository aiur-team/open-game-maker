---
topic: adaptive-assist
aliases: [dda, dynamic-difficulty, rubber-band, assist, difficulty, catch-up]
engine: both
tokens: ~700
tunables:
  - { name: failsBeforeAssist, range: [2, 4], unit: count, from: "quick vs patient help" }
  - { name: assistStep, range: [0.05, 0.15], unit: ratio/fail, from: "subtle vs strong help" }
  - { name: maxAssist, range: [0.15, 0.40], unit: ratio, from: "light vs generous ceiling" }
  - { name: recoverPerClear, range: [0.05, 0.15], unit: ratio/clear, from: "sticky vs quick return" }
license: Apache-2.0
source: "Resident Evil 4 hidden game rank (1-10, lowered by damage and deaths); Hades God Mode (20 % resistance, +2 % per death, capped 80 %) as the open alternative"
---

# Adaptive assist

Use this when the scope asks the game to quietly ease off for a struggling Player. Repeated failures of the same
attempt (a wave, a room, a boss) raise one bounded assist level; clears lower it again. Systems read the assist only
through the multipliers below, so the ceiling holds everywhere and a skilled Player never sees it. It is off in versus
play, where it would decide matches.

## Pattern

```ts
export const tunableRanges = {
  failsBeforeAssist: [2, 4], assistStep: [0.05, 0.15], maxAssist: [0.15, 0.4], recoverPerClear: [0.05, 0.15],
} as const;
export const tunables = {
  failsBeforeAssist: /* pick from the brief range */ 0, assistStep: /* pick from the brief range */ 0,
  maxAssist: /* pick from the brief range */ 0, recoverPerClear: /* pick from the brief range */ 0,
};
export type Outcome = 'clear' | 'fail';

export class AdaptiveAssist {
  readonly state = { level: 0, streak: new Map<string, number>() };
  constructor(private readonly feel: typeof tunables, private readonly competitive = false) {}
  /** Call once per finished attempt, with the same scope as analytics.attemptEnd. */
  record(scope: string, outcome: Outcome): void {
    if (this.competitive) return;
    const s = this.state;
    if (outcome === 'clear') {
      s.streak.set(scope, 0);
      s.level = Math.max(0, s.level - this.feel.recoverPerClear);
      return;
    }
    const fails = (s.streak.get(scope) ?? 0) + 1;
    s.streak.set(scope, fails);
    if (fails >= this.feel.failsBeforeAssist) s.level = Math.min(this.feel.maxAssist, s.level + this.feel.assistStep);
  }
  /** Multiply damage the Player takes. */
  incomingScale(): number { return 1 - this.state.level; }
  /** Multiply the wave budget or Hazard count. */
  pressureScale(): number { return 1 - this.state.level / 2; }
  /** Add to the chance that a Pickup drops. */
  dropBonus(): number { return this.state.level / 2; }
}
```

## When to use / when not

Use for single-player and co-op runs with a fail-and-retry loop. Do not use in versus seats, in a mode the creator
calls hard or competitive, or when the scope chose an open assist setting instead. Keep `level` in saved state so a
reload never resets it, and inside the simulation so every seat derives the same value.

## No obvious extras

This card adds no difficulty menu, message, score penalty, or telemetry upload.

## Test

```ts
const assist = new AdaptiveAssist({ failsBeforeAssist: 2, assistStep: 0.1, maxAssist: 0.3, recoverPerClear: 0.1 });
for (let death = 0; death < 9; death += 1) assist.record('wave-3', 'fail');
expect(assist.incomingScale()).toBeCloseTo(0.7);
```
