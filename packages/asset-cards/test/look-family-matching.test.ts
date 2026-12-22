import { describe, expect, it } from 'vitest';

import {
  buildCatalog,
  buildIndex,
  facets,
  formatRow,
  matchesStyleFamily,
  resolve,
  loadFamilies,
  StyleFamilySchema,
  search,
  searchCatalog,
  searchCatalogPage,
} from '../src/index.js';
import { FIXTURE } from './helpers.js';

describe('approved Look family matching', () => {
  it('allows Realistic 3D without characters and still requires scenery and props', () => {
    const realistic = loadFamilies().find((family) => family.id === 'photoreal')!;
    const coverage = { characters: false, environment: true, props: true, ui: false, sfx: false, music: false };
    expect(StyleFamilySchema.safeParse({ ...realistic, coverage }).success).toBe(true);
    expect(StyleFamilySchema.safeParse({ ...realistic, id: 'stylized-3d', coverage }).success).toBe(false);
    expect(StyleFamilySchema.safeParse({ ...realistic, coverage: { ...coverage, props: false } }).success).toBe(false);
  });

  it('matches curated packs even when their indexed cards still have old family tags', async () => {
    const index = await buildIndex(FIXTURE);
    const base = index.cards.find((card) => card.id.includes('character-orc'))!;
    const scene = {
      ...base,
      id: 't1:hivemind-glimvale/sample@1',
      title: 'Harbor',
      resolved: { ...base.resolved, style_family: 'photoreal' },
    };
    const warrior = {
      ...base,
      id: 't1:smallscaleint-2d-character-knight/warrior@1',
      title: 'Warrior',
      resolved: { ...base.resolved, style_family: 'pixel-art' },
    };
    const cards = { ...index, cards: [scene, warrior] };
    const catalog = buildCatalog(cards, [{ id: 'hivemind-glimvale' }, { id: 'smallscaleint-2d-character-knight' }]);

    for (const [card, family, oldFamily] of [
      [scene, 'stylized-3d', 'photoreal'],
      [warrior, 'isometric-2d', 'pixel-art'],
    ] as const) {
      expect(search(cards, { words: [card.title], gameFamily: family }).map((hit) => hit.id)).toEqual([card.id]);
      expect(search(cards, { words: [card.title], gameFamily: oldFamily })).toEqual([]);
      expect(searchCatalog(catalog, { words: card.title, gameFamily: family }).map((hit) => hit.id)).toEqual([card.id]);
      expect(searchCatalog(catalog, { words: card.title, gameFamily: oldFamily })).toEqual([]);
      expect(searchCatalog(catalog, { words: card.title, style: family }).map((hit) => hit.id)).toEqual([card.id]);
      expect(searchCatalog(catalog, { words: card.title, style: oldFamily })).toEqual([]);
      expect(searchCatalogPage(catalog, { words: card.title }, 10).facets.style).toEqual({ [family]: 1 });
      expect(facets(cards, { words: [card.title] }).style_family).toEqual({ [family]: 1 });
      expect(formatRow(card)).toContain(`  ${family}  `);
    }

    // A previously locked asset remains eligible under its original family while broad discovery uses the new one.
    const legacyLock = {
      gameFamily: 'photoreal',
      gamePacks: ['hivemind-glimvale'],
      gameSets: ['realistic-3d-fantasy'],
    };
    expect(search(cards, { ...legacyLock, words: ['Harbor'] }).map((hit) => hit.id)).toEqual([scene.id]);
    expect(searchCatalog(catalog, { ...legacyLock, words: 'Harbor' }).map((hit) => hit.id)).toEqual([scene.id]);
    expect(matchesStyleFamily('hivemind-glimvale', 'stylized-3d', 'photoreal', true)).toBe(true);
    expect(matchesStyleFamily('smallscaleint-2d-character-knight', 'isometric-2d', 'pixel-art', true)).toBe(true);
    expect(matchesStyleFamily('hivemind-glimvale', 'stylized-3d', 'pixel-art', true)).toBe(false);
    const legacySet = { gameFamily: 'photoreal', gameSets: ['stylized-3d-fantasy'] };
    expect(search(cards, { ...legacySet, words: ['Harbor'] }).map((hit) => hit.id)).toEqual([scene.id]);
    expect(searchCatalog(catalog, { ...legacySet, words: 'Harbor' }).map((hit) => hit.id)).toEqual([scene.id]);
  });

  it('inherits the top-level look from newly imported collection metadata', async () => {
    const index = await buildIndex(FIXTURE);
    const asset = index.cards.find((card) => card.id.includes('character-orc'))!;
    const parent = index.collections[asset.collection!]!;
    const collection: typeof parent = { ...parent, style_family: 'stylized-3d', describe: { ...parent.describe } };
    delete collection.describe.style_family;
    const inherited = resolve(asset, { [collection.id]: collection });
    expect(inherited.resolved.style_family).toBe('stylized-3d');
    expect(inherited.resolved.provenance.style_family).toEqual({ by: 'collection' });
    delete collection.style_family;
    collection.collection_info = { ...collection.collection_info!, drawn_view: 'iso' };
    expect(resolve(asset, { [collection.id]: collection }).resolved.style_family).toBe('isometric-2d');
  });

  it('counts both retired and canonical declarations of the same tool style once', async () => {
    const index = await buildIndex(FIXTURE);
    const base = index.cards.find((card) => card.id.includes('character-orc'))!;
    const tool = {
      ...base,
      id: 't1:kenney-mini-dungeon/tool@1',
      title: 'Builder',
      kind: 'tool' as const,
      tool: {
        url: 'https://example.test/tool',
        capabilities: ['tool.build'] as [string],
        styles: ['simple-low-poly', 'detailed-low-poly'] as ['simple-low-poly', 'detailed-low-poly'],
      },
      resolved: { ...base.resolved, style_family: 'simple-low-poly' },
    };
    const catalog = buildCatalog({ ...index, cards: [tool] }, [{ id: 'kenney-mini-dungeon' }]);
    expect(searchCatalogPage(catalog, { words: 'Builder' }, 10).facets.style).toEqual({ 'detailed-low-poly': 1 });
  });
});
