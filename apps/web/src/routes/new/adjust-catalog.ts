import { apiUrl } from '../../lib/api/origin';
import { ApiError } from '../../lib/api/client';
import { catalogueTilePage, type Asset, type CatalogueAssetTile, type Page } from '../catalogue/api';

export type AdjustAsset = Asset & { cardType?: 'collection' };
export type AdjustPage = Omit<Page, 'assets'> & { assets: AdjustAsset[] };

export type AdjustCatalogFilters = {
  kind?: string;
  style?: string;
  pack?: string;
  query?: string;
  limit?: number;
  allowAiGenerated: boolean;
};

/** The server unions games across packs, so a game using two assets still counts once. */
export async function fetchAdjustUsage(
  packIds: readonly string[],
  allowAiGenerated: boolean,
  signal?: AbortSignal,
): Promise<number> {
  if (!packIds.length) return 0;
  const params = new URLSearchParams();
  for (const id of [...new Set(packIds)].sort()) params.append('pack', id);
  if (!allowAiGenerated) params.set('aiGenerated', 'false');
  const response = await fetch(apiUrl(`/api/catalog/usage?${params}`), { credentials: 'include', signal });
  if (!response.ok) throw new ApiError(response.status, 'Catalogue usage unavailable');
  return ((await response.json()) as { count: number }).count;
}

/** Match either choice within each axis, then intersect the world and vibe packs. */
export async function fetchAdjustMatches(
  kind: string,
  worlds: readonly string[],
  vibes: readonly string[],
  allowAiGenerated: boolean,
  signal?: AbortSignal,
): Promise<string[]> {
  const kinds = kind === 'sprite' ? ['sprite', 'sheet', 'tile'] : [kind];
  const axes = worlds.length && vibes.length ? [worlds, vibes] : [worlds.length ? worlds : vibes];
  const jobs = axes.flatMap((terms, axis) =>
    kinds.flatMap((assetKind) => (terms.length ? terms : ['']).map((term) => ({ axis, assetKind, term }))),
  );
  const found = axes.map(() => new Set<string>());
  for (let offset = 0; offset < jobs.length; offset += 4) {
    const batch = jobs.slice(offset, offset + 4);
    const pages = await Promise.all(
      batch.map(({ assetKind, term }) =>
        fetchAdjustPage(
          { kind: assetKind, query: term.trim().slice(0, 200), allowAiGenerated, limit: 1 },
          undefined,
          signal,
        ),
      ),
    );
    pages.forEach((page, index) => {
      for (const [id, count] of Object.entries(page.facets?.pack ?? {}))
        if (count > 0) found[batch[index]!.axis]!.add(id);
    });
  }
  const worldPacks = found[0]!;
  if (found.length === 1) return [...worldPacks].sort();
  const vibePacks = found[1]!;
  return [...vibePacks].filter((id) => worldPacks.has(id)).sort();
}

/** Adjust only offers assets the game is allowed to use. */
export async function fetchAdjustPage(
  filters: AdjustCatalogFilters,
  cursor?: string,
  signal?: AbortSignal,
): Promise<AdjustPage> {
  const params = new URLSearchParams({ use: 'in-game', limit: String(filters.limit ?? 100) });
  if (filters.kind) params.set('kind', filters.kind);
  if (filters.style) params.set('style', filters.style);
  if (filters.pack) params.set('pack', filters.pack);
  if (filters.query) params.set('q', filters.query);
  if (!filters.allowAiGenerated) params.set('aiGenerated', 'false');
  if (cursor) params.set('cursor', cursor);
  const response = await fetch(apiUrl(`/api/catalog/assets?${params}`), { credentials: 'include', signal });
  if (!response.ok) throw new ApiError(response.status, 'Catalogue unavailable');
  return response.json() as Promise<AdjustPage>;
}

export function iterateAdjustAssets(filters: AdjustCatalogFilters, signal?: AbortSignal) {
  return iteratePages((cursor) => fetchAdjustPage(filters, cursor, signal));
}

export function iterateAdjustPackTiles(pack: string, allowAiGenerated: boolean, signal?: AbortSignal) {
  const filters = { pack, use: 'in-game', ...(allowAiGenerated ? {} : { aiGenerated: 'false' as const }) };
  return iteratePages((cursor) => catalogueTilePage(filters, cursor, signal, 100));
}

/** Consume the complete iterator before saving; repeated cursors fail instead of silently truncating a group. */
async function* iteratePages<T extends CatalogueAssetTile>(
  load: (cursor?: string) => Promise<{ assets: T[]; nextCursor: string | null }>,
) {
  const cursors = new Set<string>();
  const assetIds = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await load(cursor);
    for (const asset of page.assets) {
      if (assetIds.has(asset.id)) continue;
      assetIds.add(asset.id);
      yield asset;
    }
    cursor = page.nextCursor ?? undefined;
    if (cursor && cursors.has(cursor)) throw new Error('Catalogue cursor repeated');
    if (cursor) cursors.add(cursor);
  } while (cursor);
}
