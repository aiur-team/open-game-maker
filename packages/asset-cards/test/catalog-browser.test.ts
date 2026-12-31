import { expect, it } from 'vitest';

import { browserMatches, catalogBrowserPath } from '../src/catalog-browser.js';
import { catalogBrowserAggregate } from '../src/catalog-browser-aggregate.js';
import { rememberRecoveredTaxonomy } from '../src/catalog-taxonomy.js';
import { searchCatalogPage, type CatalogAsset, type CatalogIndex } from '../src/catalog.js';
import { loadFamilies } from '../src/families.js';

const model = (pack: string, fields: Partial<CatalogAsset> = {}) =>
  ({
    id: pack,
    title: pack,
    kind: 'model',
    type: 'monster',
    style: 'isometric-2d',
    pack: { id: pack, title: pack },
    ...fields,
  }) as CatalogAsset;

it('groups SSI sub-packs and custom assets under Pixel art, and facets flat isometric art', () => {
  const monster = model('smallscaleint-2d-hd-undead-pack-1', { kind: 'sprite' });
  const extra = model('dusk-helm-generated', { style: 'pixel-art', type: 'item' });
  expect(catalogBrowserPath(monster).map(({ id }) => id)).toEqual(['visual', 'pixel', 'smallscaleint', 'monsters']);
  expect(catalogBrowserPath(extra, 'smallscaleint').map(({ id }) => id)).toEqual([
    'visual',
    'pixel',
    'smallscaleint',
    'items',
  ]);
  expect(browserMatches(monster, { path: ['visual', 'pixel', 'smallscaleint'], view: 'iso' })).toBe(true);
  expect(browserMatches(monster, { path: ['visual', 'pixel', 'smallscaleint'], view: 'side' })).toBe(false);
  const model3d = model('smallscaleint-2d-hd-undead-pack-1', { povFit: ['topdown'] });
  expect(browserMatches(model3d, { path: ['visual', 'pixel', 'smallscaleint'], view: 'topdown' })).toBe(false);
  const orc = model('smallscaleint-2d-desert-fantasy-tileset', { kind: 'tile', type: 'tile' });
  rememberRecoveredTaxonomy(orc, { subkind: 'character', subjects: ['orc'] });
  expect(catalogBrowserPath(orc).at(-1)?.id).toBe('monsters');
});

it('says that our own assets are in a category without counting them as a pack', () => {
  const browser = catalogBrowserAggregate({ path: ['visual', 'pixel'], mode: 'categories' });
  for (const pack of ['smallscaleint-2d-hd-undead-pack-1', 'smallscaleint-2d-desert-fantasy-tileset'])
    browser.add(model(pack, { kind: 'sprite' }), 1, []);
  expect(browser.result().categories).toMatchObject([{ id: 'smallscaleint', packs: 2 }]);
  expect(browser.result().categories[0]).not.toHaveProperty('ours');
  const own = model('smallscaleint-generated', { kind: 'sprite' });
  browser.add(
    own,
    1,
    [],
    [
      { id: 'visual', label: 'Visual' },
      { id: 'pixel', label: 'Pixel art' },
      { id: 'smallscaleint', label: 'SSI (SmallScaleInt)' },
    ],
  );
  expect(browser.result().categories).toMatchObject([{ id: 'smallscaleint', count: 3, packs: 2, ours: true }]);
});

it('puts bundled animations in the same style family as its models', () => {
  const rig = model('kaykit-adventurers', { style: 'chunky-low-poly', type: 'character' });
  const movement = model('kaykit-character-animations', {
    kind: 'animation',
    style: 'chunky-low-poly',
    type: 'movement',
  });
  expect(catalogBrowserPath(rig).map(({ id }) => id)).toEqual(['visual', 'lowpoly', 'kaykit', 'characters']);
  expect(catalogBrowserPath(movement).map(({ id }) => id)).toEqual(['animation', 'lowpoly', 'kaykit', 'movement']);
});

it('files every Stylized 3D set a new game can start from under HD, where New Game opens it', () => {
  const offered = loadFamilies()
    .find(({ id }) => id === 'stylized-3d')!
    .sets.filter((set) => set.creation_choice !== false);
  expect(offered.length).toBeGreaterThan(0);
  for (const set of offered)
    for (const { id } of set.packs)
      expect(
        catalogBrowserPath(model(id, { style: 'stylized-3d' }))
          .map((node) => node.id)
          .slice(0, 3),
      ).toEqual(['visual', 'hd', set.id]);
});

