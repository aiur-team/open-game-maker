---
topic: draft-offer
aliases: [draft, upgrade, pick-one-of-three, boon, level-up, reward, rarity, pity]
engine: both
tokens: ~760
tunables:
  - { name: optionCount, range: [3, 4], unit: count, from: "focused vs generous choice" }
  - { name: rareBaseChance, range: [0.03, 0.12], unit: ratio, from: "rare vs frequent spikes" }
  - { name: pityStep, range: [0.005, 0.02], unit: ratio/option, from: "patient vs quick bad-luck relief" }
  - { name: pickGuardMs, range: [250, 450], unit: ms, from: "quick vs careful confirm" }
license: Apache-2.0
source: "Slay the Spire card-reward rarity offset (start -5 %, +1 % per non-rare, reset on rare); Hades boons; Vampire Survivors level-up"
---

# Draft offer: pick one of three

Use this when the scope asks the Player to choose one upgrade from a small hand. Each offer draws distinct options from
the shared seeded stream, skips anything maxed or banished, and carries a bad-luck offset so a rare option grows more
likely each time one is not shown. While the draft is open the simulation is paused, and a pick counts only from a
fresh press after the guard window, so a held attack never chooses for the Player.

## Pattern

```ts
import type { Rng } from '@gm/sdk/core';

export const tunableRanges = {
  optionCount: [3, 4], rareBaseChance: [0.03, 0.12], pityStep: [0.005, 0.02], pickGuardMs: [250, 450],
} as const;
export const tunables = {
  optionCount: /* pick from the brief range */ 0, rareBaseChance: /* pick from the brief range */ 0,
  pityStep: /* pick from the brief range */ 0, pickGuardMs: /* pick from the brief range */ 0,
};
export type Option = { id: string; rare: boolean; level: number; maxLevel: number };

export class DraftOffer {
  offset = -0.05; openMs = 0; open = false; armed = false;
  constructor(private readonly feel: typeof tunables) {}
  offer(rng: Rng, pool: readonly Option[], banished: ReadonlySet<string>): Option[] {
    const left = pool.filter((option) => option.level < option.maxLevel && !banished.has(option.id));
    const hand: Option[] = [];
    while (hand.length < this.feel.optionCount && left.length > 0) {
      const wantRare = rng.next() < Math.max(0, this.feel.rareBaseChance + this.offset);
      const tier = left.filter((option) => option.rare === wantRare);
      const from = tier.length > 0 ? tier : left;
      const pick = from[rng.int(from.length)]!;
      left.splice(left.indexOf(pick), 1);
      hand.push(pick);
      this.offset = pick.rare ? -0.05 : this.offset + this.feel.pityStep;
    }
    this.open = true; this.openMs = 0; this.armed = false;
    return hand;
  }
  /** Call every frame while open; returns the index picked, or null. */
  step(deltaMs: number, confirmHeld: boolean, focused: number): number | null {
    if (!this.open) return null;
    this.openMs += deltaMs;
    if (!confirmHeld && this.openMs >= this.feel.pickGuardMs) this.armed = true;
    if (this.armed && confirmHeld) { this.open = false; return focused; }
    return null;
  }
}
```

## When to use / when not

Use for in-run builds: level-ups, room rewards, shop picks. Do not use when the scope gives a fixed upgrade path, or for
anything bought with real money. In a room, draw from the shared stream so every seat sees the same hand.

## No obvious extras

This card adds no reroll, skip, banish screen, upgrade effects, rarity art, or meta currency. Each is its own decision.

## Test

```ts
const draft = new DraftOffer({ optionCount: 3, rareBaseChance: 0.05, pityStep: 0.01, pickGuardMs: 300 });
const hand = draft.offer(rng, pool, new Set());
expect(new Set(hand.map((option) => option.id)).size).toBe(3);
```
