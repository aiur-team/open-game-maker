import { isBrowserAudio } from './catalog-browser.js';
import type { CatalogAsset, CatalogPack } from './catalog.js';

export function catalogScopeDetails(assets: Iterable<CatalogAsset>, packs: readonly CatalogPack[]) {
  const previews = new Map<string, CatalogAsset['previews']>();
  const collectionPreviews = new Set<string>();
  const audioArt = new Map<string, Pick<CatalogAsset, 'id' | 'kind'>>();
  const subpackAssets = new Map<string, number>();
  const subpackIds = new Set(packs.flatMap((pack) => pack.subpacks ?? []));
  for (const asset of assets) {
    const collection = asset.cardType === 'collection';
    const packId = asset.pack.id;
    const { thumb, specimen, diorama, sheet, source, loop, clip } = asset.previews;
    const hasImage = thumb || specimen || diorama || sheet;
    if (hasImage && (!previews.has(packId) || (collection && !collectionPreviews.has(packId)))) {
      previews.set(packId, asset.previews);
      if (collection) collectionPreviews.add(packId);
    }
    if (hasImage && (collection || (isBrowserAudio(asset) && (source || loop || clip) && !audioArt.has(packId))))
      audioArt.set(packId, { id: asset.id, kind: asset.kind });
    if (!subpackIds.size || collection) continue;
    const path = asset.id.replace(/^t\d:/u, '');
    for (let end = 0; end < path.length; end++) {
      if (path[end] !== '/' && path[end] !== '@') continue;
      const id = path.slice(0, end);
      if (subpackIds.has(id)) subpackAssets.set(id, (subpackAssets.get(id) ?? 0) + 1);
    }
  }
  return { previews, subpackAssets, audioArt };
}
