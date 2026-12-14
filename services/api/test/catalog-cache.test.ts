import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CATALOG_SNAPSHOT_PATH, INDEX_PATH, writeUsedIn } from '@ogm/asset-cards';
import { expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import { catalogCache } from '../src/catalog/cache.js';
import { catalogRoutes, prefix } from '../src/catalog/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';
import { publishCatalog } from './publish-catalog.js';

const fixture = fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url));
const orc = 't1:kenney-mini-dungeon/character-orc@2.0';

vi.mock('@ogm/asset-cards', async (importOriginal) => {
  const original = await importOriginal<typeof import('@ogm/asset-cards')>();
  const forbidden = () => {
    throw new Error('request tried to walk or rebuild the card index');
  };
  return {
    ...original,
    cardFiles: vi.fn(forbidden),
    cardFileGroups: vi.fn(forbidden),
    loadIndex: vi.fn(forbidden),
    readIndexJson: vi.fn(forbidden),
    writeIndex: vi.fn(forbidden),
  };
});

it('serves the last completed snapshot while the card index is being rewritten', async () => {
  const root = mkdtempSync(join(tmpdir(), 'published-catalog-'));
  try {
    cpSync(fixture, root, { recursive: true });
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
    await publishCatalog(root);

    const deps = makeDeps();
    const userId = 'u_catalog_snapshot';
    installUsers(deps, [
      {
        kind: 'user',
        userId,
        email: 'snapshot@example.test',
        displayName: 'Snapshot',
        platformRole: 'none',
        capability: 'creator',
      },
    ]);
    const app = createApp(deps);
    const load = catalogCache(root);
    app.route(prefix, catalogRoutes({ assetsRoot: root, assets: load }));
    const detail = async () => {
      const response = await app.request(`/api/catalog/assets/${encodeURIComponent(orc)}`, {
        headers: asUser(userId),
      });
      expect(response.status).toBe(200);
      return response.json();
    };

    writeFileSync(join(root, INDEX_PATH), 'partial card index');
    renameSync(join(root, 'packs'), join(root, 'unavailable-packs'));
    expect(await detail()).toMatchObject({ id: orc, title: 'Orc' });
    const initial = await load();
    expect(initial?.assets).toEqual([]);

    const corrupt = join(root, 'index/corrupt.sqlite');
    writeFileSync(corrupt, 'invalid replacement');
    renameSync(corrupt, join(root, CATALOG_SNAPSHOT_PATH));
    expect(await detail()).toMatchObject({ title: 'Orc' });

    renameSync(join(root, 'unavailable-packs'), join(root, 'packs'));
    const path = join(root, 'packs/kenney-mini-dungeon/cards/character-orc.card.json');
    const card = JSON.parse(readFileSync(path, 'utf8'));
    writeFileSync(path, JSON.stringify({ ...card, title: 'Changed Orc' }));
    await publishCatalog(root);

    expect(await detail()).toMatchObject({ title: 'Changed Orc' });
    expect(initial?.snapshot.asset(orc)?.title).toBe('Orc');
    expect(readFileSync(join(root, INDEX_PATH), 'utf8')).toBe('partial card index');
    const cards = await import('@ogm/asset-cards');
    for (const forbidden of [
      cards.cardFiles,
      cards.cardFileGroups,
      cards.loadIndex,
      cards.readIndexJson,
      cards.writeIndex,
    ]) {
      expect(forbidden).not.toHaveBeenCalled();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('serves a tools pack omitted from catalog.json once its manifest is valid and the catalogue republishes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-cache-tools-'));
  try {
    cpSync(fixture, root, { recursive: true });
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
    await publishCatalog(root);

    const load = catalogCache(root);
    const before = await load();
    expect(before?.packs.map(({ id }) => id)).not.toContain('ogm-tools');
    expect(before?.snapshot.asset(card.id)).toBeUndefined();

    writeFileSync(manifest, JSON.stringify({ id: 'ogm-tools' }));
    await publishCatalog(root);
    expect((await load())?.snapshot.asset(card.id)?.kind).toBe('tool');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('reports a missing snapshot without creating library files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'missing-catalog-'));
  try {
    await expect(catalogCache(root)()).resolves.toBeUndefined();
    expect(readdirSync(root)).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('carries existing usage into the first catalogue publication', async () => {
  const root = mkdtempSync(join(tmpdir(), 'late-catalog-'));
  try {
    cpSync(fixture, root, { recursive: true });
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
    await writeUsedIn(root, {
      dungeon: { sha: null, builtAt: new Date().toISOString(), assets: { [orc]: [{ file: 'src/game.ts', line: 5 }] } },
    });
    const load = catalogCache(root);
    expect(await load()).toBeUndefined();

    await publishCatalog(root);
    expect((await load())?.snapshot.asset(orc)?.usedIn).toEqual([{ game: 'dungeon', file: 'src/game.ts', line: 5 }]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
