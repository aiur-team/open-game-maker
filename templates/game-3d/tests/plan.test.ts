import { isFree, slide } from '@gm/sdk/motion';
import { parseCells } from '@gm/sdk/nav';
import { describe, expect, it } from 'vitest';

import { joined } from '../src/place-view.js';
import { DEFAULT_PLAN, findings, planOf, solidBoxes } from '../src/plan.js';
import { drawn } from './drawn.js';
import { manifest } from '../src/manifest.js';

/** Where a body ends that walks from one cell with a slant, a second at a time. */
const walk = (rows: string[], from: { x: number; y: number }, by: { x: number; y: number }) => {
  const solids = { boxes: solidBoxes(planOf(drawn(rows))) };
  let at = { ...from, radius: 0.4 };
  for (let step = 0; step < 100; step += 1) at = { ...at, ...slide(at, { x: by.x / 10, y: by.y / 10 }, solids) };
  return at;
};

describe('a drawn place', () => {
  it('names the cells of the part nobody can get to', () => {
    expect(findings(planOf(drawn(['s##.##', '###.##'])))).toEqual({
      refused: 'part of it is closed off',
      at: [4, 5].flatMap((x) => [0, 1].map((y) => ({ x, y }))).sort((a, b) => a.y - b.y || a.x - b.x),
      openings: [],
    });
    expect(findings(planOf(drawn(['s##o', '####'])))).toEqual({ openings: [{ x: 3, y: 0 }] });
  });

  it('can not be played without a start, or with a wall on it', () => {
    expect(findings(planOf(drawn([]))).refused).toBe('empty');
    expect(findings(planOf(drawn(['###']))).refused).toBe('no start');
    const doc = drawn(['s##']);
    doc.objects.wall = { ...Object.values(doc.objects)[0]!, props: { item: 'wall' } };
    expect(findings(planOf(doc))).toMatchObject({ refused: 'a wall is on the start', at: [{ x: 0, y: 0 }] });
  });

  it('lets a player out through an opening, and not through the wall round it or one in the way', () => {
    const room = ['####', 's##o', '####'];
    expect(walk(room, { x: 0, y: 1 }, { x: 1, y: 0 }).x).toBeGreaterThan(5);
    expect(walk(room, { x: 0, y: 0 }, { x: 1, y: 0 }).x).toBeLessThan(3.11);
    expect(walk(room, { x: 3, y: 1 }, { x: 0, y: 1 }).y, 'only straight out').toBeLessThan(2.11);
    expect(walk(['####', 's#wo', '####'], { x: 0, y: 1 }, { x: 1, y: 0 }).x).toBeLessThan(1.11);
  });

  it('leaves room for a player in a passage of one cell, on every cell of it', () => {
    const passage = planOf(drawn(['s##.', '..##', '...#']));
    for (const { x, y } of passage.cells)
      expect(isFree({ x, y, radius: 0.45 }, { boxes: solidBoxes(passage) }), `${x},${y}`).toBe(true);
    expect(walk(['s###'], { x: 0, y: 0 }, { x: 1, y: 0.2 }).x).toBeGreaterThan(3);
  });

  it('builds one box for a straight wall', () => {
    expect(solidBoxes(DEFAULT_PLAN)).toHaveLength(4);
  });

  it('stays in the middle of the world while it is drawn on', () => {
    const doc = { ...drawn(['s#']), bounds: { width: 16, height: 16 } };
    expect(planOf(doc).starts).toEqual([{ x: -8, y: -8 }]);
  });
});

it('offers only places to start from that can be played', () => {
  const chips = manifest.editorCategories!.flatMap(({ subcategories }) => subcategories);
  const starts = chips.flatMap((chip) => (chip.kind === 'scenes' && chip.starts ? [chip.starts] : []));
  expect(starts.flatMap(({ shapes }) => shapes)).toHaveLength(2);
  for (const { tiles, shapes } of starts)
    for (const { label, rows } of shapes) {
      expect(parseCells(rows).filter(({ mark }) => mark !== '.' && !tiles[mark])).toEqual([]);
      expect(findings(planOf(drawn(rows))).refused, label).toBeUndefined();
    }
});

describe('the floor that is drawn', () => {
  it('is one box for the room of a new game, so that a frame is quick without a graphics card', () => {
    expect(joined(DEFAULT_PLAN.cells)).toEqual([{ x: 0, y: 0, width: 13, height: 13 }]);
  });

  it('covers every cell of a drawing once and nothing else', () => {
    const { cells } = planOf(drawn(['##.##', '##.##', '#####', '.....', '#.s.#', '.###.']));
    const covered = joined(cells).flatMap(({ x, y, width, height }) =>
      Array.from({ length: width * height }, (_, index) => ({
        x: x - (width - 1) / 2 + (index % width),
        y: y - (height - 1) / 2 + Math.floor(index / width),
      })),
    );
    const inOrder = (list: { x: number; y: number }[]) => list.map(({ x, y }) => `${x},${y}`).sort();
    expect(inOrder(covered)).toEqual(inOrder(cells));
  });
});
