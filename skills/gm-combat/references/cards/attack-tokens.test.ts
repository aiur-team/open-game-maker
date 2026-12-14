import { describe, expect, it } from 'vitest';

import { advanceTime, loadCardModule, type Steppable } from './test-support.js';

type Kind = 'melee' | 'ranged';
type Tokens = Steppable & {
  revoked: string[];
  inUse(kind: Kind): number;
  request(id: string, kind: Kind, onScreen: boolean): boolean;
  release(id: string): void;
};

async function tokens(melee = 2): Promise<Tokens> {
  const card = (await loadCardModule(import.meta.url)) as {
    AttackTokens: new (feel: Record<string, number>) => Tokens;
  };
  return new card.AttackTokens({ meleeTokens: melee, rangedTokens: 1, tokenCooldownMs: 800 });
}

describe('attack tokens card', () => {
  it('never lets more enemies attack at once than the pool allows, however many ask', async () => {
    const pool = await tokens(2);
    const granted = ['a', 'b', 'c', 'd', 'e'].filter((id) => pool.request(id, 'melee', true));
    expect(granted).toEqual(['a', 'b']);
    expect(pool.inUse('melee')).toBe(2);
    expect(pool.request('r', 'ranged', true)).toBe(true);
  });

  it('rests an enemy after its attack so another one gets the turn', async () => {
    const pool = await tokens(1);
    pool.request('a', 'melee', true);
    pool.release('a');
    expect(pool.request('a', 'melee', true)).toBe(false);
    expect(pool.request('b', 'melee', true)).toBe(true);
    pool.release('b');
    advanceTime(pool, 900);
    expect(pool.request('a', 'melee', true)).toBe(true);
  });

  it('lets an enemy the player can see take the token from one they cannot', async () => {
    const pool = await tokens(1);
    pool.request('hidden', 'melee', false);
    expect(pool.request('visible', 'melee', true)).toBe(true);
    expect(pool.revoked).toEqual(['hidden']);
    expect(pool.inUse('melee')).toBe(1);
    expect(pool.request('other-hidden', 'melee', false)).toBe(false);
  });
});
