import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

vi.mock('@ogm/asset-measure/font', () => ({
  measureFont: async (path: string) => {
    if (path.endsWith('broken.ttf')) throw new Error('invalid font');
    return {
      family: 'Fixture Sans',
      style: 'Regular',
      weight: 400,
      categories: ['sans'],
      glyph_ranges: ['basic-latin'],
      formats: ['ttf'],
    };
  },
}));

import { loadCatalog, searchCatalogPage } from '../src/index.js';

it('indexes measured uncarded fonts with their verified pack rights', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-fonts-'));
  try {
    const pack = join(root, 'packs', 'sample-fonts');
    const extracted = join(pack, 'v1', 'extracted');
    mkdirSync(extracted, { recursive: true });
    writeFileSync(join(extracted, 'sample.ttf'), 'font');
    writeFileSync(join(extracted, 'broken.ttf'), 'invalid font');
    writeFileSync(
      join(pack, 'pack.json'),
      JSON.stringify({
        versions: { v1: { usage_rights: { uses: ['in-game'], audience: 'public', redistribution: 'in-build' } } },
      }),
    );
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({
        packs: [{ id: 'sample-fonts', title: 'Sample Fonts', version: 'v1', card: null }],
      }),
    );
    const index = await loadCatalog(root);
    const page = searchCatalogPage(index, { kind: 'font', words: 'Fixture Sans' }, 10);
    expect(page.assets).toHaveLength(1);
    expect(page.assets[0]).toMatchObject({
      font: { family: 'Fixture Sans', categories: ['sans'] },
      rights: { uses: ['in-game'] },
      previews: { source: expect.stringContaining('/media/source') },
    });
    expect(index.packs[0]!.counts.font).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('does not expose the source of a reference-only uncarded font', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-font-reference-'));
  try {
    const pack = join(root, 'packs', 'reference-fonts');
    const extracted = join(pack, 'v1', 'extracted');
    mkdirSync(extracted, { recursive: true });
    writeFileSync(join(extracted, 'sample.ttf'), 'font');
    writeFileSync(
      join(pack, 'pack.json'),
      JSON.stringify({
        versions: { v1: { usage_rights: { uses: ['style-reference'], audience: 'private', redistribution: 'none' } } },
      }),
    );
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: [{ id: 'reference-fonts', title: 'Reference', version: 'v1', card: null }] }),
    );
    const index = await loadCatalog(root);
    const page = searchCatalogPage(index, { kind: 'font' }, 10);
    expect(page.assets).toHaveLength(1);
    expect(page.assets[0]!.previews.source).toBeUndefined();
    expect(page.assets[0]!.font).toBeUndefined();
    expect(searchCatalogPage(index, { kind: 'font', use: 'in-game' }, 10).assets).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
