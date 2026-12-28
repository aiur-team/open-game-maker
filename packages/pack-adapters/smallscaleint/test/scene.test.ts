import { assemblyMap, sceneToIsoMap as anyPackToMap } from '@gm/sdk/iso';
import { expect, it } from 'vitest';

import { isoMapToScene, sceneToIsoMap, smallScaleIntSceneAdapter } from '../src/scene.js';

it('reads and writes scenes under the id that saved scenes of this pack carry', () => {
  const map = assemblyMap(2, 1, [
    { cell: { x: 1, y: 0 }, layer: 'wall', asset: 'wall-a1', facing: 'N', solid: true, scale: 0.4 },
  ]);
  const doc = isoMapToScene(map, { game: 'g', scene: 's' });
  expect(doc.packAdapter).toBe('smallscaleint');
  expect(isoMapToScene(sceneToIsoMap(doc), { game: 'g', scene: 's' })).toEqual(doc);
  expect(() => sceneToIsoMap({ ...doc, packAdapter: 'other' })).toThrow('pack adapter is other');
  expect(() => anyPackToMap(doc, 'other')).toThrow('pack adapter is smallscaleint');

  const adapter = smallScaleIntSceneAdapter();
  expect(adapter.id).toBe('smallscaleint');
  expect(adapter.emptyScene('g', 's', { width: 1, height: 1 }).packAdapter).toBe('smallscaleint');
});
