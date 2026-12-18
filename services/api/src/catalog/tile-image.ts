import type { CatalogAsset } from '@ogm/asset-cards';

/** 2D kinds whose in-game source is itself the picture; the tile route encodes it on the host. */
const SOURCE_TILE_KINDS = new Set(['sprite', 'tile', 'ui-kit', 'sheet', 'effect', 'texture']);

/** The media reference a catalogue tile is made from, or undefined when the asset has no picture. */
export function tileImage(asset: Pick<CatalogAsset, 'kind' | 'previews'>): string | undefined {
  const { previews, kind } = asset;
  return (
    previews.thumb ??
    previews.specimen ??
    previews.diorama ??
    previews.sheet ??
    (kind && SOURCE_TILE_KINDS.has(kind) ? previews.source : undefined)
  );
}
