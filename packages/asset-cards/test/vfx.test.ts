import { expect, it } from 'vitest';

import { browserPackAliases, catalogBrowserPath } from '../src/catalog-browser.js';
import { searchCatalogPage, type CatalogAsset, type CatalogIndex } from '../src/catalog.js';

const asset = (pack: string, file: string, title: string, fields: Partial<CatalogAsset> = {}) =>
  ({
    id: `t1:${pack}/${file}@1`,
    title,
    kind: 'sprite',
    type: 'fx',
    style: 'pixel-art',
    pack: { id: pack, title: pack },
    previews: {},
    rights: { uses: ['in-game'], attribution: '' },
    license: 'CC0-1.0',
    tags: [],
    usedIn: [],
    clips: [],
    ...fields,
  }) as unknown as CatalogAsset;
const ids = (item: CatalogAsset) => catalogBrowserPath(item).map(({ id }) => id);
const page = (assets: CatalogAsset[], path: string[], mode: 'categories' | 'results') =>
  searchCatalogPage(
    {
      assets,
      packs: [],
      catalogPackCount: 0,
      recovered: new Map(),
      toolRecoveryInputs: [],
      collectionStyles: new Map(),
      uncardedRoots: [],
      generation: 'vfx',
    } satisfies CatalogIndex,
    { browse: { path, mode } },
    10,
  );

const boom = asset('nerijs-pvfx-foundry', 'explosions-big-explosion', 'explosions big explosion');
const flash = asset('kenney-explosion-pack', 'regular-explosion01', 'regularExplosion01', { style: 'flat-cartoon' });
const slash = asset('pixelboy-ninja-adventure', 'fx-attack-circularslash', 'Attack CircularSlash');
const ninja = asset('pixelboy-ninja-adventure', 'character-ninjafire-attack', 'NinjaFire Attack');

it('files effects by what they do, then by look, whatever kind their card has', () => {
  expect(ids(boom)).toEqual(['vfx', 'explosions', 'pixel', 'nerijs-pvfx-foundry']);
  expect(ids(flash)).toEqual(['vfx', 'explosions', 'flat2d', 'kenney-explosion-pack']);
  expect(ids(slash)).toEqual(['vfx', 'impacts', 'pixel', 'pixelboy-ninja-adventure']);
  const shard = { kind: 'model', type: undefined, style: 'detailed-low-poly' } as const;
  expect(ids(asset('synty-polygon-particle-fx', 'file-1', 'FX Shard Rock 02', shard))).toEqual([
    'vfx',
    'impacts',
    '3d',
    'synty-polygon-particle-fx',
  ]);
});

it('leaves what only sounds like an effect where it was', () => {
  expect(ids(ninja)[0]).toBe('visual');
  expect(ids(asset('kenney-input-prompts', 'keyboard-slash-back', 'keyboard slash back'))[0]).toBe('visual');
  expect(ids(asset('synty-polygon-particle-fx', 'file-2', 'SM Gen Env Road Small 01', { kind: 'model' }))[0]).toBe(
    'visual',
  );
  expect(ids(asset('humble-audio-magic-sound-effects', 'fire', 'Fire', { kind: 'sfx' }))[0]).toBe('audio');
});

it('keeps effect libraries apart from the other tools', () => {
  const tool = (file: string) => ids(asset('ogm-tools', file, file, { kind: 'tool', type: 'library' }));
  expect(tool('aura-clash-ui')).toEqual(['vfx', 'libraries']);
  expect(tool('capsule-club-ui')).toEqual(['tools', 'ogm-tools']);
});

it('gives an effect one home and still opens the page it was saved on', () => {
  const all = [boom, flash, slash, ninja];
  expect(page(all, [], 'categories').browser?.categories.map(({ id, count }) => [id, count])).toEqual([
    ['visual', 1],
    ['vfx', 3],
  ]);
  const opens = (...path: string[]) => page(all, path, 'results').assets.map(({ title }) => title);
  expect(opens('visual')).toEqual(['NinjaFire Attack']);
  expect(opens('visual', 'pixel', 'nerijs-pvfx-foundry')).toEqual([boom.title]);
  expect(opens('visual', 'flat2d', 'kenney-explosion-effects')).toEqual([flash.title]);
  expect(opens('visual', 'flat2d', 'kenney-explosion-pack')).toEqual([flash.title]);
  expect(browserPackAliases(slash, catalogBrowserPath(slash))).toEqual([]);
});
