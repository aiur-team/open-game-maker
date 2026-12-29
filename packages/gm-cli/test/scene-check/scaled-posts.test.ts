import { expect, it } from 'vitest';

import { assemblyMap, IsoMap } from '@gm/sdk/iso';

import { isoPackFacts } from '../../src/scene-check/facts.js';
import { Grid, segments, terminals } from '../../src/scene-check/grid.js';
import { RUN } from '../../src/scene-check/model.js';
import { noOverlap, screenBox } from '../../src/scene-check/overlap.js';
import { readTiledScene } from '../../src/scene-check/read.js';
import { checkScene } from '../../src/scene-check/report.js';
import { connectedRuns, unmeasured } from '../../src/scene-check/runs.js';
import { adapter, ARCH, FENCE, fenceRing } from './adapter.js';
import { camera, pack, scene as fixtureScene, yard } from './fixture.js';

const facts = isoPackFacts('test-tiles', adapter)!;

it('recognizes assembled gate posts and checks their scaled alpha bounds', () => {
  const cells = Array.from({ length: 9 }, (_, i) => ({ x: 2 + (i % 3), y: 2 + Math.floor(i / 3) }));
  const placements = fenceRing(cells, { cell: { x: 3, y: 4 }, edge: 'yMax' });
  const scene = readTiledScene([{ json: assemblyMap(6, 6, placements) }], facts, {});
  const posts = scene.pieces.filter((piece) => piece.role === 'post');
  expect(posts).toHaveLength(2);
  expect(posts.map((piece) => piece.scale)).toEqual([0.4, 0.4]);
  expect([...terminals(scene.pieces)].sort()).toEqual(['3,5', '4,5']);
  expect([
    ...terminals(
      scene.pieces.map((piece) => (piece.role === 'fence' ? { ...piece, asset: 'unmeasured-fence' } : piece)),
    ),
  ]).toEqual([]);
  expect([
    ...terminals(scene.pieces.map((piece) => (piece.role === 'fence' ? { ...piece, elevation: 1 } : piece))),
  ]).toEqual([]);
  expect(connectedRuns(new Grid(scene)).filter((finding) => finding.id === 'connected-runs/open-end')).toEqual([]);
  expect(unmeasured(new Grid(scene)).filter((finding) => finding.id === 'facts/scaled-post')).toEqual([]);
  const raisedFence = assemblyMap(6, 6, placements);
  for (const tile of raisedFence.tilesets[0]!.tiles!) {
    if (
      tile.properties?.some((property) => property.name === 'asset' && String(property.value).includes(FENCE)) &&
      tile.properties.some((property) => property.name === 'rotation' && property.value === 0)
    )
      tile.properties.push({ name: 'elevation', value: 1 });
  }
  const raisedScene = readTiledScene([{ json: raisedFence }], facts, {});
  expect(connectedRuns(new Grid(raisedScene))).toContainEqual(
    expect.objectContaining({ id: 'connected-runs/open-end' }),
  );
  for (const layer of raisedFence.layers) {
    if (layer.name === 'wall') layer.name = 'roof';
    else if (layer.name.startsWith('wall#')) layer.name = layer.name.replace('wall#', 'roof#');
  }
  const roofFence = readTiledScene([{ json: raisedFence }], facts, {});
  expect(connectedRuns(new Grid(roofFence))).toContainEqual(expect.objectContaining({ id: 'connected-runs/open-end' }));
  const malformed = assemblyMap(6, 6, placements);
  for (const layer of malformed.layers) if (layer.name === 'wall') layer.name = 'wall#0';
  const malformedScene = readTiledScene([{ json: malformed }], facts, {});
  expect(malformedScene.notes).toContainEqual(
    expect.objectContaining({ id: 'facts/unsupported-layer', severity: 'high' }),
  );
  const malformedPost = assemblyMap(6, 6, placements);
  for (const layer of malformedPost.layers) if (layer.name === 'decor') layer.name = 'decor#0';
  const malformedPostScene = readTiledScene([{ json: malformedPost }], facts, {});
  expect(unmeasured(new Grid(malformedPostScene))).toContainEqual(expect.objectContaining({ id: 'facts/scaled-post' }));
  expect(malformedPostScene.notes).toContainEqual(
    expect.objectContaining({ id: 'facts/unsupported-layer', severity: 'high' }),
  );
  const scaled = screenBox(scene, posts[0]!)!;
  const full = screenBox(scene, { ...posts[0]!, scale: 1 })!;
  for (const [actual, expected] of scaled.map(
    (value, index) => [value, [-153.6, 184.8, -102, 236.4][index]!] as const,
  )) {
    expect(actual).toBeCloseTo(expected);
  }
  expect(scaled[2] - scaled[0]).toBeCloseTo((full[2] - full[0]) * 0.4);
  expect(scaled[3] - scaled[1]).toBeCloseTo((full[3] - full[1]) * 0.4);
  const bad = assemblyMap(6, 6, placements);
  const post = bad.tilesets[0]!.tiles!.find((tile) =>
    tile.properties?.some((p) => p.name === 'role' && p.value === 'post'),
  )!;
  post.properties!.find((p) => p.name === 'scale')!.value = 0;
  expect(readTiledScene([{ json: bad }], facts, {}).notes).toContainEqual(
    expect.objectContaining({ id: 'facts/unsupported-scale', severity: 'high' }),
  );
});

