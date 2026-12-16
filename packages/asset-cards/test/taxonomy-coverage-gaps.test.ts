import { expect, it } from 'vitest';

import { classifyTaxonomy, TAXONOMY, taxonomyTree } from '../src/taxonomy.js';
import { cardTaxonomy, taxonomyCardView } from '../src/taxonomy-card.js';
import { catalogBrowserPath } from '../src/catalog-browser.js';
import { catalogTaxonomy } from '../src/catalog-taxonomy.js';
import { searchCatalogPage, toCatalogAsset, type CatalogIndex } from '../src/catalog.js';
import type { ResolvedCard } from '../src/types.js';

it('classifies direct and nested voice audio in the labelled voice branch', () => {
  const entries = [
    { id: 'direct', kind: 'voice' },
    { id: 'voice', kind: 'audio', subkind: 'voice' },
    { id: 'nested', kind: 'audio', subkind: 'voice/dialogue' },
    { id: 'music', kind: 'audio', subkind: 'music/track' },
    { id: 'sfx', kind: 'audio', subkind: 'sfx/impact' },
    { id: 'ambience', kind: 'audio', subkind: 'ambience/rain' },
    { id: 'unknown', kind: 'audio' },
  ].map((entry) => classifyTaxonomy({ ...entry, pack: 'sounds' }));
  expect(entries.map((entry) => entry.audioKind)).toEqual([
    'voice',
    'voice',
    'voice',
    'music',
    'sfx',
    'ambience',
    null,
  ]);
  expect(TAXONOMY.audio).toContainEqual({ id: 'voice', label: 'Voice' });
  const tree = taxonomyTree(entries);
  expect(tree.eligible.audioKind).toBe(7);
  expect(tree.coverage.audioKind).toBe(6);
  expect(tree.nodes.find((node) => node.id === 'audio')?.children).toContainEqual(
    expect.objectContaining({ id: 'voice', label: 'Voice', count: 3 }),
  );
});

it.each(['limezu-modern-interiors', 'limezu-modern-exteriors'])(
  'repairs only legacy generated none views for %s',
  (pack) => {
    const generated = {
      sprite: { drawn_view: 'none' },
      source: { files: [{ path: 'Rooms/Wall.png' }] },
      provenance: { '*': { tool: 'limezu-source-cards@0.1' } },
    };
    expect(taxonomyCardView(generated, pack)).toBe('topdown');
    expect(taxonomyCardView(generated, pack, { collection_info: { drawn_view: 'topdown' } })).toBe('topdown');
    expect(taxonomyCardView(generated, pack, { collection_info: { drawn_view: 'side' } })).toBe('none');
    expect(taxonomyCardView({ ...generated, sprite: { drawn_view: 'side' } }, pack)).toBe('side');
    expect(
      taxonomyCardView(
        {
          ...generated,
          provenance: { ...generated.provenance, 'sprite.drawn_view': { by: 'human', locked: true } },
        },
        pack,
      ),
    ).toBe('none');
    expect(taxonomyCardView({ ...generated, provenance: { '*': { by: 'human' } } }, pack)).toBe('none');
    expect(
      taxonomyCardView({ ...generated, provenance: { '*': { by: 'model', tool: 'limezu-source-cards@0.1' } } }, pack),
    ).toBe('none');
    expect(taxonomyCardView(generated, 'limezu-fantasy-battlers')).toBe('none');
    expect(taxonomyCardView(generated, 'angais-pixel-art-atlas')).toBe('none');
    expect(
      taxonomyCardView({ ...generated, source: { files: [{ path: 'UI/Portrait.png' }] } }, pack, {
        collection_info: { drawn_view: 'topdown' },
      }),
    ).toBe('none');
    expect(
      taxonomyCardView(
        { ...generated, provenance: { '*': { tool: 'gm-intake@0.1', by: 'human', locked: true } } },
        pack,
        { collection_info: { drawn_view: 'topdown' } },
      ),
    ).toBe('none');
  },
);

it('uses per-source evidence for generated cards without overriding authored or mixed groups', () => {
  const pack = 'smallscaleint-2d-desert-fantasy-tileset';
  const card = {
    id: 'sheet',
    kind: 'sprite',
    subkind: 'tile',
    resolved: {},
    source: { files: [{ path: 'Environment/Sprites/Chest A1_E.png' }] },
    provenance: { '*': { by: 'code', tool: 'smallscaleint-layout@0.1' } },
  } as unknown as ResolvedCard;
  expect(cardTaxonomy(card, pack).content).toBe('items');
  card.source!.files.push({ ...card.source!.files[0]!, path: 'Environment/Sprites/Misc B4_E.png' });
  expect(cardTaxonomy(card, pack).content).toBeNull();
  card.provenance!['subkind'] = { by: 'human', locked: true } as never;
  expect(cardTaxonomy(card, pack).content).toBe('environment');
  card.subkind = 'prop';
  card.provenance!['subkind'] = { by: 'model' } as never;
  expect(cardTaxonomy(card, pack).content).toBe('items');
});

it('keeps the technical tile type available to existing filters while classifying its sheet content', () => {
  const pack = 'smallscaleint-2d-desert-fantasy-tileset';
  const card = {
    id: `t1:${pack}/chest@1`,
    title: 'Chest',
    kind: 'sprite',
    subkind: 'tile',
    status: 'measured',
    source: { files: [{ path: 'Environment/Sprites/Chest A1_E.png', role: 'primary' }] },
    provenance: { '*': { by: 'code', tool: 'smallscaleint-layout@0.1' } },
    resolved: { license: 'CC0-1.0', rights: { uses: ['in-game'], audience: 'private', redistribution: 'in-build' } },
  } as unknown as ResolvedCard;
  const asset = toCatalogAsset(card, 'tile', { id: pack, title: 'Desert' }, undefined);
  expect(asset.type).toBe('tile');
  expect(catalogTaxonomy(asset).content).toBe('items');
  expect(catalogBrowserPath(asset).at(-1)?.id).toBe('items');
  const index = {
    assets: [asset],
    packs: [],
    catalogPackCount: 0,
    recovered: new Map(),
    toolRecoveryInputs: [],
    collectionStyles: new Map(),
    uncardedRoots: [],
    generation: 'fixture',
  } as CatalogIndex;
  expect(searchCatalogPage(index, { types: ['tile'] }, 10).assets.map((entry) => entry.id)).toEqual([card.id]);
  expect(classifyTaxonomy({ id: 'map', pack, kind: 'map', subkind: 'prop' }).content).toBe('environment');
  expect(classifyTaxonomy({ id: 'tile', pack: 'kenney', kind: 'tile', subkind: 'unknown' }).content).toBe(
    'environment',
  );
});
