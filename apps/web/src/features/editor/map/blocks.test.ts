import { expect, it } from 'vitest';

import { editorItems, type EditorCategory, type SceneDoc } from '@ogm/contracts/browser';

import { itemAttachment, type Item } from '../place/cards';
import { blocksOf, withBlocks } from './blocks';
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
  const pack = withBlocks(packFor(scene, {})!, blocksOf(categories));
  const pieces = pack.draw(scene);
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
    pack.drawPlain!(context as unknown as CanvasRenderingContext2D, scene, piece, (name) => name);
    return { names, tall: Math.max(...heights) - Math.min(...heights) };
  });
  expect(drawn.map(({ names }) => names)).toEqual([[], [], ['Gate']]);
  expect(drawn[1]!.tall).toBeGreaterThan(drawn[0]!.tall);
});

it('pictures each block on its card, so that two cards are told apart without reading them', () => {
  const [shelf, ground, gate] = categories
    .flatMap(editorItems)
    .map((item: Item) => itemAttachment('yard', 'parts', item, {}).image);
  expect(shelf).toMatch(/^data:image\/svg/u);
  expect(ground).toMatch(/^data:image\/svg/u);
  expect(shelf).not.toBe(ground);
  const aside = itemAttachment('yard', 'parts', editorItems(categories[0]!)[0]!, {}, true).image;
  expect(aside, 'from the side as its map draws it').not.toBe(shelf);
  expect(gate, 'the icon of its chip stands in').toBeUndefined();
});
