import { describe, expect, it } from 'vitest';

import { advanceTime, loadCardModule, type Steppable } from './test-support.js';

type Hurtable = Steppable & {
  readonly invulnerable: boolean;
  readonly stunned: boolean;
  readonly visible: boolean;
  knockback: { x: number; y: number };
  hit(dirX: number, dirY: number): boolean;
};
const FEEL = { iFrameMs: 1000, hurtMs: 300, knockbackPxPerS: 200 };

async function hurtable(): Promise<Hurtable> {
  const card = (await loadCardModule(import.meta.url)) as { Hurtable: new (feel: typeof FEEL) => Hurtable };
  return new card.Hurtable(FEEL);
}

describe('hurt and i-frames card', () => {
  it('ignores a second hit inside the window so one mistake never becomes a combo to death', async () => {
    const body = await hurtable();
    expect(body.hit(1, 0)).toBe(true);
    expect(body.hit(1, 0)).toBe(false);
    advanceTime(body, 1300);
    expect(body.invulnerable).toBe(false);
    expect(body.hit(1, 0)).toBe(true);
  });

  it('locks actions only for the short hurt state, not the whole invulnerable window', async () => {
    const body = await hurtable();
    body.hit(1, 0);
    expect(body.stunned).toBe(true);
    advanceTime(body, 320);
    expect(body.stunned).toBe(false);
    expect(body.invulnerable).toBe(true);
  });

  it('flickers while invulnerable and is solid again afterwards', async () => {
    const body = await hurtable();
    body.hit(1, 0);
    const seen = new Set<boolean>();
    for (let index = 0; index < 30; index += 1) {
      advanceTime(body, 17);
      seen.add(body.visible);
    }
    expect(seen).toEqual(new Set([true, false]));
    advanceTime(body, 2000);
    expect(body.visible).toBe(true);
  });

  it('pushes along the attack direction at the tuned speed, then stops', async () => {
    const body = await hurtable();
    body.hit(3, 4);
    expect(body.knockback.x).toBeCloseTo(120);
    expect(body.knockback.y).toBeCloseTo(160);
    advanceTime(body, 400);
    expect(body.knockback).toEqual({ x: 0, y: 0 });
  });
});
