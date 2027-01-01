import type { CatalogAsset, CatalogIndex } from '@ogm/asset-cards';

import { resolveCatalogMediaFile, tileSource } from './media.js';
import { atlasRowCount, atlasTileId } from './prewarm-thumbnails.js';
import { cachedThumbnailBytes } from './thumbnail-cache.js';
import { tileImage } from './browse-media.js';

const AUDIO = new Set(['music', 'sfx', 'voice']);

/** ready: a small preview exists before anyone browses; onView: the first viewer makes it; original: only the source. */
export type CoverageRow = {
  kind: string;
  assets: number;
  ready: number;
  onView: number;
  original: number;
  missing: number;
  readyBytes: number;
  gaps: Record<string, number>;
};

function row(rows: Map<string, CoverageRow>, kind: string): CoverageRow {
  let entry = rows.get(kind);
  if (!entry) {
    entry = { kind, assets: 0, ready: 0, onView: 0, original: 0, missing: 0, readyBytes: 0, gaps: {} };
    rows.set(kind, entry);
  }
  return entry;
}

/** Count, per kind, which catalogue assets already have their small preview and which would read an original. */
export async function previewCoverage(
  root: string,
  catalogue: CatalogIndex,
  options: { atlasSample?: number; onMissing?: (asset: CatalogAsset) => void } = {},
) {
  const rows = new Map<string, CoverageRow>();
  for (const asset of catalogue.assets) {
    if (asset.cardType === 'collection') continue;
    const kind = asset.kind ?? 'unknown';
    const entry = row(rows, kind);
    entry.assets++;
    let status: 'ready' | 'onView' | 'original' | 'missing';
    if (AUDIO.has(kind)) {
      const role = asset.previews.loop ? 'loop' : asset.previews.clip ? 'clip' : undefined;
      const file = role ? await resolveCatalogMediaFile(root, catalogue, asset.id, role) : undefined;
      if (file) entry.readyBytes += file.bytes;
      status = file ? 'ready' : asset.previews.source ? 'original' : 'missing';
    } else if (!tileImage(asset)) status = 'missing';
    else {
      const source = await tileSource(root, catalogue, asset.id);
      const bytes = source && (await cachedThumbnailBytes(root, source.input, kind !== 'model'));
      if (bytes) entry.readyBytes += bytes;
      status = bytes ? 'ready' : source ? 'onView' : 'missing';
    }
    entry[status]++;
    if (status === 'missing') options.onMissing?.(asset);
    if (status !== 'ready') entry.gaps[asset.pack.id] = (entry.gaps[asset.pack.id] ?? 0) + 1;
  }
  const sample = options.atlasSample ?? 0;
  const atlasRows = sample > 0 ? atlasRowCount(root, catalogue) : 0;
  if (atlasRows > 0) {
    // An even sample of the virtual rows; the report scales it to atlasRows.
    const entry = row(rows, 'atlas row (sample)');
    for (let index = 0; index < Math.min(sample, atlasRows); index++) {
      const id = atlasTileId(Math.floor((index * atlasRows) / Math.min(sample, atlasRows)));
      const source = await tileSource(root, catalogue, id);
      const bytes = source && (await cachedThumbnailBytes(root, source.input, true));
      entry.assets++;
      if (bytes) entry.readyBytes += bytes;
      entry[bytes ? 'ready' : source ? 'onView' : 'missing']++;
    }
  }
  return { rows: [...rows.values()].sort((a, b) => b.assets - a.assets), atlasRows };
}
