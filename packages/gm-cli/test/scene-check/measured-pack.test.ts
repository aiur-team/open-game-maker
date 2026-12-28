import { readFileSync } from 'node:fs';

import { assemblyMap, type AssemblyPlacement } from '@gm/sdk/iso';
import { expect, it } from 'vitest';

import { isoPackFacts } from '../../src/scene-check/facts.js';
import { Grid, segments, terminals } from '../../src/scene-check/grid.js';
import { RUN } from '../../src/scene-check/model.js';
import { screenBox } from '../../src/scene-check/overlap.js';
import { readTiledScene } from '../../src/scene-check/read.js';
import { connectedRuns, unmeasured } from '../../src/scene-check/runs.js';

/* Real measurements: a fence's alpha bounds differ in every facing, which the made-up pack's do not. */
const measured = JSON.parse(
  readFileSync(new URL('../fixtures/scene-check/measured-pack.json', import.meta.url), 'utf8'),
) as {
  adapter: Record<string, unknown>;
  cards: Record<string, unknown>;
  gate: AssemblyPlacement[];
  house: AssemblyPlacement[];
};
const facts = isoPackFacts('measured', {
  ...measured.adapter,
  structuralCardFacts: (id: string) => measured.cards[id],
})!;
const read = (width: number, height: number, placements: readonly AssemblyPlacement[]) =>
  readTiledScene([{ json: assemblyMap(width, height, placements) }], facts, {});

it('finds a fence with a measured gate closed, and places its scaled posts by their own bounds', () => {
  const scene = read(6, 6, measured.gate);
  const posts = scene.pieces.filter((piece) => piece.role === 'post');
  expect(posts.map((piece) => piece.scale)).toEqual([0.4, 0.4]);
  expect([...terminals(scene.pieces)].sort()).toEqual(['3,5', '4,5']);
  expect(connectedRuns(new Grid(scene)).filter(({ id }) => id === 'connected-runs/open-end')).toEqual([]);
  expect(unmeasured(new Grid(scene)).filter(({ id }) => id === 'facts/scaled-post')).toEqual([]);
  for (const [index, side] of [-151.6, 144.4, -109.2, 235.6].entries())
    expect(screenBox(scene, posts[0]!)![index]).toBeCloseTo(side);
  const widths = (['E', 'N', 'S', 'W'] as const).map((facing) => {
    const box = screenBox(
      scene,
      scene.pieces.find((piece) => piece.role === 'fence' && piece.facing === facing)!,
    )!;
    return box[2] - box[0];
  });
  expect(widths).toEqual([82, 81, 80, 82]);
});

it('knows every edge of a measured house, its doorway included', () => {
  const scene = read(3, 3, measured.house);
  expect(scene.pieces.find((piece) => piece.asset.includes('wall-c6'))).toMatchObject({
    role: 'opening',
    edge: 'yMax',
  });
  expect(unmeasured(new Grid(scene)).filter(({ id }) => id === 'facts/unmeasured-edge')).toEqual([]);
});

it('does not count a scaled arch as a full edge', () => {
  const arch = { cell: { x: 0, y: 0 }, layer: 'wall', asset: 'pack:wall-f6@1', facing: 'S', solid: false } as const;
  const scene = read(1, 1, [{ ...arch, scale: 0.4, role: 'opening' }]);
  expect(unmeasured(new Grid(scene))).toContainEqual(expect.objectContaining({ id: 'facts/scaled-edge' }));
  expect(segments(scene.pieces, RUN)).toEqual([]);
  expect(terminals([{ ...scene.pieces[0]!, scale: 1 }]).size).toBeGreaterThan(0);
});