it.each([
  ['rotation', 90],
  ['scale', 0.5],
  ['elevation', 1],
] as const)('rejects a measured gate post with a different %s', (name, value) => {
  const cells = Array.from({ length: 9 }, (_, i) => ({ x: 2 + (i % 3), y: 2 + Math.floor(i / 3) }));
  const placements = fenceRing(cells, { cell: { x: 3, y: 4 }, edge: 'yMax' });
  const json = assemblyMap(6, 6, placements);
  const post = json.tilesets[0]!.tiles!.find((tile) =>
    tile.properties?.some((property) => property.name === 'role' && property.value === 'post'),
  )!;
  post.properties!.find((property) => property.name === name)!.value = value;
  const scene = readTiledScene([{ json }], facts, {});
  expect(scene.pieces.filter((piece) => piece.role === 'post').every((piece) => !piece.postSocket)).toBe(true);
  expect(connectedRuns(new Grid(scene))).toContainEqual(expect.objectContaining({ id: 'connected-runs/open-end' }));
  expect(unmeasured(new Grid(scene))).toContainEqual(expect.objectContaining({ id: 'facts/scaled-post' }));
});

it('accepts a unit-scaled floor and reports an unsupported floor scale without aborting', () => {
  const json = assemblyMap(1, 1, [
    { cell: { x: 0, y: 0 }, layer: 'floor', asset: 'grass', facing: 'E', solid: false, scale: 1 },
  ]);
  expect(readTiledScene([{ json }], facts, {}).notes).toEqual([]);
  expect(new IsoMap(json).pieces('floor')[0]?.scale).toBe(1);
  json.tilesets[0]!.tiles![0]!.properties!.find((p) => p.name === 'scale')!.value = 0.4;
  expect(new IsoMap(json).pieces('floor')[0]?.scale).toBeUndefined();
  expect(readTiledScene([{ json }], facts, {}).notes).toContainEqual(
    expect.objectContaining({ id: 'facts/unsupported-scale', severity: 'high' }),
  );
});

it('reports draw-order offsets that the game renderer cannot load', () => {
  const json = assemblyMap(1, 1, [
    { cell: { x: 0, y: 0 }, layer: 'wall', asset: 'wall', facing: 'E', solid: true, depthOffset: 16 },
  ]);
  json.tilesets[0]!.tiles![0]!.properties!.find((property) => property.name === 'depthOffset')!.value = 'near';
  expect(() => new IsoMap(json)).toThrow('depthOffset');
  expect(readTiledScene([{ json }], facts, {}).notes).toContainEqual(
    expect.objectContaining({ id: 'facts/unsupported-depth-offset', severity: 'high' }),
  );
});

it('checks overlapping sprites that offsets put in the same draw-depth band', () => {
  const base = { layer: 'decor', asset: 'pack:bush', facing: 'E', solid: false } as const;
  const placements = [
    { ...base, cell: { x: 0, y: 0 }, depthOffset: 16 },
    { ...base, cell: { x: 1, y: 0 }, depthOffset: -16 },
  ];
  const scene = readTiledScene([{ json: assemblyMap(2, 1, placements) }], pack, {});
  expect(noOverlap(new Grid(scene))).toContainEqual(expect.objectContaining({ id: 'no-overlap/interpenetrate' }));
  const ordinary = readTiledScene(
    [
      {
        json: assemblyMap(
          2,
          1,
          placements.map((piece) => ({ ...piece, depthOffset: undefined })),
        ),
      },
    ],
    pack,
    {},
  );
  expect(noOverlap(new Grid(ordinary)).filter((finding) => finding.id === 'no-overlap/interpenetrate')).toEqual([]);
});

