import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';

import { catalogBrowserPath } from '../src/catalog-browser.js';
import { searchCatalogPage } from '../src/catalog.js';
import { catalogTaxonomy, rememberRecoveredTaxonomy } from '../src/catalog-taxonomy.js';
import {
  catalogTaxonomyPage,
  catalogTaxonomyTree,
  loadCatalog,
  loadIndex,
  openPublishedCatalog,
  writeCatalogSnapshot,
} from '../src/index.js';

it('classifies each unowned sheet and preserves unknown content and views', async () => {
  const root = mkdtempSync(join(tmpdir(), 'taxonomy-coverage-'));
  const ssi = 'smallscaleint-2d-desert-fantasy-tileset';
  const limezu = 'limezu-modern-interiors';
  const packs = [
    {
      id: ssi,
      title: 'Desert tileset',
      files: [
        'Characters/Player/Walk.png',
        'Environment/Sprites/Ground G4_E.png',
        'Environment/Sprites/Chest A1_E.png',
        'Environment/Sprites/Misc B4_E.png',
      ],
    },
    { id: limezu, title: 'Interiors', files: ['Wall.png', 'UI/Portrait.png'] },
    { id: 'sample-voice', title: 'Voice', files: ['Dialogue/Line.wav'] },
  ];
  try {
    for (const pack of packs) {
      const dir = join(root, 'packs', pack.id);
      for (const file of pack.files) {
        const path = join(dir, '1', 'extracted', file);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, 'fixture');
      }
      writeFileSync(
        join(dir, 'pack.json'),
        JSON.stringify({
          versions: {
            '1': {
              usage_rights: { uses: ['in-game'], audience: 'private', redistribution: 'in-build' },
            },
          },
        }),
      );
    }
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: packs.map(({ id, title }) => ({ id, title, version: '1' })) }),
    );
    const cards = await loadIndex(root);
    const catalogue = await loadCatalog(root, cards);
    expect(catalogue.assets).toHaveLength(7);
    expect(new Set(catalogue.assets.map((asset) => asset.id)).size).toBe(7);
    const asset = (title: string) => catalogue.assets.find((item) => item.title === title)!;
    expect(
      ['Walk', 'Ground G4 E', 'Chest A1 E', 'Misc B4 E'].map((title) => catalogTaxonomy(asset(title)).content),
    ).toEqual(['characters', 'environment', 'items', null]);
    expect(
      ['Walk', 'Ground G4 E', 'Chest A1 E', 'Misc B4 E'].map((title) => catalogBrowserPath(asset(title)).at(-1)?.id),
    ).toEqual(['characters', 'environment', 'items', 'other']);
    expect(catalogTaxonomy(asset('Wall')).views).toEqual(['topdown']);
    expect(catalogTaxonomy(asset('Portrait')).views).toEqual([]);
    expect(catalogTaxonomy(asset('Line')).audioKind).toBe('voice');
    const tree = await catalogTaxonomyTree(catalogue);
    expect(tree.total).toBe(7);
    expect(tree.nodes.find((node) => node.id === 'audio')?.children).toContainEqual(
      expect.objectContaining({ id: 'voice', label: 'Voice', count: 1 }),
    );
    expect((await catalogTaxonomyTree(catalogue, { view: 'topdown' })).total).toBe(1);
    const page = await catalogTaxonomyPage(
      catalogue,
      {},
      {
        type: 'audio',
        pack: 'sample-voice',
        audioKind: 'voice',
        audioStyle: 'unknown',
      },
      10,
    );
    expect(page.assets.map((item) => item.id)).toEqual([asset('Line').id]);
    await writeCatalogSnapshot(root, catalogue, cards, Date.now());
    const snapshot = openPublishedCatalog(root)!;
    expect(catalogTaxonomy(snapshot.snapshot.asset(asset('Chest A1 E').id)!).content).toBe('items');
    expect(catalogTaxonomy(snapshot.snapshot.asset(asset('Misc B4 E').id)!).content).toBeNull();
    expect(catalogTaxonomy(snapshot.snapshot.asset(asset('Wall').id)!).views).toEqual(['topdown']);
    expect(catalogTaxonomy(snapshot.snapshot.asset(asset('Line').id)!).audioKind).toBe('voice');
    const wall = asset('Wall');
    const path = catalogBrowserPath(wall)
      .slice(0, 3)
      .map((node) => node.id);
    const visible = () =>
      searchCatalogPage(catalogue, { browse: { path, view: 'topdown', mode: 'results' } }, 20).assets.map(
        (item) => item.id,
      );
    expect(visible()).toContain(wall.id);
    wall.povFit = ['topdown'];
    rememberRecoveredTaxonomy(wall, { drawnView: 'side' });
    expect(visible()).not.toContain(wall.id);
    rememberRecoveredTaxonomy(wall, { drawnView: 'none' });
    expect(visible()).not.toContain(wall.id);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
