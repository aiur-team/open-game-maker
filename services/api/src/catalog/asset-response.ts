import { extname } from 'node:path';

import {
  cardById,
  catalogStyleFamily,
  loadFamilies,
  toCatalogAsset,
  type CatalogAsset,
  type CatalogIndex,
} from '@ogm/asset-cards';
import { canonicalStyleFamily } from '@ogm/contracts';

import { tileImage } from './browse-media.js';
import type { CatalogSource } from './cache.js';
import { resolveCatalogMediaFile } from './media.js';
import { audioRole } from './waveforms.js';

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

/** Where a search found something, so that it can be narrowed without leaving the results. */
export const foundIn = (browser?: { categories: readonly { id: string; label: string; count: number }[] }) =>
  (browser?.categories ?? []).map(({ id, label, count }) => ({ id, label, count }));

/** A contact sheet is no cover: an audio pack's holds only waveforms, and the app draws its own art instead (#1693). */
export function audioCover(asset?: CatalogAsset): string | undefined {
  const { thumb, specimen, diorama } = asset?.previews ?? {};
  return asset && (thumb ?? specimen ?? diorama) ? tileThumbnail(asset) : undefined;
}

const packCovers = new WeakMap<CatalogIndex, Map<string, string>>();

/** The cover of a track's album. A saved catalogue already names it for every pack. */
export function packCover(catalog: CatalogSource, packId: string): string | undefined {
  if (catalog.snapshot) {
    const cover = catalog.snapshot.scope.audioArt.get(packId);
    return cover && audioCover(catalog.snapshot.asset(cover.id));
  }
  let covers = packCovers.get(catalog);
  if (!covers) {
    covers = new Map();
    for (const asset of catalog.assets) {
      if (asset.cardType !== 'collection' && (!audioRole(asset) || covers.has(asset.pack.id))) continue;
      const cover = audioCover(asset);
      if (cover) covers.set(asset.pack.id, cover);
    }
    packCovers.set(catalog, covers);
  }
  return covers.get(packId);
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
    ...(asset.sound ? { sound: asset.sound } : {}),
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

/** What an asset's page shows at once, and what it says about the original before it loads it. */
export async function originalOf(assetsRoot: string | undefined, source: CatalogSource, asset: CatalogAsset) {
  const file =
    assetsRoot && asset.previews.source
      ? await resolveCatalogMediaFile(assetsRoot, source, asset.id, 'source')
      : undefined;
  return {
    ...(tileImage(asset) ? { tile: tileThumbnail(asset) } : {}),
    ...(file ? { original: { format: extname(file.path).slice(1).toLowerCase(), bytes: file.bytes } } : {}),
  };
}

export function catalogAssetDetail(source: CatalogSource, id: string): CatalogAsset | undefined {
  loadFamilies();
  const asset = source.snapshot?.asset(id) ?? source.assets.find((item) => item.id === id);
  if (asset || !source.atlas) return asset;
  const card = cardById(source.atlas.root, source.atlas.cards, id);
  const pack = source.packs.find((item) => item.id === 'angais-pixel-art-atlas');
  return card && pack
    ? {
        ...toCatalogAsset(card, 'sprite', pack, source.atlas.cards.collections[card.collection ?? '']),
        usedIn: source.usedIn?.get(card.id) ?? [],
      }
    : undefined;
}
