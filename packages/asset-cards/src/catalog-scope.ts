import type { CatalogAsset, CatalogPack } from './catalog.js';

export function catalogScopeDetails(assets: Iterable<CatalogAsset>, packs: readonly CatalogPack[]) {
  const previews = new Map<string, CatalogAsset['previews']>();
  const collectionPreviews = new Set<string>();
  const subpackAssets = new Map<string, number>();
  const subpackIds = new Set(packs.flatMap((pack) => pack.subpacks ?? []));
  for (const asset of assets) {
    const collection = asset.cardType === 'collection';
    const packId = asset.pack.id;
    if (
      (asset.previews.thumb || asset.previews.specimen) &&
      (!previews.has(packId) || (collection && !collectionPreviews.has(packId)))
    ) {
      previews.set(packId, asset.previews);
      if (collection) collectionPreviews.add(packId);
    }
    if (!subpackIds.size || collection) continue;
    const path = asset.id.replace(/^t\d:/u, '');
    for (let end = 0; end < path.length; end++) {
      if (path[end] !== '/' && path[end] !== '@') continue;
      const id = path.slice(0, end);
      if (subpackIds.has(id)) subpackAssets.set(id, (subpackAssets.get(id) ?? 0) + 1);
    }
  }
  return { previews, subpackAssets };
}
