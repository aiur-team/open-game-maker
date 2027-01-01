import { describe, expect, it } from 'vitest';

import { isFree, slide, type Circle, type Solids } from './slide.js';

/** Cells from a drawing: `#` is solid, and so is everything outside it. */
const drawing = (...rows: string[]): Solids => ({ closed: (x, y) => (rows[y]?.[x] ?? '#') === '#' });
const walk = (body: Circle, by: { x: number; y: number }, solids: Solids, times: number): Circle => {
  let at = body;
  for (let count = 0; count < times; count += 1) at = { ...at, ...slide(at, by, solids) };
  return at;
};
const fence: Solids = { boxes: [{ x: 3, y: 0, width: 0, height: 100 }] };

describe('slide', () => {
  it('goes where nothing stands', () => {
    expect(slide({ x: 1, y: 2, radius: 0.5 }, { x: 0.3, y: -0.2 }, {})).toEqual({
      x: expect.closeTo(1.3),
      y: expect.closeTo(1.8),
    });
  });

  // A slow phone makes one long step of many short ones. It must not open a way.
  it.each([0.1, 1, 10, 1000])('does not pass a thin wall in one step of %d', (far) => {
    const { x } = slide({ x: 0, y: 0, radius: 0.4 }, { x: far, y: 0 }, fence);
    expect(x).toBeLessThanOrEqual(3 - 0.4 + 1e-9);
    if (far > 3) expect(x).toBeGreaterThan(3 - 0.4 - 0.1);
  });

  it('works in pixels as in metres', () => {
    const { x } = slide({ x: 0, y: 0, radius: 14 }, { x: 900, y: 0 }, { circles: [{ x: 300, y: 0, radius: 20 }] });
    expect(x).toBeLessThanOrEqual(266);
    expect(x).toBeGreaterThan(262);
  });

  it('slides along a wall it walks into at an angle, across the seams of cells', () => {
    const at = walk(
      { x: 1, y: 1, radius: 0.3 },
      { x: -0.03, y: 0.04 },
      drawing('####', '#..#', '#..#', '#..#', '#..#'),
      60,
    );
    expect(at.x).toBeGreaterThanOrEqual(0.8 - 1e-9);
    expect(at.y).toBeCloseTo(3.4, 1);
  });

  it('stands still in a corner', () => {
    const room = drawing('####', '#..#', '#..#', '####');
    const settled = walk({ x: 1, y: 1, radius: 0.3 }, { x: 0.05, y: 0.05 }, room, 100);
    expect(walk(settled, { x: 0.05, y: 0.05 }, room, 1)).toEqual(settled);
    expect(walk(settled, { x: 0.05, y: 0.05 }, room, 7)).toEqual(settled);
  });

  it('is helped round a corner it only just touches', () => {
    const pillar = drawing('#####', '#...#', '#.#.#', '#...#', '#####');
    const at = walk({ x: 1, y: 1.24, radius: 0.3 }, { x: 0.05, y: 0 }, pillar, 40);
    expect(at.x).toBeGreaterThan(2.6);
    expect(at.y).toBeLessThanOrEqual(1.2 + 1e-9);
  });

  // A person may place a wall on the player in the editor.
  it.each<[string, Solids]>([
    ['a box', { boxes: [{ x: 0, y: 0, width: 2, height: 2 }] }],
    ['a circle', { circles: [{ x: 0.1, y: 0, radius: 1 }] }],
    ['a cell', { closed: (x, y) => x === 0 && y === 0 }],
    ['a row of cells', { closed: (_x, y) => y === 0 }],
  ])('walks out of %s it starts in, and not back in', (_name, solids) => {
    const inside = { x: 0.1, y: 0.1, radius: 0.3 };
    expect(isFree(inside, solids)).toBe(false);
    expect(isFree({ ...inside, y: 0.2 }, solids, inside)).toBe(true);
    expect(isFree(inside, solids, { x: 0.1, y: 0.2 })).toBe(false);
    const outside = walk(inside, { x: 0, y: 0.1 }, solids, 30);
    expect(outside.y).toBeGreaterThan(2.9);
    expect(isFree(outside, solids)).toBe(true);
    expect(walk(outside, { x: 0, y: -0.1 }, solids, 60).y).toBeGreaterThan(0.7);
  });

  it('does not go through a row of cells from inside it', () => {
    const at = walk({ x: 0, y: 0, radius: 0.3 }, { x: 0.1, y: 0 }, { closed: (_x, y) => y === 0 }, 60);
    expect(at.x).toBeLessThan(0.5);
  });

  // Replays and online play send what was pressed, not where it led.
  it('ends at the same place for the same way, to the last bit', () => {
    const solids: Solids = {
      ...drawing('#######', '#.....#', '#..#..#', '#.....#', '#######'),
      circles: [{ x: 4.3, y: 2.7, radius: 0.31 }],
      boxes: [{ x: 1.7, y: 2.9, width: 0.2, height: 0.9 }],
    };
    const run = () => {
      let at: Circle = { x: 1, y: 1, radius: 0.22 };
      const places: number[] = [];
      for (let count = 0; count < 2000; count += 1) {
        at = { ...at, ...slide(at, { x: Math.sin(count / 37) * 0.07, y: Math.cos(count / 53) * 0.07 }, solids) };
        places.push(at.x, at.y);
      }
      return places;
    };
    const places = run();
    expect(run()).toEqual(places);
    const inside = places.filter(
      (x, index) => index % 2 === 0 && !isFree({ x, y: places[index + 1]!, radius: 0.22 }, solids),
    );
    expect(inside).toEqual([]);
  });

  it('refuses a body without a size, which would take steps of nothing for ever', () => {
    expect(() => slide({ x: 0, y: 0, radius: 0 }, { x: 1, y: 0 }, {})).toThrow(RangeError);
  });
});
