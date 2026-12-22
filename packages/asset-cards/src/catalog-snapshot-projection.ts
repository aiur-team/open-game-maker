import type { CatalogAsset } from './catalog.js';
import { catalogSourceTileKind } from './catalog-media.js';

export const LEAN_REDUCED = ['tags', 'previews', 'usedIn', 'clips', 'pack'];

/** Only what filtering and ranking read; media, clips and the card load for the final page alone. */
export function leanOf(asset: CatalogAsset): CatalogAsset {
  const {
    id,
    title,
    kind,
    cardType,
    kinds,
    pack,
    license,
    rights,
    aiGenerated,
    style,
    povFit,
    genres,
    type,
    unindexed,
    rigId,
    targetRigId,
  } = asset;
  const { thumb, specimen, diorama, sheet } = asset.previews;
  // Recovered cards can have only a raster source. Keep it for live browser sample selection.
  const source =
    !unindexed || (catalogSourceTileKind(kind) && !(thumb || specimen || diorama || sheet))
      ? asset.previews.source
      : undefined;
  return {
    id,
    title,
    kind,
    ...(cardType ? { cardType } : {}),
    ...(kinds ? { kinds } : {}),
    ...(unindexed ? { unindexed } : {}),
    ...(rigId ? { rigId } : {}),
    ...(targetRigId ? { targetRigId } : {}),
    pack: { id: pack.id } as CatalogAsset['pack'],
    license,
    rights,
    aiGenerated,
    style,
    ...(povFit ? { povFit } : {}),
    ...(genres ? { genres } : {}),
    ...(type ? { type } : {}),
    tags: [],
    previews: {
      thumb,
      specimen,
      diorama,
      sheet,
      source,
      ...(unindexed ? {} : { loop: asset.previews.loop, clip: asset.previews.clip }),
    },
    usedIn: [],
    clips: asset.clips.slice(0, 1),
  };
}
