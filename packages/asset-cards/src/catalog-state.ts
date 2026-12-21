import { canonicalStyleFamily } from '@ogm/contracts';

import type { CatalogAsset, CatalogQuery } from './catalog.js';
import { curatedStyleFamily, matchesStyleFamily, setFor } from './families.js';
import type { ResolvedCard } from './types.js';

export { rememberCatalogTaxonomy } from './catalog-taxonomy.js';
/** The style value that selects and counts assets with no style family. */
export const NO_STYLE = 'none';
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

export function inGameLock(query: CatalogQuery, packId: string, style: string | null, ownSet?: string): boolean {
  const set = query.gameSets?.length ? (setFor(packId)?.id ?? ownSet) : undefined;
  const pinned = Boolean(query.gamePacks?.includes(packId) || (set && query.gameSets?.includes(set)));
  if (query.gameFamily && !matchesStyleFamily(packId, style, query.gameFamily, pinned)) return false;
  if (!query.gameSets?.length || style === 'any') return true;
  return pinned;
}

/** Public family labels and facets use current curation; the stored asset retains its original tag for legacy locks. */
export function catalogStyleFamily(asset: CatalogAsset): string | null {
  const pack = asset.kind === 'tool' && asset.cardType !== 'collection' ? undefined : asset.pack.id;
  return curatedStyleFamily(pack, asset.style) ?? null;
}

export function catalogStyleFamilies(asset: CatalogAsset, toolStyles?: readonly string[] | null): Set<string> {
  return new Set([catalogStyleFamily(asset) ?? NO_STYLE, ...(toolStyles ?? []).map(canonicalStyleFamily)]);
}

/** Keep filters for retired IDs usable while matching visual packs by current curation. */
export function catalogStylesMatch(
  asset: CatalogAsset,
  styles: readonly string[],
  toolStyles?: readonly string[] | null,
): boolean {
  const own = catalogStyleFamily(asset);
  return styles.some((style) => {
    const wanted = canonicalStyleFamily(style);
    return (
      canonicalStyleFamily(own ?? NO_STYLE) === wanted ||
      toolStyles?.some((tag) => canonicalStyleFamily(tag) === wanted)
    );
  });
}
