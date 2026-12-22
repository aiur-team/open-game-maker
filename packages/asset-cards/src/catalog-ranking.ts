import { compareIds } from './catalog-ids.js';
import { preparedSearchRank, spreadTies, type PreparedSearchRank } from './search.js';
import type { CatalogAsset } from './catalog.js';

export type CatalogRank = ReturnType<typeof preparedSearchRank>;
export type RankedCatalogAsset = { asset: CatalogAsset; rank: CatalogRank };
const normalizedTitles = new WeakMap<CatalogAsset, string>();
const syntheticRanks = new Map<number, CatalogRank>();

export function compareCatalogRank(a: CatalogRank, b: CatalogRank): number {
  return b.tier - a.tier || b.score - a.score || a.collection - b.collection || b.status - a.status;
}

export function catalogRank(
  asset: CatalogAsset,
  prepared: PreparedSearchRank | undefined,
  words: string[],
  normalized: string[],
  tokens: (text: string) => string[],
): CatalogRank {
  const titleWords = asset.cardType === 'collection' && normalized.length > 1 ? tokens(asset.title) : [];
  const titleMatch = titleWords.length > 0 && normalized.every((word, index) => titleWords[index] === word);
  let title = normalizedTitles.get(asset);
  if (!prepared && words.length && title === undefined) {
    title = ` ${tokens(asset.title).join(' ')} `;
    normalizedTitles.set(asset, title);
  }
  if (!prepared) {
    const score = words.length ? 1 + normalized.filter((word) => title!.includes(` ${word} `)).length * 2 : 0;
    if (titleMatch) return { tier: 0.5, score, collection: 1, status: 2 };
    const existing = syntheticRanks.get(score);
    if (existing) return existing;
    const rank = { tier: 0, score, collection: 0, status: 2 };
    if (score <= 100) syntheticRanks.set(score, rank);
    return rank;
  }
  const rank = preparedSearchRank(prepared, words);
  if (titleMatch) rank.tier = 0.5;
  if (words.length && rank.score === 0) rank.score = 1;
  return rank;
}

function compareAssets(a: RankedCatalogAsset, b: RankedCatalogAsset): number {
  return compareCatalogRank(a.rank, b.rank) || compareIds(a.asset.id, b.asset.id);
}

function keepInPack(
  pack: RankedCatalogAsset[],
  row: RankedCatalogAsset,
  limit: number,
  compare: typeof compareAssets,
): void {
  if (pack.length === limit && compare(row, pack[pack.length - 1]!) >= 0) return;
  let start = 0;
  let end = pack.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (compare(row, pack[middle]!) < 0) end = middle;
    else start = middle + 1;
  }
  pack.splice(start, 0, row);
  if (pack.length > limit) pack.pop();
}

/** Count every match, but retain only rows that can still reach the first `limit` results. */
export function* rankCatalogMatches(
  assets: Iterable<CatalogAsset>,
  rank: (asset: CatalogAsset) => CatalogRank,
  worded: boolean,
  limit?: number,
  filter?: (asset: CatalogAsset) => boolean,
  count?: (asset: CatalogAsset) => void,
  orderedOffset?: number,
  project?: (asset: CatalogAsset) => CatalogAsset,
  alphabetical?: (a: CatalogAsset, b: CatalogAsset) => number,
): Generator<void, { ranked: RankedCatalogAsset[]; matches: Record<string, number>; total: number }> {
  const rows: RankedCatalogAsset[] = [];
  const packs = new Map<string, RankedCatalogAsset[]>();
  const matches: Record<string, number> = Object.create(null) as Record<string, number>;
  let total = 0;
  let processed = 0;
  const compare = alphabetical
    ? (a: RankedCatalogAsset, b: RankedCatalogAsset) =>
        alphabetical(a.asset, b.asset) || compareIds(a.asset.id, b.asset.id)
    : compareAssets;
  const row = (asset: CatalogAsset) => ({ rank: rank(asset), asset: project ? project(asset) : asset });
  for (const asset of assets) {
    if (++processed % 512 === 0) yield;
    if (filter && !filter(asset)) continue;
    count?.(asset);
    const id = asset.pack.id;
    matches[id] = (matches[id] ?? 0) + 1;
    total++;
    if (orderedOffset !== undefined) {
      if (total > orderedOffset && rows.length < limit!) rows.push(row(asset));
      // Only facets need every match. One match past the page is enough to know there is a next page.
      else if (!count && total > orderedOffset + limit!) break;
    } else if (limit === undefined) rows.push(row(asset));
    else if (limit > 0) {
      // A discarded row has `limit` predecessors from its own pack, even after ties alternate between packs.
      const key = worded ? id : '';
      let pack = packs.get(key);
      if (!pack) packs.set(key, (pack = []));
      keepInPack(pack, row(asset), limit, compare);
    }
  }
  if (orderedOffset !== undefined) return { ranked: rows, matches, total };
  const ordered = (limit === undefined ? rows : [...packs.values()].flat()).sort(compare);
  const ranked = worded
    ? spreadTies(
        ordered,
        (a, b) => compareCatalogRank(a.rank, b.rank) === 0,
        (row) => row.asset.pack.id,
      )
    : ordered;
  return { ranked, matches, total };
}