it('accounts for layer tie breakers when offsets align two sprites', () => {
  const placements = [
    {
      layer: 'wall' as const,
      asset: 'pack:bush',
      facing: 'E' as const,
      solid: true,
      role: 'wall',
      cell: { x: 0, y: 0 },
      depthOffset: 16.1,
    },
    {
      layer: 'decor' as const,
      asset: 'pack:bush',
      facing: 'E' as const,
      solid: false,
      cell: { x: 1, y: 0 },
      depthOffset: -16.2,
    },
  ];
  const scene = readTiledScene([{ json: assemblyMap(2, 1, placements) }], pack, {});
  expect(noOverlap(new Grid(scene))).toContainEqual(expect.objectContaining({ id: 'no-overlap/interpenetrate' }));
});

it('does not let a depth offset hide an overlap on the same diagonal', () => {
  const base = { layer: 'decor', asset: 'pack:bush', facing: 'E', solid: false } as const;
  const scene = readTiledScene(
    [
      {
        json: assemblyMap(2, 2, [
          { ...base, cell: { x: 0, y: 1 }, depthOffset: 1 },
          { ...base, cell: { x: 1, y: 0 } },
        ]),
      },
    ],
    pack,
    {},
  );
  expect(noOverlap(new Grid(scene))).toContainEqual(expect.objectContaining({ id: 'no-overlap/interpenetrate' }));
});

it('recognizes a doorway header as a measured opening', () => {
  const placements = [
    { cell: { x: 1, y: 1 }, layer: 'wall', asset: ARCH, facing: 'S', solid: false, role: 'opening' },
  ] as const;
  const scene = readTiledScene([{ json: assemblyMap(3, 3, placements) }], facts, {});
  expect(scene.pieces[0]).toMatchObject({ role: 'opening', edge: 'yMax' });
  expect(unmeasured(new Grid(scene)).filter((finding) => finding.id === 'facts/unmeasured-edge')).toEqual([]);
});

it('reports scaled structural edges as unchecked instead of declaring them connected', () => {
  const json = assemblyMap(1, 1, [
    { cell: { x: 0, y: 0 }, layer: 'wall', asset: FENCE, facing: 'E', solid: true, scale: 0.4 },
  ]);
  const scene = readTiledScene([{ json }], facts, {});
  expect(unmeasured(new Grid(scene))).toContainEqual(
    expect.objectContaining({ id: 'facts/scaled-edge', severity: 'high' }),
  );
});

it.each(['door', 'opening'] as const)('does not count a scaled %s as a full structural edge', (role) => {
  const json = assemblyMap(1, 1, [
    { cell: { x: 0, y: 0 }, layer: 'wall', asset: ARCH, facing: 'S', solid: false, scale: 0.4, role },
  ]);
  const scene = readTiledScene([{ json }], facts, {});
  expect(unmeasured(new Grid(scene))).toContainEqual(
    expect.objectContaining({ id: 'facts/scaled-edge', severity: 'high' }),
  );
  expect(segments(scene.pieces, RUN)).toEqual([]);
  expect(terminals(scene.pieces).size).toBe(0);
  const unscaled = { ...scene.pieces[0]!, scale: 1 };
  expect(terminals([unscaled]).size).toBeGreaterThan(0);
});

it('does not accept shrunken roof sprites as full-cell coverage', () => {
  const scene = fixtureScene(yard());
  for (const piece of scene.pieces) if (piece.role === 'roof') piece.scale = 0.4;
  const report = checkScene('scaled-roof', scene, { camera, minDensity: 1, allow: [] });
  expect(report.pass).toBe(false);
  expect(report.findings.map((finding) => finding.id)).toEqual(
    expect.arrayContaining(['facts/scaled-roof', 'coherent-buildings/roof-gap']),
  );
});

it('does not let uninspected shrunken posts terminate a fence', () => {
  const scene = fixtureScene(yard());
  for (const piece of scene.pieces) if (piece.role === 'post') piece.scale = 0.1;
  const report = checkScene('scaled-posts', scene, { camera, minDensity: 1, allow: [] });
  expect(report.pass).toBe(false);
  expect(report.findings.map((finding) => finding.id)).toEqual(
    expect.arrayContaining(['facts/scaled-post', 'connected-runs/open-end']),
  );
});
