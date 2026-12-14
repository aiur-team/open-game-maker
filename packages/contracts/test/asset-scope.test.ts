import { expect, it } from 'vitest';

import {
  AssetScope,
  EMPTY_ASSET_SCOPE,
  assetScopeMatcher,
  resolveAssetScope,
  scopeHasWholePack,
  serializeAssetScope,
  type AssetScopePack,
} from '../src/asset-scope.js';

const packs: AssetScopePack[] = [
  { id: 'kenney-mini-dungeon', artist: 'kenney', styles: ['kenney-lowpoly-3d'], subpacks: [] },
  { id: 'kenney-castle-kit', artist: 'kenney', styles: ['kenney-lowpoly-3d'], subpacks: ['kenney-castle-kit/walls'] },
  { id: 'kenney-tiny-dungeon', artist: 'kenney', styles: ['kenney-tiny'], subpacks: [] },
  { id: 'kaykit-dungeon-pack', artist: 'kaykit', styles: ['kaykit'], subpacks: [] },
];
const scope = (include: Partial<AssetScope['include']>, exclude: Partial<AssetScope['exclude']> = {}): AssetScope => ({
  version: 1,
  include: { ...EMPTY_ASSET_SCOPE.include, ...include },
  exclude: { ...EMPTY_ASSET_SCOPE.exclude, ...exclude },
});

it('admits every pack when nothing is included', () => {
  expect(resolveAssetScope(EMPTY_ASSET_SCOPE, packs).packs).toHaveLength(4);
});

it('narrows by artist and style together, adds listed packs, and lets excludes win', () => {
  expect(resolveAssetScope(scope({ artists: ['kenney'], styles: ['kenney-lowpoly-3d'] }), packs).packs).toEqual([
    'kenney-castle-kit',
    'kenney-mini-dungeon',
  ]);
  expect(resolveAssetScope(scope({ artists: ['kenney'], packs: ['kaykit-dungeon-pack'] }), packs).packs).toEqual([
    'kaykit-dungeon-pack',
    'kenney-castle-kit',
    'kenney-mini-dungeon',
    'kenney-tiny-dungeon',
  ]);
  expect(
    resolveAssetScope(scope({ artists: ['kenney'] }, { styles: ['kenney-tiny'], packs: ['kenney-castle-kit'] }), packs)
      .packs,
  ).toEqual(['kenney-mini-dungeon']);
});

it('matches asset ids by pack and sub-pack', () => {
  const partial = resolveAssetScope(scope({ subpacks: ['kenney-castle-kit/walls'] }), packs);
  expect(partial).toEqual({ packs: ['kenney-castle-kit'], only: ['kenney-castle-kit/walls'], excluded: [] });
  expect(scopeHasWholePack(partial, 'kenney-castle-kit')).toBe(false);
  const inPartial = assetScopeMatcher(partial);
  expect(inPartial('t1:kenney-castle-kit/walls/wall-a')).toBe(true);
  expect(inPartial('t1:kenney-castle-kit/walls@v2')).toBe(true);
  expect(inPartial('t1:kenney-castle-kit/towers/tower')).toBe(false);
  expect(inPartial('t1:kenney-castle-kit/walls-extra/wall')).toBe(false);
  const dropped = resolveAssetScope(scope({ artists: ['kenney'] }, { subpacks: ['kenney-castle-kit/walls'] }), packs);
  const inDropped = assetScopeMatcher(dropped);
  expect(inDropped('t1:kenney-castle-kit/walls/wall-a')).toBe(false);
  expect(inDropped('t1:kenney-castle-kit/towers/tower')).toBe(true);
  expect(inDropped('t1:kaykit-dungeon-pack/wall')).toBe(false);
  expect(scopeHasWholePack(dropped, 'kenney-mini-dungeon')).toBe(true);
});

it('rejects repeated or malformed ids and serializes in a stable order', () => {
  expect(() => AssetScope.parse(scope({ artists: ['kenney', 'kenney'] }))).toThrow();
  expect(() => AssetScope.parse(scope({ subpacks: ['kenney-castle-kit'] }))).toThrow();
  expect(() => AssetScope.parse(scope({ artists: ['Kenney'] }))).toThrow();
  expect(JSON.parse(serializeAssetScope(scope({ packs: ['b', 'a'] }))).include.packs).toEqual(['a', 'b']);
});
