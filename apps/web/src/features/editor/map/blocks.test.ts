import { expect, it } from 'vitest';

import type { EditorCategory, SceneDoc } from '@ogm/contracts/browser';

import { blocksOf, drawBlock, inDrawOrder } from './blocks';
import { packFor } from './pack';

const scene: SceneDoc = {
  ...{ schemaVersion: 1, game: 'game', scene: 'yard', packAdapter: 'models-3d', hd2d: {} },
  bounds: { width: 4, height: 4 },
  layers: { objects: { kind: 'objects', order: 0 } },
  objects: Object.fromEntries(
    ['shelf', 'ground', 'gate'].map((item, x) => [
      item,
      { asset: `item:${item}`, layer: 'objects', pose: { x: x === 2 ? 3 : 1, y: 1 }, props: { item } },
    ]),
  ),
};
const categories = [
  {
    ...{ id: 'yard', label: 'Yard', icon: 'bricks', canvas: 'scene' },
    subcategories: [
      {
        ...{ id: 'parts', label: 'Parts', kind: 'assets' },
        items: [
          { id: 'shelf', label: 'Shelf', block: { color: '#8a6a45', height: 1.5 } },
          { id: 'ground', label: 'Ground', block: { color: '#717b74', height: 0 } },
          { id: 'gate', label: 'Gate' },
        ],
      },
    ],
  },
] as unknown as EditorCategory[];

it('draws an item without an asset as its block, and names only the one without a look', () => {
  const pack = packFor(scene, {})!;
  const blocks = blocksOf(categories);
  const pieces = inDrawOrder(pack.draw(scene), blocks);
  expect(
    pieces.map(({ asset }) => asset),
    'the ground never covers what stands on it',
  ).toEqual(['item:ground', 'item:shelf', 'item:gate']);

  const drawn = pieces.map((piece) => {
    const names: string[] = [];
    const heights: number[] = [];
    const context = {
      ...{ beginPath() {}, closePath() {}, fill() {} },
      lineTo: (_: number, y: number) => void heights.push(y),
      fillText: (name: string) => void names.push(name),
    };
    drawBlock(context as unknown as CanvasRenderingContext2D, pack, scene, piece, blocks);
    return { names, tall: Math.max(...heights) - Math.min(...heights) };
  });
  expect(drawn.map(({ names }) => names)).toEqual([[], [], ['Gate']]);
  expect(drawn[1]!.tall).toBeGreaterThan(drawn[0]!.tall);
});
