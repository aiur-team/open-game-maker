import { expect, it } from 'vitest';
import type { SceneDoc } from '@ogm/contracts/browser';

import { drawGround } from './ground';
import { modelPack } from './model-pack';

const room = (width: number, height: number) =>
  ({
    ...{ schemaVersion: 1, game: 'game', scene: 'room', packAdapter: 'models-3d', bounds: { width, height } },
    ...{ layers: { objects: { kind: 'objects', order: 0 } }, objects: {}, hd2d: {} },
  }) as SceneDoc;

/** The middle of each dot, in pixels of the map, and how large they are on the screen. */
function draw(doc: SceneDoc, scale: number) {
  const dots: { x: number; y: number }[] = [];
  const sizes = new Set<string>();
  const context = {
    fillRect(x: number, y: number, width: number, height: number) {
      dots.push({ x: x + width / 2, y: y + height / 2 });
      sizes.add(`${(width * scale).toFixed(2)} by ${(height * scale).toFixed(2)}`);
    },
  } as unknown as CanvasRenderingContext2D;
  drawGround(context, modelPack(doc), doc, scale, 'white');
  return { dots, sizes: [...sizes] };
}

it('has a dot at every corner of a cell, as large on the screen however far the map is', () => {
  const doc = room(4, 2);
  const near = draw(doc, 1);
  expect(near.dots).toHaveLength(5 * 3);
  const { x, y } = modelPack(doc).cellCenter(doc, { x: 1, y: 1 });
  for (const corner of [
    { x, y: y - 32 },
    { x: x + 64, y },
    { x, y: y + 32 },
    { x: x - 64, y },
  ])
    expect(near.dots).toContainEqual(corner);
  expect(near.sizes).toEqual(['1.50 by 2.00']);
  expect(draw(doc, 0.5)).toEqual(near);
});

it('has fewer dots on a large map seen from far away, and none on one without an edge', () => {
  /* Its cells are under four pixels there, so every fourth corner has one. */
  expect(draw(room(200, 200), 0.05).dots).toHaveLength(51 * 51);
  expect(draw({ ...room(4, 4), bounds: undefined }, 1).dots).toEqual([]);
});
