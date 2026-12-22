import { catalogStyleFamily, type CatalogAsset } from '@ogm/asset-cards';
import { canonicalStyleFamily } from '@ogm/contracts';

import { tileImage } from './browse-media.js';

/** The API exposes the curated look while retaining historical tags in the index for saved locks. */
export function assetResponse(asset: CatalogAsset): CatalogAsset {
  return {
    ...asset,
    style: catalogStyleFamily(asset),
    ...(asset.toolStyles ? { toolStyles: [...new Set(asset.toolStyles.map(canonicalStyleFamily))] } : {}),
  };
}

/** The in-game grid needs neither detailed previews nor animation and source metadata. */
export function tileThumbnail({ id, kind }: Pick<CatalogAsset, 'id' | 'kind'>): string {
  return `/api/catalog/assets/${encodeURIComponent(id)}/media/tile${kind !== 'model' ? '?pixel=1' : ''}`;
}

/** A contact sheet is no cover: an audio pack's holds only waveforms, and the app draws its own art instead (#1693). */
export function audioCover(asset?: CatalogAsset): string | undefined {
  const { thumb, specimen, diorama } = asset?.previews ?? {};
  return asset && (thumb ?? specimen ?? diorama) ? tileThumbnail(asset) : undefined;
}

export function tileAsset(asset: CatalogAsset) {
  return {
    id: asset.id,
    title: asset.title,
    kind: asset.kind,
    ...(asset.cardType ? { cardType: asset.cardType } : {}),
    pack: { id: asset.pack.id, title: asset.pack.title },
    license: asset.license,
    rights: { uses: asset.rights.uses, attribution: asset.rights.attribution },
    usedIn: asset.usedIn,
    previews: tileImage(asset) ? { thumb: tileThumbnail(asset) } : {},
  };
}

/** Editor grids need only enough extra metadata to validate the server-filtered candidates. */
export function editorTileAsset(asset: CatalogAsset) {
  const tile = tileAsset(asset);
  return {
    ...tile,
    ...(asset.unindexed ? { unindexed: true } : {}),
    ...(asset.rigId ? { rigId: asset.rigId } : {}),
    ...(asset.targetRigId ? { targetRigId: asset.targetRigId } : {}),
    ...(asset.clips.length ? { clips: asset.clips.slice(0, 1) } : {}),
    previews: { ...tile.previews, ...(asset.previews.source ? { source: asset.previews.source } : {}) },
  };
}
