---
topic: hurt-iframes
aliases: [damage, hurt, invulnerability, i-frames, iframes, knockback, flinch, flicker]
engine: both
tokens: ~550
tunables:
  - { name: iFrameMs, range: [500, 1500], unit: ms, from: "strict vs forgiving after a hit" }
  - { name: hurtMs, range: [200, 400], unit: ms, from: "snappy vs heavy flinch" }
  - { name: knockbackPxPerS, range: [80, 320], unit: px/s, from: "light vs heavy push" }
license: MIT
source: OGM gm-combat; post-hit invulnerability 0.5-1.5 s with flicker (Team Cherry platformer, about 1.3 s; see gm-combat references/move-frames.md)
---

# Hurt and i-frames

Use this when the scope has taking damage in real time. A hit pushes the body along the attack's travel direction,
starts a short hurt state (no actions, knockback applies), then grants invulnerability with an 8 Hz flicker, so one
mistake never becomes a combo to death. Enemies use the same class with shorter windows. Player-favouring damage
scaling (last sliver, no one-shot from high health) is a separate card: `last-stand-grace`.

## Pattern

```ts
export const tunableRanges = { iFrameMs: [500, 1500], hurtMs: [200, 400], knockbackPxPerS: [80, 320] } as const;
export const tunables = {
  iFrameMs: /* pick from the brief range */ 0, hurtMs: /* pick from the brief range */ 0,
  knockbackPxPerS: /* pick from the brief range */ 0,
};
export type HurtFeel = { [K in keyof typeof tunables]: number };

export class Hurtable {
  iFrameMs = 0;
  hurtMs = 0;
  readonly knockback = { x: 0, y: 0 };
  constructor(private readonly feel: HurtFeel) {}
  get invulnerable(): boolean {
    return this.iFrameMs > 0;
  }
  /** Actions are locked while hurt; buffered presses wait (attack-phases). */
  get stunned(): boolean {
    return this.hurtMs > 0;
  }
  /** Draw the body on even 62.5 ms slots while invulnerable (8 Hz flicker). */
  get visible(): boolean {
    return this.iFrameMs <= 0 || Math.floor(this.iFrameMs / 62.5) % 2 === 0;
  }
  /** False when the hit is ignored; the caller applies damage only on true. */
  hit(dirX: number, dirY: number): boolean {
    if (this.invulnerable) return false;
    const length = Math.hypot(dirX, dirY) || 1;
    this.knockback.x = (dirX / length) * this.feel.knockbackPxPerS;
    this.knockback.y = (dirY / length) * this.feel.knockbackPxPerS;
    this.hurtMs = this.feel.hurtMs;
    this.iFrameMs = this.feel.hurtMs + this.feel.iFrameMs;
    return true;
  }
  step(deltaMs: number): void {
    this.iFrameMs = Math.max(0, this.iFrameMs - deltaMs);
    this.hurtMs = Math.max(0, this.hurtMs - deltaMs);
    if (this.hurtMs === 0) { this.knockback.x = 0; this.knockback.y = 0; }
  }
}
```

## When to use / when not

Use for real-time damage to the player or enemies. A dodge's invulnerability is the dodge's own active window
(attack-phases), not this one. Turn-based combat needs none of it.

## No obvious extras

This card adds no health pool, healing, armour, lives, death screen, feedback, Hazard, or Pickup behavior.

## Test

```ts
const body = new Hurtable({ iFrameMs: 1000, hurtMs: 300, knockbackPxPerS: 200 }); body.hit(1, 0);
expect(body.hit(1, 0)).toBe(false);
```
