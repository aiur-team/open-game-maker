import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { CatalogAsset, CatalogSource } from '@ogm/asset-cards';
import sharp from 'sharp';
import { expect, it } from 'vitest';

import { prewarmBrowserThumbnails } from '../src/catalog/prewarm-browser-thumbnails.js';
import { cachedThumbnailBytes, TILE_MAX_BYTES } from '../src/catalog/thumbnail-cache.js';
import { tileSource } from '../src/catalog/media.js';

it('warms a source-only representative into a staged private cache and names groups without a usable tile', async () => {
  const root = await mkdtemp(join(tmpdir(), 'browser-prewarm-'));
  try {
    const sourcePath = 'packs/source-only/1/extracted/image.png';
    await mkdir(dirname(join(root, sourcePath)), { recursive: true });
    const stage = join(root, 'stage');
    await mkdir(stage, { mode: 0o700 });
    await sharp({ create: { width: 16, height: 16, channels: 3, background: 'red' } })
      .png()
      .toFile(join(root, sourcePath));
    const id = 't1:source-only/image@1';
    const rights = { uses: ['in-game'], audience: 'private', redistribution: 'none', attribution: null } as const;
    const catalogue = {
      recovered: new Map([[id, { rights, previews: {}, sourcePath }]]),
    } as unknown as CatalogSource;
    const sample = { id, kind: 'sprite', previews: { source: '/media/source' } } as CatalogAsset;
    const groups = [
      { path: ['visual', 'pixel', 'source-only'], packs: ['source-only'], samples: [sample] },
      { path: ['visual', 'pixel', 'missing'], packs: ['missing'], samples: [] },
    ];
    const report = await prewarmBrowserThumbnails(root, catalogue, groups, stage);
    expect(report).toMatchObject({ groups: 2, ready: 1, tiles: 1, failures: [] });
    expect(report.missing).toEqual([
      { path: groups[1]!.path, packs: ['missing'], reason: 'No representative preview' },
    ]);
    const source = await tileSource(root, catalogue, id);
    expect(source).toBeDefined();
    expect(await cachedThumbnailBytes(stage, source!.input, true)).toBe(report.largest);
    expect(report.largest).toBeLessThanOrEqual(TILE_MAX_BYTES);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
