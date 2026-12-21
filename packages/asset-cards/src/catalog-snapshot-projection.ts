import type { CatalogAsset } from './catalog.js';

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
      thumb: asset.previews.thumb,
      specimen: asset.previews.specimen,
      diorama: asset.previews.diorama,
      sheet: asset.previews.sheet,
      ...(unindexed ? {} : { source: asset.previews.source, loop: asset.previews.loop, clip: asset.previews.clip }),
    },
    usedIn: [],
    clips: asset.clips.slice(0, 1),
  };
}
