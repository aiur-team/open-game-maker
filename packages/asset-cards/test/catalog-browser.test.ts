import { expect, it } from 'vitest';

import { browserMatches, catalogBrowserPath } from '../src/catalog-browser.js';
import { rememberRecoveredTaxonomy } from '../src/catalog-taxonomy.js';
import { searchCatalogPage, type CatalogAsset, type CatalogIndex } from '../src/catalog.js';

const model = (pack: string, fields: Partial<CatalogAsset> = {}) =>
  ({
    id: pack,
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
