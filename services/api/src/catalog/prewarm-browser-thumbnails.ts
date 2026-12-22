import type { BrowserThumbnailGroup, CatalogAsset, CatalogSource } from '@ogm/asset-cards';

import { tileSource } from './media.js';
import { optimizedThumbnail } from './thumbnail-cache.js';

type TileResult = { bytes: number } | { reason: string };

async function warm(
  root: string,
  catalogue: CatalogSource,
  asset: CatalogAsset,
  cacheRoot: string,
): Promise<TileResult> {
  const source = await tileSource(root, catalogue, asset.id);
  if (!source) return { reason: 'No readable, rights-eligible raster preview or source' };
  const tile = await optimizedThumbnail(cacheRoot, source.input, { pixel: asset.kind !== 'model' }).catch(
    () => undefined,
  );
  if (!tile) return { reason: 'Preview encoding failed' };
  if (!tile.persisted) throw new Error('Could not persist representative tile in the selected cache');
  return { bytes: tile.bytes.length };
}

/** Warm the exact representative media offered in the browser's visual and animation navigation. */
export async function prewarmBrowserThumbnails(
  root: string,
  catalogue: CatalogSource,
  groups: readonly BrowserThumbnailGroup[],
  cacheRoot = root,
) {
  const tiles = new Map<string, TileResult>();
  const missing: { path: string[]; packs: string[]; reason: string }[] = [];
  let largest = 0;
  let ready = 0;
  for (const group of groups) {
    if (catalogue.snapshot && !catalogue.snapshot.isCurrent())
      throw new Error('Catalogue changed during thumbnail warm; rebuild the index and retry');
    let usable = false;
    for (const asset of group.samples) {
      let result = tiles.get(asset.id);
      if (!result) {
        result = await warm(root, catalogue, asset, cacheRoot);
        tiles.set(asset.id, result);
      }
      if ('bytes' in result) {
        usable = true;
        largest = Math.max(largest, result.bytes);
      }
    }
    if (usable) ready++;
    else
      missing.push({
        path: group.path,
        packs: group.packs,
        reason: group.samples.length ? 'Representative previews could not be rendered' : 'No representative preview',
      });
  }
  const failures = [...tiles].flatMap(([id, result]) => ('reason' in result ? [{ id, reason: result.reason }] : []));
  return { groups: groups.length, ready, missing, tiles: tiles.size - failures.length, largest, failures };
}
