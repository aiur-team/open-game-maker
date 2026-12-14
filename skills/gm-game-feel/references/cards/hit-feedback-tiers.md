---
topic: hit-feedback-tiers
aliases: [feedback, hit-stop, hitstop, trauma, shake, flash, juice, impact]
engine: both
tokens: ~700
tunables:
  - { name: maxHitStopMs, range: [100, 150], unit: ms, from: "restrained vs forceful impact (heavy tier; 6-9 frames)" }
  - { name: maxTrauma, range: [0.40, 0.60], unit: ratio, from: "subtle vs forceful motion (heavy tier)" }
  - { name: maxFlashMs, range: [50, 80], unit: ms, from: "soft vs crisp response (heavy tier; 3-5 frames)" }
  - { name: traumaDecayPerSecond, range: [1.0, 1.6], unit: ratio/s, from: "lingering vs quick settle" }
license: Apache-2.0
source: gamedev-skills/awesome-gamedev-agent-skills@184b72be02884f782a0058f2eeae2ce4277453e4 skills/disciplines/game-feel (tier and trauma ideas); Sakurai, Famitsu column 490 (cap, both fighters freeze)
---

# Hit-feedback tiers

Use this when the scope calls for proportional impact feedback. Assign each scoped event a tier and derive hit-stop,
trauma, flash and a finisher-only camera push from the heavy values. Square trauma for displacement and decay it
linearly so motion reaches rest. Overlapping stops keep the longer remainder; no stop exceeds 20 frames. Reduce motion
zeroes trauma and push but keeps hit-stop and flash, which carry timing.

## Pattern

```ts
export const tunableRanges = {
  maxHitStopMs: [100, 150], maxTrauma: [0.4, 0.6], maxFlashMs: [50, 80], traumaDecayPerSecond: [1, 1.6],
} as const;
export const tunables = {
  maxHitStopMs: /* pick from the brief range */ 0, maxTrauma: /* pick from the brief range */ 0,
  maxFlashMs: /* pick from the brief range */ 0, traumaDecayPerSecond: /* pick from the brief range */ 0,
};
export const fromRange = (range: readonly [number, number], amount: number) =>
  range[0] + (range[1] - range[0]) * Math.min(1, Math.max(0, amount));
export const chooseFeedbackFeel = (intensity: number) => ({
  maxHitStopMs: fromRange(tunableRanges.maxHitStopMs, intensity),
  maxTrauma: fromRange(tunableRanges.maxTrauma, intensity),
  maxFlashMs: fromRange(tunableRanges.maxFlashMs, intensity),
  traumaDecayPerSecond: fromRange(tunableRanges.traumaDecayPerSecond, intensity),
});
export const HIT_STOP_CAP_MS = 20 * (1000 / 60);
const tierScale = { light: 0.33, medium: 0.67, heavy: 1, finisher: 1.5 } as const;
export type FeedbackTier = keyof typeof tierScale;

export class HitFeedback {
  readonly state = { trauma: 0, hitStopMs: 0, flashMs: 0, pushMs: 0 };
  reduceMotion = false;
  constructor(private readonly feel: ReturnType<typeof chooseFeedbackFeel>) {}
  trigger(tier: FeedbackTier): void {
    const scale = tierScale[tier];
    const stop = Math.min(HIT_STOP_CAP_MS, this.feel.maxHitStopMs * (tier === 'finisher' ? 2 : scale));
    this.state.hitStopMs = Math.max(this.state.hitStopMs, stop);
    this.state.flashMs = Math.max(this.state.flashMs, this.feel.maxFlashMs * Math.min(scale, 1));
    if (this.reduceMotion) return;
    this.state.trauma = Math.min(1, Math.max(this.state.trauma, this.feel.maxTrauma * scale));
    if (tier === 'finisher') this.state.pushMs = 200;
  }
  get frozen(): boolean {
    return this.state.hitStopMs > 0;
  }
  shake(): number {
    return this.state.trauma * this.state.trauma;
  }
  step(deltaMs: number): void {
    this.state.trauma = Math.max(0, this.state.trauma - this.feel.traumaDecayPerSecond * deltaMs / 1000);
    this.state.hitStopMs = Math.max(0, this.state.hitStopMs - deltaMs);
    this.state.flashMs = Math.max(0, this.state.flashMs - deltaMs);
    this.state.pushMs = Math.max(0, this.state.pushMs - deltaMs);
  }
}
```

## When to use / when not

Use for impacts named in the scope, once per confirmed hit, never per frame of a multi-hit. Routine contact never
gets a major event's tier.

## No obvious extras

This card adds no damage, health, particles, sound, score, knockback, new Hazard, or Pickup behavior.

## Test

```ts
const effects = new HitFeedback(chooseFeedbackFeel(0.5)); effects.trigger('heavy');
advanceTime(effects, 1000);
expect(effects.state.trauma).toBe(0);
```
