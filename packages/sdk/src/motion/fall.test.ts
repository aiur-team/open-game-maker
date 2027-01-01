import { describe, expect, it } from 'vitest';

import { fall, type Falling, type FallWorld } from './fall.js';

const DT = 1 / 60;
const world: FallWorld = { gravity: 900, ground: 440, platforms: [{ x: 100, y: 300, width: 80 }] };
const body: Falling = { x: 100, y: 440, width: 28, vy: 0 };

/** Every step until it stands, or 300 of them. */
function steps(start: Falling, within: FallWorld = world) {
  const all = [{ y: start.y, vy: start.vy, grounded: false }];
  let at = start;
  while (all.length < 300 && !all.at(-1)!.grounded) {
    const next = fall(at, DT, within);
    at = { ...at, ...next };
    all.push(next);
  }
  return all;
}

describe('fall', () => {
  it('stands still on the ground', () => {
    expect(fall(body, DT, world)).toEqual({ y: 440, vy: 0, grounded: true });
  });

  it('jumps through a platform from below and lands on it from above', () => {
    const way = steps({ ...body, vy: -560 });
    expect(Math.min(...way.map(({ y }) => y))).toBeLessThan(300);
    expect(way.at(-1)).toEqual({ y: 300, vy: 0, grounded: true });
  });

  it('falls past a platform it does not stand over, and off its end', () => {
    expect(steps({ ...body, x: 155, y: 200 }).at(-1)!.y).toBe(440);
    expect(steps({ ...body, x: 153, y: 200 }).at(-1)!.y).toBe(300);
    expect(fall({ ...body, x: 155, y: 300 }, DT, world).grounded).toBe(false);
  });

  it('lands on the first of two platforms in one long step', () => {
    const two = { ...world, platforms: [{ x: 100, y: 350, width: 80 }, ...world.platforms] };
    expect(fall({ ...body, y: 100, vy: 5000 }, 1, two)).toEqual({ y: 300, vy: 0, grounded: true });
  });

  // Games keep the head's height, so the feet come back from a sum that rounds.
  it('stays on a platform whose height does not add up exactly', () => {
    for (let height = 200; height < 210; height += 0.1) {
      const platforms = [{ x: 100, y: height, width: 80 }];
      expect(fall({ ...body, y: height - 40 + 40.000000000001 }, DT, { ...world, platforms }).y).toBe(height);
    }
  });

  it('falls for ever where there is no ground', () => {
    const way = steps(body, { gravity: 900, platforms: [] });
    expect(way).toHaveLength(300);
    expect(way.at(-1)!.y).toBeGreaterThan(1000);
  });

  it('goes the same way twice, to the last bit', () => {
    expect(steps({ ...body, vy: -420.1 })).toEqual(steps({ ...body, vy: -420.1 }));
  });
});
