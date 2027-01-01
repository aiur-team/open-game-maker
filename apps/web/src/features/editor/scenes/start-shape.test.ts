import { expect, it } from 'vitest';

import type { SceneDoc } from '@ogm/contracts/browser';

import { packFor, type Sprites } from '../map/pack';
import { withShape } from './start-shape';

const blank: SceneDoc = {
  ...{ schemaVersion: 1, game: 'game', scene: 'scene-1', packAdapter: 'models-3d', hd2d: {} },
  ...{ bounds: { width: 16, height: 16 }, layers: {}, objects: {} },
} as SceneDoc;
const sprite = { facings: {}, model: { url: '/m.glb' } } as never;
const sprites: Sprites = { 't3:p/floor': sprite, 't3:p/asphalt': sprite, 't3:p/kerb': sprite };
const pack = packFor(blank, sprites)!;
const pieces = (doc: SceneDoc) =>
  Object.values(doc.objects)
    .map(({ asset, pose: { x, y }, props }) => `${asset.slice(5)} ${x},${y} ${String(props?.item)}`)
    .sort();

it('lays a room down in the middle, each piece as the item it is', () => {
  const rows = ['.###.', '.###.', '#####', '#####'];
  const drawn = withShape(blank, pack, sprites, rows, { '#': { item: 'floor', asset: 't3:p/floor' } });
  expect(pieces(drawn)).toHaveLength(16);
  expect(pieces(drawn)).toContain('floor 6,6 floor');
  expect(pieces(drawn)).toContain('floor 5,9 floor');
  expect(pieces(drawn)).not.toContain('floor 5,6 floor');
});

it('lays down a bend of a track made of two items', () => {
  const tiles = { '#': { item: 'asphalt', asset: 't3:p/asphalt' }, k: { item: 'kerb', asset: 't3:p/kerb' } };
  expect(pieces(withShape(blank, pack, sprites, ['k##', 'k#.'], tiles))).toEqual([
    'asphalt 7,7 asphalt',
    'asphalt 7,8 asphalt',
    'asphalt 8,7 asphalt',
    'kerb 6,7 kerb',
    'kerb 6,8 kerb',
  ]);
});

it('is the same scene when nothing of the shape can be drawn', () => {
  expect(withShape(blank, pack, {}, ['##'], { '#': { item: 'floor', asset: 't3:p/floor' } })).toBe(blank);
});
