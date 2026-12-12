import { describe, expect, it } from 'vitest';
import { SCENE_MODEL_PACK_ADAPTER, type SceneDoc } from '@ogm/contracts/browser';
import { packFor } from './pack';

describe('3D map pack', () => {
  it('projects model objects, honours layers, and picks their rotated previews', () => {
    const doc: SceneDoc = {
      schemaVersion: 1,
      game: 'game',
      scene: 'room',
      packAdapter: SCENE_MODEL_PACK_ADAPTER,
      bounds: { width: 4, height: 4 },
      layers: { objects: { kind: 'objects', order: 1 }, hidden: { kind: 'objects', order: 2, visible: false } },
      objects: {
        wall: { asset: 'wall', layer: 'objects', pose: { x: 1, y: 2 }, rotation: 45 },
        chest: { asset: 'chest', layer: 'hidden', pose: { x: 2, y: 2 } },
      },
      hd2d: {},
    };
    const pack = packFor(doc, { wall: { facings: {}, model: '/wall.glb' } })!;
    const [piece] = pack.draw(doc);
    expect(piece).toMatchObject({ unit: 'object:wall', asset: 'wall', rotation: 45, cell: '1,2' });
    expect(pack.cellAt(doc, piece!.center)).toEqual({ x: 1, y: 2 });
    expect(pack.adapter.snap({ x: 1.2, y: 1.7 }, 'cell')).toEqual({ x: 1, y: 2 });
  });
  it('fits and picks objects outside the origin when bounds are absent', () => {
    const doc: SceneDoc = {
      schemaVersion: 1,
      game: 'game',
      scene: 'room',
      packAdapter: SCENE_MODEL_PACK_ADAPTER,
      layers: { objects: { kind: 'objects', order: 0 } },
      objects: { wall: { asset: 'wall', layer: 'objects', pose: { x: -5, y: 28 } } },
      hd2d: {},
    };
    const pack = packFor(doc, {})!;
    const [piece] = pack.draw(doc);
    expect(pack.cellAt(doc, piece!.center)).toEqual({ x: -5, y: 28 });
    const box = pack.extent(doc);
    expect(piece!.center.x).toBeGreaterThan(box.left);
    expect(piece!.center.y).toBeGreaterThan(box.top);
    expect(piece!.center.x).toBeLessThan(box.left + box.width);
    expect(piece!.center.y).toBeLessThan(box.top + box.height);
  });

  it('chooses a visible paint layer or leaves room for a new one', () => {
    const doc: SceneDoc = {
      schemaVersion: 1,
      game: 'game',
      scene: 'room',
      packAdapter: SCENE_MODEL_PACK_ADAPTER,
      layers: {
        objects: { kind: 'objects', order: 0, visible: false },
        details: { kind: 'objects', order: 1 },
      },
      objects: {},
      hd2d: {},
    };
    expect(packFor(doc, {})?.layerFor('wall')).toBe('details');

    delete doc.layers.details;
    expect(packFor(doc, {})?.layerFor('wall')).toBe('objects-2');
  });
});