it('keeps saved pack breadcrumbs scoped to that pack after it joins a style set', () => {
  const base = 'kenney-platformer-assets-base';
  const expansion = 'kenney-platformer-assets-candy';
  const nb3 = 'nb3-pixel-character-craft';
  const quaternius = 'quaternius-universal-animation-library';
  const asset = (
    id: string,
    pack: string,
    kind: CatalogAsset['kind'],
    type: string,
    style: CatalogAsset['style'] = 'flat-cartoon',
  ): CatalogAsset =>
    model(pack, {
      id,
      kind,
      type,
      style,
      previews: {},
      rights: { uses: ['in-game'], attribution: '' },
      license: 'CC0-1.0',
      tags: [],
      usedIn: [],
      clips: [],
    });
  const index: CatalogIndex = {
    assets: [
      asset('base-tile', base, 'tile', 'terrain'),
      asset('base-hero', base, 'sprite', 'character'),
      asset('expansion-tile', expansion, 'tile', 'terrain'),
      asset('nb3-hero', nb3, 'sprite', 'character', 'pixel-art'),
      asset('ual-walk', quaternius, 'animation', 'movement', 'detailed-low-poly'),
      asset('ual-attack', quaternius, 'animation', 'combat', 'detailed-low-poly'),
      asset('ual2-walk', `${quaternius}-2`, 'animation', 'movement', 'detailed-low-poly'),
    ],
    packs: [],
    catalogPackCount: 0,
    recovered: new Map(),
    toolRecoveryInputs: [],
    collectionStyles: new Map(),
    uncardedRoots: [],
    generation: 'style-set-breadcrumb',
  };
  const path = ['visual', 'flat2d', base];
  const categories = searchCatalogPage(index, { browse: { path, mode: 'categories' } }, 4).browser;
  expect(categories?.trail.map(({ id }) => id)).toEqual(path);
  expect(categories?.categories.map(({ id, count }) => [id, count])).toEqual([
    ['characters', 1],
    ['environment', 1],
  ]);

  const terrain = (group: string) =>
    searchCatalogPage(index, { browse: { path: ['visual', 'flat2d', group, 'environment'], mode: 'results' } }, 4)
      .assets.map(({ id }) => id)
      .sort();
  expect(terrain(base)).toEqual(['base-tile']);
  expect(terrain('kenney-platformer-art-deluxe')).toEqual(['base-tile', 'expansion-tile']);

  for (const { path, expected } of [
    { path: ['visual', 'flat2d', nb3, 'characters'], expected: ['nb3-hero'] },
    { path: ['visual', 'pixel', nb3, 'characters'], expected: ['nb3-hero'] },
    { path: ['animation', 'hd', quaternius, 'movement'], expected: ['ual-walk'] },
    { path: ['animation', 'lowpoly', 'quaternius-ual-fantasy', 'movement'], expected: ['ual-walk', 'ual2-walk'] },
  ]) {
    const page = searchCatalogPage(index, { browse: { path, mode: 'results' } }, 4);
    expect(page.browser?.trail.map(({ id }) => id)).toEqual(path);
    expect(page.assets.map(({ id }) => id).sort()).toEqual(expected.sort());
  }
});

it('samples four distinct visual looks rather than filling top-level art with the first style', () => {
  const sprite = (id: string, style: CatalogAsset['style'], kind: CatalogAsset['kind']) =>
    model(id, {
      kind,
      style,
      previews: { thumb: '/thumb' },
      rights: { uses: ['in-game'], attribution: '' },
      license: 'CC0-1.0',
      tags: [],
      usedIn: [],
      clips: [],
    });
  const index: CatalogIndex = {
    assets: [
      ...['a', 'b', 'c', 'd', 'e'].map((id) => sprite(id, 'pixel-art', 'sprite')),
      sprite('f', 'chunky-low-poly', 'model'),
      sprite('g', 'photoreal', 'model'),
      sprite('h', 'any', 'sprite'),
    ],
    packs: [],
    catalogPackCount: 0,
    recovered: new Map(),
    toolRecoveryInputs: [],
    collectionStyles: new Map(),
    uncardedRoots: [],
    generation: 'varied-art',
  };
  const top = searchCatalogPage(index, { browse: { path: [], mode: 'categories' } }, 4).browser;
  expect(top?.categories[0]?.samples.map((item) => item.id)).toEqual(['a', 'f', 'g', 'h']);
});

it('prefers explicit preview art when a source-only sample may not decode as a tile', () => {
  const sources = ['a', 'b', 'c', 'd'].map((id) =>
    model('pack', { id, kind: 'texture', style: 'pixel-art', previews: { source: '/source' } }),
  );
  const preview = model('pack', { id: 'preview', kind: 'sprite', style: 'pixel-art', previews: { thumb: '/thumb' } });
  for (const path of [[], ['visual', 'pixel']]) {
    const aggregate = catalogBrowserAggregate({ path });
    for (const candidate of [...sources, preview]) aggregate.add(candidate, 1);
    expect(aggregate.result().categories[0]?.samples.map(({ id }) => id)).toEqual(
      path.length ? ['preview', 'a', 'b', 'c'] : ['preview'],
    );
  }
});
