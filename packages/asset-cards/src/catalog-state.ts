import type { CatalogAsset } from './catalog.js';
import type { ResolvedCard } from './types.js';

export { rememberCatalogTaxonomy } from './catalog-taxonomy.js';
export const searchableStatus = new WeakMap<CatalogAsset, boolean>();
export const generatedSets = new WeakMap<CatalogAsset, string>();
export const catalogAssetVisible = (asset: CatalogAsset) => searchableStatus.get(asset) !== false;
export const sourceTop = (card: ResolvedCard, pack: string) =>
  card.library_root === `inspiration/${pack}` ? 'inspiration' : 'packs';

/** Existing search clients still use the old family label; taxonomy uses the explicit view instead. */
export function catalogStyle(card: ResolvedCard, collection?: ResolvedCard): string | null {
  return (
    card.resolved.style_family ??
    (card.resolved.set === 'smallscaleint' ||
    collection?.collection_info?.drawn_view === 'iso' ||
    card.collection_info?.drawn_view === 'iso'
      ? 'isometric-2d'
      : null)
  );
}
