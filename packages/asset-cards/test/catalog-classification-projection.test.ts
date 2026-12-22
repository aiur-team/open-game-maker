import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';

import { CATALOG_SNAPSHOT_PATH, isCatalogSnapshotPublished, refreshCatalogSnapshot } from '../src/catalog-snapshot.js';
import { loadCatalog, loadIndex, openPublishedCatalog, writeCatalogSnapshot } from '../src/index.js';
import { libraryCopy } from './helpers.js';

it('refreshes an older classification projection without rejecting its snapshot format', async () => {
  const root = libraryCopy();
  try {
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon', version: '2.0' }] }),
    );
    const started = Date.now();
    const index = await loadIndex(root);
    const catalogue = await loadCatalog(root, index);
    await writeCatalogSnapshot(root, catalogue, index, started);
    const path = join(root, CATALOG_SNAPSHOT_PATH);
    const db = new DatabaseSync(path);
    const version = db.prepare("SELECT value FROM meta WHERE key = 'version'").get();
    const projection = db.prepare("SELECT value FROM meta WHERE key = 'classificationProjection'").get();
    expect(projection).toEqual({ value: '2' });
    db.prepare("DELETE FROM meta WHERE key = 'classificationProjection'").run();
    db.close();
    expect(openPublishedCatalog(root)).toBeDefined();
    expect(isCatalogSnapshotPublished(root)).toBe(false);
    await refreshCatalogSnapshot(root, 0);
    const refreshed = new DatabaseSync(path, { readOnly: true });
    expect(refreshed.prepare("SELECT value FROM meta WHERE key = 'version'").get()).toEqual(version);
    expect(refreshed.prepare("SELECT value FROM meta WHERE key = 'classificationProjection'").get()).toEqual(
      projection,
    );
    refreshed.close();
    expect(isCatalogSnapshotPublished(root)).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);
