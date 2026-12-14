import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it, vi } from 'vitest';

import { catalogCache } from '../src/catalog/cache.js';

it('refreshes the shared projection after a card changes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-cache-'));
  try {
    cpSync(fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url)), root, {
      recursive: true,
    });
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
    let now = 0;
    const load = catalogCache(root, () => now);
    const initial = await load();
    expect(initial?.assets.find((asset) => asset.id.includes('character-orc'))?.title).toBe('Orc');
    const path = join(root, 'packs/kenney-mini-dungeon/cards/character-orc.card.json');
    const card = JSON.parse(readFileSync(path, 'utf8'));
    card.title = 'Changed Orc';
    writeFileSync(path, JSON.stringify(card));
    const future = new Date(Date.now() + 60_000);
    utimesSync(path, future, future);
    now = 6000;
    await load();
    await vi.waitFor(
      async () => {
        now += 6000;
        expect((await load())?.assets.find((asset) => asset.id === card.id)?.title).toBe('Changed Orc');
      },
      { timeout: 20_000, interval: 100 },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);

it('refreshes when a tools pack omitted from catalog.json gets a valid manifest', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-cache-tools-'));
  try {
    cpSync(fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url)), root, {
      recursive: true,
    });
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
    const source = join(root, 'packs', 'kenney-mini-dungeon');
    const tools = join(root, 'packs', 'ogm-tools');
    mkdirSync(join(tools, 'cards'), { recursive: true });
    const collection = JSON.parse(readFileSync(join(source, 'collection.card.json'), 'utf8'));
    collection.id = 't1:ogm-tools@2.0';
    writeFileSync(join(tools, 'collection.card.json'), JSON.stringify(collection));
    const card = JSON.parse(readFileSync(join(source, 'cards', 'character-orc.card.json'), 'utf8'));
    Object.assign(card, {
      id: 't1:ogm-tools/snow@2.0',
      collection: collection.id,
      kind: 'tool',
      subkind: 'library',
      legacy_metadata: true,
    });
    writeFileSync(join(tools, 'cards', 'snow.card.json'), JSON.stringify(card));
    const manifest = join(tools, 'pack.json');
    writeFileSync(manifest, 'null');

    let clock = 0;
    const now = vi.fn(() => clock);
    const load = catalogCache(root, now);
    expect((await load())?.packs.map(({ id }) => id)).not.toContain('ogm-tools');
    clock = 6000;
    await load();
    await vi.waitFor(() => expect(now).toHaveBeenCalledTimes(3));

    writeFileSync(manifest, JSON.stringify({ id: 'ogm-tools' }));
    await vi.waitFor(
      async () => {
        clock += 6000;
        expect((await load())?.assets.find(({ id }) => id === card.id)?.kind).toBe('tool');
      },
      { timeout: 10_000 },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('reports an unavailable catalogue when the configured library cannot be loaded', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-unavailable-'));
  try {
    const load = catalogCache(root);
    await expect(load()).resolves.toBeUndefined();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('refreshes when an uncarded pack gains or loses a file', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-cache-files-'));
  try {
    const pack = join(root, 'packs', 'sample');
    const extracted = join(pack, 'v1', 'extracted');
    mkdirSync(extracted, { recursive: true });
    writeFileSync(
      join(pack, 'pack.json'),
      JSON.stringify({
        versions: {
          v1: {
            usage_rights: {
              uses: ['in-game'],
              audience: 'private',
              redistribution: 'none',
            },
          },
        },
      }),
    );
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'sample', version: 'v1', card: null }] }));
    let now = 0;
    const load = catalogCache(root, () => now);
    expect((await load())?.assets).toHaveLength(0);
    const file = join(extracted, 'new.png');
    writeFileSync(file, 'image');
    now = 6000;
    await load();
    await vi.waitFor(
      async () => {
        now += 6000;
        expect((await load())?.assets).toHaveLength(1);
      },
      { timeout: 20_000 },
    );
    rmSync(file);
    now += 6000;
    await load();
    await vi.waitFor(
      async () => {
        now += 6000;
        expect((await load())?.assets).toHaveLength(0);
      },
      { timeout: 20_000 },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);

it('keeps serving the last good index when a refresh reads a half-written catalog.json', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-keep-'));
  try {
    cpSync(fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url)), root, {
      recursive: true,
    });
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
    let now = 0;
    const load = catalogCache(root, () => now);
    const good = await load();
    expect(good).toBeDefined();
    writeFileSync(join(root, 'catalog.json'), '{"packs": [');
    const future = new Date(Date.now() + 60_000);
    utimesSync(join(root, 'catalog.json'), future, future);
    now = 6000;
    expect(await load()).toBe(good);
    // Let the failed refresh settle, then the next request still gets the good index.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await load()).toBe(good);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
