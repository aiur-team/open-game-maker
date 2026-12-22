import type { CatalogAsset } from '@ogm/asset-cards';

export { catalogTileImage as tileImage } from '@ogm/asset-cards';

/** Browsing plays the short intake clip; the original is played only when no clip exists yet (#3443). */
export function browsePlayback(asset: Pick<CatalogAsset, 'previews'>, source: string | undefined) {
  if (asset.previews.loop) return { loop: asset.previews.loop };
  if (asset.previews.clip) return { clip: asset.previews.clip };
  return source ? { source } : {};
}
