import { expect, it } from 'vitest';
import type { Asset } from '../catalogue/api';
import { gameRigSource } from './game-rig';

it('offers only an in-game catalogue model as a game rig', () => {
  const rig = {
    kind: 'model',
    rights: { uses: ['in-game'] },
    previews: { source: '/api/catalog/assets/hero/media/source' },
  } as Asset;
  expect(gameRigSource(rig)).toBe('/api/catalog/assets/hero/media/source');
  expect(gameRigSource({ ...rig, rights: { uses: ['vision-input'], attribution: null } })).toBeUndefined();
  expect(gameRigSource({ ...rig, previews: { source: 'https://example.com/hero.glb' } })).toBeUndefined();
  expect(gameRigSource({ ...rig, sourceResources: [{ path: 'hero.bin', url: '/api/catalog/file' }] })).toBeUndefined();
});
