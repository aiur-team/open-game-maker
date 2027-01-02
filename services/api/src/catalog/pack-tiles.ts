import { catalogPreviewImage, catalogTileImage, type CatalogAsset, type CatalogSource } from '@ogm/asset-cards';

import { showsArt } from './cover-check.js';
import { tileSource } from './media.js';

/** How many of a pack's assets are looked at, and how many pictures of each sort are tried: the first, then a spread. */
const SEEN = 100;
const FIRST = 3;
const SPREAD = 6;
const some = (assets: CatalogAsset[]): CatalogAsset[] => {
  const step = Math.ceil(assets.length / SPREAD);
  return [...new Set([...assets.slice(0, FIRST), ...assets.filter((_, index) => index % step === 0)])];
};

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
  return [...some(drawn), ...some(originals)].map(({ id }) => id);
}

/**
 * Where the catalogue serves a pack's tile: the pack's own preview, else a picture of one of its assets. One that shows
 * next to nothing of the art is taken only when the pack has no better one (#5287). The route behind it decides who may
 * see it. Nothing is copied or recorded, so an index rebuild can't lose it (#3653).
 */
export async function packTileUrl(
  root: string,
  catalogue: CatalogSource,
  pack: string,
  collection: string,
): Promise<string | null> {
  let plain: string | undefined;
  for (const id of [collection, ...candidates(catalogue, pack)]) {
    const source = await tileSource(root, catalogue, id);
    if (!source) continue;
    const url = `/api/catalog/assets/${encodeURIComponent(id)}/media/tile`;
    if (await showsArt(source.input)) return url;
    plain ??= url;
  }
  return plain ?? null;
}
