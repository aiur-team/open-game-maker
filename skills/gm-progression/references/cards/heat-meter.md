---
topic: heat-meter
aliases: [overheat, heat, resource, meter, gauge, risk-reward]
engine: both
tokens: ~650
tunables:
  - { name: dangerRatio, range: [0.40, 0.65], unit: ratio, from: "early vs late empowered zone" }
  - { name: decayDelayMs, range: [1000, 4000], unit: ms, from: "forgiving vs committed pauses" }
  - { name: decayPerSecond, range: [0.10, 0.35], unit: ratio/s, from: "slow vs quick cool-down" }
  - { name: lockMs, range: [2000, 6000], unit: ms, from: "mild vs harsh overheat" }
license: Apache-2.0
source: "League of Legends Rumble heat: danger zone from 50 heat empowers abilities, overheat silences them while heat drains"
---

# Heat meter

Use this when the scope asks for a resource that rewards pushing and punishes greed. Each action adds heat. Above the
danger ratio actions are empowered; at full heat the meter locks actions for a short time while it drains, then
resets. Heat cools only after a pause, so the Player chooses between holding the empowered zone and cooling off.

## Pattern

```ts
export const tunableRanges = {
  dangerRatio: [0.4, 0.65], decayDelayMs: [1000, 4000], decayPerSecond: [0.1, 0.35], lockMs: [2000, 6000],
} as const;
export const tunables = {
  dangerRatio: /* pick from the brief range */ 0, decayDelayMs: /* pick from the brief range */ 0,
  decayPerSecond: /* pick from the brief range */ 0, lockMs: /* pick from the brief range */ 0,
};
export const fromRange = (range: readonly [number, number], amount: number) =>
  range[0] + (range[1] - range[0]) * Math.min(1, Math.max(0, amount));
export const chooseHeatFeel = (harshness: number) => ({
  dangerRatio: fromRange(tunableRanges.dangerRatio, harshness),
  decayDelayMs: fromRange(tunableRanges.decayDelayMs, harshness),
  decayPerSecond: fromRange(tunableRanges.decayPerSecond, 1 - harshness),
  lockMs: fromRange(tunableRanges.lockMs, harshness),
});

export class HeatMeter {
  readonly state = { heat: 0, idleMs: 0, lockedMs: 0 };
  constructor(private readonly feel: ReturnType<typeof chooseHeatFeel>) {}
  canAct(): boolean { return this.state.lockedMs === 0; }
  empowered(): boolean { return this.canAct() && this.state.heat >= this.feel.dangerRatio; }
  /** Returns false when the action is refused because the meter is locked. */
  act(cost: number): boolean {
    if (!this.canAct()) return false;
    this.state.heat = Math.min(1, this.state.heat + cost);
    this.state.idleMs = 0;
    if (this.state.heat >= 1) this.state.lockedMs = this.feel.lockMs;
    return true;
  }
  step(deltaMs: number): void {
    const s = this.state;
    if (s.lockedMs > 0) {
      s.lockedMs = Math.max(0, s.lockedMs - deltaMs);
      s.heat = s.lockedMs === 0 ? 0 : s.heat * (s.lockedMs / (s.lockedMs + deltaMs));
      return;
    }
    s.idleMs += deltaMs;
    if (s.idleMs >= this.feel.decayDelayMs) s.heat = Math.max(0, s.heat - this.feel.decayPerSecond * deltaMs / 1000);
  }
}
```

## When to use / when not

Use for a weapon, ability set or vehicle whose pacing the Player should manage. Do not use when the scope already has
ammo or cooldowns for the same actions; two throttles on one verb read as noise.

## No obvious extras

This card adds no meter art, empowered effects, sound, or damage values. The HUD shows the meter per `gm-ui-hud`.

## Test

```ts
const meter = new HeatMeter(chooseHeatFeel(0.5));
for (let shot = 0; shot < 10; shot += 1) meter.act(0.2);
expect(meter.canAct()).toBe(false);
```
