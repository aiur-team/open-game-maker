import { catalogPreviewImage, catalogTileImage, type CatalogAsset, type CatalogSource } from '@ogm/asset-cards';

import { tileSource } from './media.js';

/** How many of a pack's assets are looked at, and how many pictures of each sort are tried. */
const SEEN = 100;
const TRIED = 3;

/** Assets that may stand for their pack: drawn ones first, then 2D originals, which take longer to find on disk. */
function candidates(catalogue: CatalogSource, pack: string): string[] {
  const seen: CatalogAsset[] = [];
  if (catalogue.snapshot) {
    for (const row of catalogue.snapshot.rows(pack)) {
      seen.push(row.full());
      if (seen.length === SEEN) break;
    }
  } else seen.push(...catalogue.assets.filter((asset) => asset.pack.id === pack).slice(0, SEEN));
  const drawn = seen.filter(catalogPreviewImage);
  const originals = seen.filter((asset) => !catalogPreviewImage(asset) && catalogTileImage(asset));
  return [...drawn.slice(0, TRIED), ...originals.slice(0, TRIED)].map(({ id }) => id);
}

/**
 * Where the catalogue serves a pack's tile: the pack's own preview, else a picture of one of its assets. The route
 * behind it decides who may see it. Nothing is copied or recorded, so an index rebuild can't lose it (#3653).
 */
export async function packTileUrl(
  root: string,
  catalogue: CatalogSource,
  pack: string,
  collection: string,
): Promise<string | null> {
  const tile = async (id: string) =>
    (await tileSource(root, catalogue, id)) ? `/api/catalog/assets/${encodeURIComponent(id)}/media/tile` : null;
  const own = await tile(collection);
  if (own) return own;
  for (const id of candidates(catalogue, pack)) {
    const found = await tile(id);
    if (found) return found;
  }
  return null;
}
