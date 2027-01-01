import { describe, expect, it } from 'vitest';
import type { SceneDoc, ScenePackAdapter } from '@ogm/contracts/browser';
import { commitScene } from '@ogm/design-log';
import { duplicate, erase, move, paint, put, rotate } from './edit';

const adapter: ScenePackAdapter = {
  id: 'models-3d',
  facings: () => [],
  placement: () => 'cell',
  snap: ({ x, y }) => ({ x: Math.round(x), y: Math.round(y) }),
  brushes: () => [],
};

describe('3D scene objects', () => {
  it('places, moves, turns, copies and deletes a model without losing its identity', () => {
    const initial: SceneDoc = {
      schemaVersion: 1,
      game: 'game',
      scene: 'room',
      packAdapter: 'models-3d',
      bounds: { width: 4, height: 4 },
      layers: { objects: { kind: 'objects', order: 1 } },
      objects: {},
      hd2d: {},
    };
    const placed = paint(initial, adapter, 'objects', { x: 1, y: 1 }, 't1:kenney/wall');
    const id = Object.keys(placed.objects)[0]!;
    const ref = { layer: 'objects', cell: '1,1', objectId: id };
    expect(placed.objects[id]).toMatchObject({ asset: 't1:kenney/wall', pose: { x: 1, y: 1 } });
    const turned = rotate(placed, adapter, ref);
    expect(turned.objects[id]?.rotation).toBe(90);
    const moved = move(turned, adapter, ref, { x: 2, y: 1 });
    expect(moved.objects[id]?.pose).toMatchObject({ x: 2, y: 1 });
    const copy = duplicate(moved, adapter, { ...ref, cell: '2,1' });
    expect(Object.keys(copy.doc.objects)).toHaveLength(2);
    expect(copy.ref?.objectId).not.toBe(id);
    expect(Object.keys(erase(copy.doc, adapter, copy.ref!).objects)).toEqual([id]);
    expect(initial.objects).toEqual({});
  });
  it('copies a fractional model pose to a free snapped cell', () => {
    const doc: SceneDoc = {
      schemaVersion: 1,
      game: 'game',
      scene: 'room',
      packAdapter: 'models-3d',
      bounds: { width: 4, height: 4 },
      layers: { objects: { kind: 'objects', order: 1 } },
      objects: {
        original: { asset: 'wall', layer: 'objects', pose: { x: 1.25, y: 1.25 } },
        occupied: { asset: 'wall', layer: 'objects', pose: { x: 0, y: 0 } },
      },
      hd2d: {},
    };
    const copy = duplicate(doc, adapter, { layer: 'objects', cell: '1.25,1.25', objectId: 'original' });
    const pose = copy.doc.objects[copy.ref!.objectId!]!.pose;
    expect(pose).not.toEqual({ x: 0, y: 0 });
    expect(copy.ref!.cell).toBe(`${pose.x},${pose.y}`);
  });
  it('keeps independent models saved by two editors from the same revision', () => {
    const doc: SceneDoc = {
      schemaVersion: 1,
      game: 'game',
      scene: 'room',
      packAdapter: 'models-3d',
      bounds: { width: 4, height: 4 },
      layers: { objects: { kind: 'objects', order: 1 } },
      objects: {},
      hd2d: {},
    };
    const left = paint(doc, adapter, 'objects', { x: 1, y: 1 }, 'wall');
    const right = paint(doc, adapter, 'objects', { x: 2, y: 2 }, 'wall');
    const first = commitScene({
      head: { rev: 0, doc },
      log: [],
      doc: left,
      baseRev: 0,
      author: 'kevin',
      source: 'editor',
      label: '',
      now: new Date(),
    });
    expect(first.ok && first.revision).toBeTruthy();
    if (!first.ok || !first.revision) throw new Error('first save failed');
    const second = commitScene({
      head: first.head,
      log: [first.revision],
      doc: right,
      baseRev: 0,
      author: 'kevin',
      source: 'editor',
      label: '',
      now: new Date(),
    });
    expect(second.ok).toBe(true);
    if (!second.ok) throw new Error('second save failed');
    expect(Object.values(second.head.doc.objects).map(({ pose }) => pose)).toEqual(
      expect.arrayContaining([
        { x: 1, y: 1 },
        { x: 2, y: 2 },
      ]),
    );
  });
});

it('puts a model in a scene without a layer for it, and finds the one that is there already', () => {
  const doc: SceneDoc = {
    ...{ schemaVersion: 1, game: 'game', scene: 'room', packAdapter: 'models-3d', bounds: { width: 4, height: 4 } },
    ...{ layers: {}, objects: {}, hd2d: {} },
  };
  const pack = { adapter, layerFor: () => 'objects' };
  const wall = put(doc, pack, { x: 1, y: 2 }, 'wall')!;
  const [id] = Object.keys(wall.doc.objects);
  expect(wall.ref).toEqual({ layer: 'objects', cell: '1,2', objectId: id });
  expect(wall.doc.layers).toEqual({ objects: { kind: 'objects', order: 0 } });
  const again = put(wall.doc, pack, { x: 1, y: 2 }, 'wall')!;
  expect(again.doc).toBe(wall.doc);
  expect(again.ref).toEqual(wall.ref);
  expect(Object.keys(put(wall.doc, pack, { x: 1, y: 2 }, 'torch')!.doc.objects)).toHaveLength(2);
  expect(put(doc, pack, { x: 4, y: 0 }, 'wall')).toBeUndefined();
});

it('copies what stands on a floor to another cell of it, and not onto its like', () => {
  const at = (asset: string, x: number) => ({ asset, layer: 'objects', pose: { x, y: 0 } });
  const doc: SceneDoc = {
    ...{ schemaVersion: 1, game: 'game', scene: 'room', packAdapter: 'models-3d', hd2d: {} },
    bounds: { width: 3, height: 1 },
    layers: { objects: { kind: 'objects', order: 1 } },
    objects: { a: at('floor', 0), b: at('floor', 1), c: at('floor', 2), one: at('wall', 0), two: at('wall', 1) },
  };
  const wall = duplicate(doc, adapter, { layer: 'objects', cell: '0,0', objectId: 'one' });
  expect(wall.ref?.cell).toBe('2,0');
  expect(duplicate(wall.doc, adapter, { layer: 'objects', cell: '0,0', objectId: 'one' }).ref).toBeUndefined();
});
