import { describe, expect, it } from 'vitest';

import { advanceTime, loadCardModule, type Steppable } from './test-support.js';

type Health = Steppable & {
  state: { health: number };
  damage(amount: number): number;
  invulnerable(): boolean;
};
const feel = {
  lastStandRatio: 0.2,
  sliverDamageScale: 0.5,
  mercyFromRatio: 0.5,
  graceMs: 1500,
  graceCooldownMs: 20000,
};

async function health(): Promise<Health> {
  const card = (await loadCardModule(import.meta.url)) as { LastStand: new (tuning: typeof feel) => Health };
  return new card.LastStand(feel);
}

describe('last-stand grace card', () => {
  it('turns a lethal hit from healthy into a barely-survived escape', async () => {
    const player = await health();
    expect(player.damage(5)).toBeCloseTo(feel.lastStandRatio);
    expect(player.invulnerable()).toBe(true);
    expect(player.damage(5)).toBeCloseTo(feel.lastStandRatio);
  });

  it('makes the final sliver last longer than it looks, and still lets the Player die', async () => {
    const player = await health();
    expect(player.damage(0.9)).toBeCloseTo(feel.lastStandRatio - 0.1 * feel.sliverDamageScale);
    expect(player.invulnerable()).toBe(false);
    expect(player.damage(1)).toBe(0);
  });

  it('gives no rescue to a Player already below the mercy ratio', async () => {
    const player = await health();
    player.state.health = feel.mercyFromRatio - 0.1;
    expect(player.damage(5)).toBe(0);
    expect(player.invulnerable()).toBe(false);
  });

  it('rescues at most once per cooldown', async () => {
    const player = await health();
    player.damage(5);
    advanceTime(player, feel.graceMs + 20);
    player.state.health = 1;
    expect(player.damage(5)).toBe(0);
  });
});
