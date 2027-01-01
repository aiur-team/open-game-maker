import { compareIds } from './catalog-ids.js';
import { catalogTileImage } from './catalog-media.js';
import { preparedSearchRank, spreadTies, wordRank, type PreparedSearchRank } from './search.js';
import { searchTokens, type CatalogAsset } from './catalog.js';

/** `picture`: a tile can show it, or it is a sound to play. An empty tile tells nobody what it found. */
export type CatalogRank = ReturnType<typeof preparedSearchRank> & { picture: number };
export type RankedCatalogAsset = { asset: CatalogAsset; rank: CatalogRank };
const normalizedTitles = new WeakMap<CatalogAsset, string>();
const syntheticRanks = new Map<number, CatalogRank>();

export function compareCatalogRank(a: CatalogRank, b: CatalogRank): number {
  return (
    b.tier - a.tier || b.score - a.score || b.picture - a.picture || a.collection - b.collection || b.status - a.status
  );
}

/** 1 when a tile can show it, or when it is a sound to play. */
export const catalogPicture = (asset: CatalogAsset): number =>
  Number(!!catalogTileImage(asset) || asset.kind === 'music' || asset.kind === 'sfx' || asset.kind === 'voice');

const packTexts = new Map<string, string>();
/** The words of a pack's id, with a space on both sides of each. */
export function packText(id: string): string {
  let text = packTexts.get(id);
  if (text === undefined) packTexts.set(id, (text = ` ${searchTokens(id).join(' ')} `));
  return text;
}

export function catalogRank(
  asset: CatalogAsset,
  prepared: PreparedSearchRank | undefined,
  words: string[],
  normalized: string[],
  tokens: (text: string) => string[],
): CatalogRank {
  // Without words the list keeps its stored order, which knows no pictures.
  const picture = words.length ? catalogPicture(asset) : 0;
  const titleWords = asset.cardType === 'collection' && normalized.length > 1 ? tokens(asset.title) : [];
  const titleMatch = titleWords.length > 0 && normalized.every((word, index) => titleWords[index] === word);
  let title = normalizedTitles.get(asset);
  if (!prepared && words.length && title === undefined) {
    title = ` ${tokens(asset.title).join(' ')} `;
    normalizedTitles.set(asset, title);
  }
  if (!prepared) {
    const { score } = wordRank([[3, title ?? '']], undefined, normalized, packText(asset.pack.id));
    if (titleMatch) return { tier: 0.5, score, picture, collection: 1, status: 2 };
    const key = score * 2 + picture / 2;
    const existing = syntheticRanks.get(key);
    if (existing) return existing;
    const rank = { tier: 0, score, picture, collection: 0, status: 2 };
    if (score <= 100) syntheticRanks.set(key, rank);
    return rank;
  }
  const rank = { ...preparedSearchRank(prepared, words, packText(asset.pack.id)), picture };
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
