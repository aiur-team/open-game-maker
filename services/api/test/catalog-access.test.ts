import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildIndex, writeIndex } from '@ogm/asset-cards';
import type { BlobHash } from '@ogm/blob-store';
import { expect, it } from 'vitest';

import { isPublicCatalogThumbnail } from '../src/blobs/catalog-access.js';

const A = `sha256:${'a'.repeat(64)}` as BlobHash;
const B = `sha256:${'b'.repeat(64)}` as BlobHash;
const C = `sha256:${'c'.repeat(64)}` as BlobHash;

it('grants public thumbnails only from the SQLite publication for the current JSON', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ogm-catalog-access-'));
  try {
    expect(await isPublicCatalogThumbnail(A, root)).toBe(false);
    await cp(fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url)), root, {
      recursive: true,
    });
    const index = await buildIndex(root);
    const open = Object.values(index.collections).find((card) => card.id.startsWith('t1:kenney-mini-dungeon@'))!;
    const paid = Object.values(index.collections).find((card) =>
      card.id.startsWith('t1:synty-polygon-goblin-war-camp@'),
    )!;
    const hidden = Object.values(index.collections).find((card) => card.id.startsWith('t1:kenney-music-loops@'))!;
    Object.assign(open, { previews: { ...open.previews, blob: { thumb: A } } });
    Object.assign(paid, { previews: { ...paid.previews, blob: { thumb: B } } });
    Object.assign(hidden, { previews: { ...hidden.previews, blob: { thumb: C } }, visibility: 'private' });
    expect(open.resolved.rights.audience).toBe('public');
    expect(paid.resolved.rights.audience).not.toBe('public');
    expect(hidden.resolved.rights.audience).toBe('public');

    await writeIndex(root, index);
    expect(await isPublicCatalogThumbnail(A, root)).toBe(true);
    expect(await isPublicCatalogThumbnail(B, root)).toBe(false);
    expect(await isPublicCatalogThumbnail(C, root)).toBe(false);

    open.visibility = 'private';
    // A copied index does not carry writer metadata, so only the JSON is replaced.
    await writeIndex(root, { ...index });
    expect(await isPublicCatalogThumbnail(A, root)).toBe(false);

    await writeIndex(root, index);
    expect(await isPublicCatalogThumbnail(A, root)).toBe(false);

    open.visibility = 'library';
    await writeIndex(root, index);
    expect(await isPublicCatalogThumbnail(A, root)).toBe(true);

    await rm(join(root, 'index/cards.index.json'));
    expect(await isPublicCatalogThumbnail(A, root)).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
