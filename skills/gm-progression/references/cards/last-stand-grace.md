---
topic: last-stand-grace
aliases: [health, last-sliver, mercy, invulnerability, near-death, clutch]
engine: both
tokens: ~650
tunables:
  - { name: lastStandRatio, range: [0.15, 0.25], unit: ratio, from: "thin vs thick final sliver" }
  - { name: sliverDamageScale, range: [0.50, 0.67], unit: ratio, from: "generous vs honest sliver" }
  - { name: mercyFromRatio, range: [0.40, 0.60], unit: ratio, from: "rare vs frequent rescue" }
  - { name: graceMs, range: [1000, 2000], unit: ms, from: "brief vs long escape" }
  - { name: graceCooldownMs, range: [10000, 30000], unit: ms, from: "frequent vs rare rescue" }
license: Apache-2.0
source: "Assassin's Creed and Doom count the last bit of health as more hit points; BioShock grants 1-2 s of invulnerability instead of the last point of damage (J. Scheurle thread, 2017; GDC 2018)"
---

# Last-stand grace

Use this when the scope wants "just survived" moments. Damage taken inside the final sliver of health is scaled down,
so the sliver lasts longer than it looks. A hit that would kill a Player standing at or above the mercy ratio leaves
them at the sliver's edge with a short invulnerable escape instead, at most once per cooldown. The bar shows true
health; gm-combat's `hurt-iframes` handles knockback and ordinary i-frames.

## Pattern

```ts
export const tunableRanges = {
  lastStandRatio: [0.15, 0.25], sliverDamageScale: [0.5, 0.67], mercyFromRatio: [0.4, 0.6],
  graceMs: [1000, 2000], graceCooldownMs: [10000, 30000],
} as const;
export const tunables = {
  lastStandRatio: /* pick from the brief range */ 0, sliverDamageScale: /* pick from the brief range */ 0,
  mercyFromRatio: /* pick from the brief range */ 0, graceMs: /* pick from the brief range */ 0,
  graceCooldownMs: /* pick from the brief range */ 0,
};

export class LastStand {
  readonly state = { health: 1, graceLeftMs: 0, cooldownLeftMs: 0 };
  constructor(private readonly feel: typeof tunables) {}
  invulnerable(): boolean { return this.state.graceLeftMs > 0; }
  /** Health is 0-1; returns the health after the hit. */
  damage(amount: number): number {
    const s = this.state;
    if (amount <= 0 || this.invulnerable() || s.health <= 0) return s.health;
    const edge = this.feel.lastStandRatio;
    const aboveEdge = Math.max(0, s.health - edge);
    const toEdge = Math.min(amount, aboveEdge);
    const insideSliver = (amount - toEdge) * this.feel.sliverDamageScale;
    let next = s.health - toEdge - insideSliver;
    if (next <= 0 && s.health >= this.feel.mercyFromRatio && s.cooldownLeftMs === 0) {
      next = edge;
      s.graceLeftMs = this.feel.graceMs;
      s.cooldownLeftMs = this.feel.graceCooldownMs;
    }
    s.health = Math.max(0, next);
    return s.health;
  }
  step(deltaMs: number): void {
    this.state.graceLeftMs = Math.max(0, this.state.graceLeftMs - deltaMs);
    this.state.cooldownLeftMs = Math.max(0, this.state.cooldownLeftMs - deltaMs);
  }
}
```

## When to use / when not

Use for single-player and co-op health. Do not use in versus seats, for one-hit-kill rules the scope chose on purpose,
or for falls out of the world, which need a respawn instead.

## No obvious extras

This card adds no low-health screen effect, heartbeat, message, or healing. Tension cues are separate scoped work.

## Test

```ts
const player = new LastStand({
  lastStandRatio: 0.2, sliverDamageScale: 0.5, mercyFromRatio: 0.5, graceMs: 1500, graceCooldownMs: 20000,
});
player.damage(5);
expect(player.state.health).toBeCloseTo(0.2);
```
