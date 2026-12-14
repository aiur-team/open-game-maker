---
topic: attack-tokens
aliases: [tokens, enemy-ai, crowd, swarm, attackers, pressure, director]
engine: both
tokens: ~550
tunables:
  - { name: meleeTokens, range: [1, 3], unit: count, from: "calm vs frantic melee pressure" }
  - { name: rangedTokens, range: [1, 3], unit: count, from: "calm vs frantic ranged pressure" }
  - { name: tokenCooldownMs, range: [500, 1500], unit: ms, from: "relentless vs breathing room per enemy" }
license: MIT
source: OGM gm-combat; idea from id Software, "Embracing Push Forward Combat in DOOM" (GDC) and Game Developer, "Cyber Demons: The AI of DOOM 2016"
---

# Attack tokens

Use this when several enemies can attack the player at once. An enemy must hold a token of its attack kind before it
starts a wind-up and returns it when the attack ends; only then does its cooldown start. When the pool is empty an
on-screen enemy may take an off-screen holder's token (that holder cancels its wind-up). Enemies without a token keep
pressure by moving, circling or taking cover. Harder modes add tokens rather than shortening telegraphs.

## Pattern

```ts
export const tunableRanges = { meleeTokens: [1, 3], rangedTokens: [1, 3], tokenCooldownMs: [500, 1500] } as const;
export const tunables = {
  meleeTokens: /* pick from the brief range */ 0, rangedTokens: /* pick from the brief range */ 0,
  tokenCooldownMs: /* pick from the brief range */ 0,
};
export type AttackKind = 'melee' | 'ranged';

export class AttackTokens {
  readonly #holders = new Map<string, { kind: AttackKind; onScreen: boolean }>();
  readonly #cooldown = new Map<string, number>();
  /** Enemies whose token was taken this tick; cancel their wind-up. */
  readonly revoked: string[] = [];
  constructor(private readonly feel: typeof tunables) {}
  inUse(kind: AttackKind): number {
    return [...this.#holders.values()].filter((holder) => holder.kind === kind).length;
  }
  request(id: string, kind: AttackKind, onScreen: boolean): boolean {
    if (this.#holders.has(id)) return true;
    if ((this.#cooldown.get(id) ?? 0) > 0) return false;
    const max = kind === 'melee' ? this.feel.meleeTokens : this.feel.rangedTokens;
    if (this.inUse(kind) >= max) {
      const offScreen = onScreen && [...this.#holders].find(([, holder]) => holder.kind === kind && !holder.onScreen);
      if (!offScreen) return false;
      this.#holders.delete(offScreen[0]);
      this.revoked.push(offScreen[0]);
    }
    this.#holders.set(id, { kind, onScreen });
    return true;
  }
  release(id: string): void {
    if (this.#holders.delete(id)) this.#cooldown.set(id, this.feel.tokenCooldownMs);
  }
  step(deltaMs: number): void {
    this.revoked.length = 0;
    for (const [id, left] of this.#cooldown) {
      if (left - deltaMs <= 0) this.#cooldown.delete(id);
      else this.#cooldown.set(id, left - deltaMs);
    }
  }
}
```

## When to use / when not

Use for groups of enemies in real-time combat. Do not use for a single boss (its pattern is its pacing) or for
player-versus-player modes.

## No obvious extras

This card adds no enemy movement, attack choice, spawning, difficulty scaling, Hazard, or Pickup behavior.

## Test

```ts
const tokens = new AttackTokens({ meleeTokens: 1, rangedTokens: 1, tokenCooldownMs: 800 });
tokens.request('a', 'melee', true);
expect(tokens.request('b', 'melee', true)).toBe(false);
```
