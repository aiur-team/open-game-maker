---
topic: wave-director
aliases: [waves, breather, pacing, intensity, director, spawns]
engine: both
tokens: ~720
tunables:
  - { name: peakThreshold, range: [0.70, 0.95], unit: ratio, from: "early vs late relief" }
  - { name: sustainPeakMs, range: [3000, 5000], unit: ms, from: "short vs held climax" }
  - { name: relaxMs, range: [15000, 45000], unit: ms, from: "arcade vs reflective breather" }
  - { name: decayPerSecond, range: [0.02, 0.06], unit: ratio/s, from: "lingering vs quick calm" }
  - { name: budgetGrowth, range: [1.05, 1.20], unit: ratio/wave, from: "gentle vs steep ramp" }
license: Apache-2.0
source: "Mike Booth, The AI Systems of Left 4 Dead, GDC 2009 (build up, sustain peak, peak fade, relax; 3-5 s sustain)"
---

# Wave director

Use this when the scope asks for waves or pressure that rises and falls. Events feed one intensity value (damage
taken, a near miss). The director spawns only while building, holds the peak a few seconds, stops spawning until
intensity fades, then gives a breather before the next, larger wave. Spawn counts come from `waveBudget`.

## Pattern

```ts
export const tunableRanges = {
  peakThreshold: [0.7, 0.95], sustainPeakMs: [3000, 5000], relaxMs: [15000, 45000],
  decayPerSecond: [0.02, 0.06], budgetGrowth: [1.05, 1.2],
} as const;
export const tunables = {
  peakThreshold: /* pick from the brief range */ 0, sustainPeakMs: /* pick from the brief range */ 0,
  relaxMs: /* pick from the brief range */ 0, decayPerSecond: /* pick from the brief range */ 0,
  budgetGrowth: /* pick from the brief range */ 0,
};
export const fromRange = (range: readonly [number, number], amount: number) =>
  range[0] + (range[1] - range[0]) * Math.min(1, Math.max(0, amount));
export const choosePacing = (pressure: number) => ({
  peakThreshold: fromRange(tunableRanges.peakThreshold, pressure),
  sustainPeakMs: fromRange(tunableRanges.sustainPeakMs, pressure),
  relaxMs: fromRange(tunableRanges.relaxMs, 1 - pressure),
  decayPerSecond: fromRange(tunableRanges.decayPerSecond, 0.5),
  budgetGrowth: fromRange(tunableRanges.budgetGrowth, pressure),
});
export type Phase = 'build' | 'peak' | 'fade' | 'relax';

export class WaveDirector {
  readonly state = { phase: 'build' as Phase, intensity: 0, wave: 1, phaseMs: 0 };
  constructor(private readonly feel: ReturnType<typeof choosePacing>) {}
  /** Feed 0-1 per event: damage taken, a near miss, Hazards within reach. */
  addIntensity(amount: number): void {
    this.state.intensity = Math.min(1, this.state.intensity + Math.max(0, amount));
  }
  spawnAllowed(): boolean { return this.state.phase === 'build'; }
  waveBudget(base: number): number { return Math.round(base * this.feel.budgetGrowth ** (this.state.wave - 1)); }
  step(deltaMs: number): void {
    const s = this.state;
    s.phaseMs += deltaMs;
    if (s.phase !== 'peak') s.intensity = Math.max(0, s.intensity - this.feel.decayPerSecond * deltaMs / 1000);
    const enter = (phase: Phase) => { s.phase = phase; s.phaseMs = 0; };
    if (s.phase === 'build' && s.intensity >= this.feel.peakThreshold) enter('peak');
    else if (s.phase === 'peak' && s.phaseMs >= this.feel.sustainPeakMs) enter('fade');
    else if (s.phase === 'fade' && s.intensity < this.feel.peakThreshold / 2) enter('relax');
    else if (s.phase === 'relax' && s.phaseMs >= this.feel.relaxMs) { s.wave += 1; enter('build'); }
  }
}
```

## When to use / when not

Use for real-time encounters that should breathe. Not for scripted set pieces, turn-based fights, or versus seats
that must face identical pressure.

## No obvious extras

This card adds no Hazard types, spawn points, rewards, music, or upgrade screen. What fills the breather is scoped.

## Test

```ts
const director = new WaveDirector(choosePacing(0.5)); director.addIntensity(1);
advanceTime(director, 6000);
expect(director.spawnAllowed()).toBe(false);
```
