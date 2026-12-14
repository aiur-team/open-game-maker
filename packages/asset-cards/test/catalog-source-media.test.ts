import { expect, it } from 'vitest';
import { sourceMedia } from '../src/catalog-source-media.js';

it('exposes only declared glTF sibling resources for in-game assets', () => {
  const source = 'packs/example/v1/extracted/models/hero.gltf';
  const files = [
    { path: 'models/hero.gltf' },
    { path: 'models/hero.bin' },
    { path: 'models/textures/skin.png' },
    { path: '../outside.png' },
    { path: 'other/private.bin' },
  ];
  const result = sourceMedia('t1:example/hero@v1', source, files, ['in-game']);
  expect(result.resources.map((entry) => entry.path)).toEqual(['hero.bin', 'textures/skin.png']);
  expect(result.paths).toEqual([
    'packs/example/v1/extracted/models/hero.bin',
    'packs/example/v1/extracted/models/textures/skin.png',
  ]);
  expect(sourceMedia('id', source, files, ['vision-input']).resources).toEqual([]);
});
