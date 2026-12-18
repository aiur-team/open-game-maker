import { ATLAS_COLLECTION_ID, ATLAS_PACK, ATLAS_VERSION, AtlasArrayReader, atlasExtractedRoot } from '@ogm/asset-cards';
import type { CatalogIndex } from '@ogm/asset-cards';

import { tileSource } from './media.js';
import { tileImage } from './browse-media.js';
import { optimizedThumbnail, thumbnailCacheInventory } from './thumbnail-cache.js';

/** How many virtual atlas rows the library holds; none when the atlas is not installed. */
export function atlasRowCount(root: string, catalogue: CatalogIndex): number {
  if (!catalogue.atlas?.cards.collections[ATLAS_COLLECTION_ID]) return 0;
  try {
    const reader = new AtlasArrayReader(atlasExtractedRoot(root));
    reader.close();
    return reader.rowCount;
  } catch {
    return 0;
  }
}

/** Every catalogue tile the browser can ask for, atlas rows included, so no tile is first made on view (#3443). */
function* tileCandidates(root: string, catalogue: CatalogIndex, atlasLimit: number) {
  for (const asset of catalogue.assets) if (tileImage(asset)) yield { id: asset.id, pixel: asset.kind !== 'model' };
  const rows = Math.min(atlasLimit, atlasRowCount(root, catalogue));
  for (let row = 0; row < rows; row++) yield { id: `t1:${ATLAS_PACK}/sprites/${row}@${ATLAS_VERSION}`, pixel: true };
}

/** Precompute every catalogue tile; `atlasLimit` caps the 1.4M virtual atlas rows for partial runs. */
export async function prewarmThumbnails(root: string, catalogue: CatalogIndex, options: { atlasLimit?: number } = {}) {
  let processed = 0;
  let failed = 0;
  let skipped = 0;
  let bytes = 0;
  let largest = 0;
  let stopped = false;
  const digests = new Set<string>();
  for (const { id, pixel } of tileCandidates(root, catalogue, options.atlasLimit ?? Infinity)) {
    try {
      const source = await tileSource(root, catalogue, id);
      if (!source) {
        skipped++;
        continue;
      }
      const thumbnail = await optimizedThumbnail(root, source.input, { pixel });
      if (!thumbnail.persisted) {
        failed++;
        stopped = true;
        break;
      }
      processed++;
      largest = Math.max(largest, thumbnail.bytes.length);
      if (!digests.has(thumbnail.digest)) {
        digests.add(thumbnail.digest);
        bytes += thumbnail.bytes.length;
      }
    } catch {
      failed++;
    }
  }
  return {
    processed,
    distinct: digests.size,
    bytes,
    largest,
    skipped,
    failed,
    stopped,
    cache: await thumbnailCacheInventory(root),
  };
}
