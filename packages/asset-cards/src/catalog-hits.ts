import type { DatabaseSync } from 'node:sqlite';

import { decodeCatalogCursor } from './catalog-cursor.js';
import { browserPathsMeta, currentBrowserPaths } from './catalog-browser-snapshot.js';
import { catalogueFtsMatch } from './catalog-fts-query.js';
import { catalogBrowserPath, type BrowserNode } from './catalog-browser.js';
import type { BrowserAggregateState } from './catalog-browser-aggregate.js';
import { catalogPicture, compareCatalogRank, packText, type CatalogRank } from './catalog-ranking.js';
import { spreadTies, wordRank } from './search.js';
import {
  catalogBrowseStats,
  catalogSearchState,
  kindMatches,
  searchCatalogPageAsync,
  searchTokens,
  type CatalogAsset,
  type CatalogIndex,
  type CatalogQuery,
} from './catalog.js';
import { loadPackTags } from './pack-tags.js';
import type { CatalogKind } from './catalog-kind.js';

/**
 * What a search of the browser reads of every asset it finds, apart from the rest of the row: `house` finds 30,000, and
 * parsing each of them took seconds. Snapshots from before this table answer as they did until the next rebuild.
 */
const HITS_VERSION = '1';
type Hit = { position: number; pack: number; kind: string; path: number; flags: number; title: string; about: string };
type Lists = { packs: string[]; paths: BrowserNode[][] };

/** The flags of a hit: in-game 1, picture 2, then the character tier and the card's status. */
const flagsOf = (inGame: boolean, picture: number, tier: number, status: number) =>
  Number(inGame) | (picture << 1) | (tier << 2) | (status << 4);

const currentHits = (meta: Record<string, string | undefined>) => meta.hits === HITS_VERSION;

/** Write the hits of a snapshot, and return the meta entries that explain their numbers. */
function writeHits(db: DatabaseSync, assets: Iterable<CatalogAsset>): Record<string, string> {
  db.exec(`CREATE TABLE hits (position INTEGER PRIMARY KEY, pack INTEGER NOT NULL, kind TEXT NOT NULL,
    path INTEGER NOT NULL, flags INTEGER NOT NULL, title TEXT NOT NULL, about TEXT NOT NULL)`);
  const put = db.prepare('INSERT INTO hits VALUES (?, ?, ?, ?, ?, ?, ?)');
  const numbers = () => {
    const known = new Map<string, number>();
    return (key: string) => known.get(key) ?? (known.set(key, known.size), known.size - 1);
  };
  const [packNumber, pathNumber] = [numbers(), numbers()];
  const lists: Lists = { packs: [], paths: [] };
  let position = -1;
  for (const asset of assets) {
    position++;
    if (asset.cardType === 'collection' || catalogSearchState.searchableStatus.get(asset) === false) continue;
    const rank = catalogSearchState.rankDocuments.get(asset);
    const path = catalogBrowserPath(asset, catalogSearchState.generatedSets.get(asset), false);
    const [pack, at] = [packNumber(asset.pack.id), pathNumber(JSON.stringify(path))];
    lists.packs[pack] = asset.pack.id;
    lists.paths[at] = path;
    const title = rank?.fields[0]?.[1].trim() ?? searchTokens(asset.title).join(' ');
    // Objects, moods and a character's names; the last only count towards its tier.
    const about = rank ? [rank.fields[1]?.[1], rank.fields[2]?.[1], [...rank.names].join(' ')] : [];
    put.run(
      position,
      pack,
      asset.kind ?? '',
      at,
      flagsOf(asset.rights.uses.includes('in-game'), catalogPicture(asset), rank?.tier ?? 0, rank?.status ?? 2),
      title,
      about.some((text) => text?.trim()) ? about.map((text) => text?.trim() ?? '').join('\n') : '',
    );
  }
  return { hits: HITS_VERSION, hitLists: JSON.stringify(lists) };
}

/** Everything a snapshot keeps for the browser: its levels, and the hits of its searches. */
export const browserTablesMeta = (db: DatabaseSync, assets: readonly CatalogAsset[], packs: CatalogIndex['packs']) => ({
  ...browserPathsMeta(db, assets, packs),
  ...writeHits(db, assets),
});
export const currentTables = (meta: Record<string, string | undefined>) =>
  currentBrowserPaths(meta) && currentHits(meta);

const ANSWERED = new Set(
  'words browse pack packs kinds use tag allowedIds allowedPacks excludedIds'.split(' ') as (keyof CatalogQuery)[],
);

/** Words in the browser, down to a look (`visual/pixel`). Deeper pages have old names, and read few rows anyway. */
function answers({ browse, use, ...query }: CatalogQuery): boolean {
  return (
    !!browse &&
    (browse.mode === 'results' || browse.mode === 'facets') &&
    browse.path.length <= 2 &&
    !browse.view &&
    !browse.sort &&
    (use === undefined || use === 'in-game') &&
    Object.entries(query).every(([key, value]) => value === undefined || ANSWERED.has(key as keyof CatalogQuery))
  );
}

/** Which hits a query keeps. The same checks as the shared catalogue filter, on the numbers of a hit. */
function hitFilter(query: CatalogQuery, { packs, paths }: Lists, idOf: (position: number) => string) {
  const wanted = query.packs?.length ? query.packs : query.pack ? [query.pack] : undefined;
  const tagged = query.tag && new Set((loadPackTags() as Record<string, string[] | undefined>)[query.tag]);
  const open = packs.map((id) => (!wanted || wanted.includes(id)) && (!tagged || tagged.has(id)));
  const limited = query.allowedIds !== undefined || query.allowedPacks !== undefined;
  const whole = packs.map((id) => !limited || !!query.allowedPacks?.includes(id));
  const ids = new Set(query.allowedIds ?? []);
  const excluded = new Set(query.excludedIds ?? []);
  const inPath = paths.map((path) => query.browse!.path.every((id, index) => path[index]?.id === id));
  const kinds = query.kinds?.length ? query.kinds : undefined;
  return (hit: Hit) =>
    open[hit.pack]! &&
    inPath[hit.path]! &&
    (query.use !== 'in-game' || (hit.flags & 1) === 1) &&
    (!kinds || kinds.some((kind) => kindMatches(kind, hit.kind as CatalogKind))) &&
    (whole[hit.pack]! || (ids.size > 0 && ids.has(idOf(hit.position)))) &&
    (!excluded.size || !excluded.has(idOf(hit.position)));
}

const SKIPPED = { id: '', title: '', kind: null, pack: { id: '' }, previews: {} } as unknown as CatalogAsset;

/** One page of a browser search from the hits alone; only the assets of the page itself are read in full. */
export function hitsSearch(db: DatabaseSync, meta: Record<string, string | undefined>, source: CatalogIndex) {
  if (!currentHits(meta)) return;
  const lists = JSON.parse(meta.hitLists!) as Lists;
  const id = db.prepare('SELECT id FROM rows WHERE position = ?');
  const idOf = (position: number) => (id.get(position) as { id: string }).id;
  return async (
    query: CatalogQuery,
    limit: number,
    cursor: string | undefined,
    includeFacets: boolean,
    read: (position: number) => CatalogAsset,
  ) => {
    const tokens = [...new Set(searchTokens(query.words ?? ''))];
    if (!tokens.length || !answers(query)) return;
    const offset = cursor ? (decodeCatalogCursor(cursor)?.ordinary ?? 0) : 0;
    const keeps = hitFilter(query, lists, idOf);
    const found: { position: number; pack: number; rank: CatalogRank }[] = [];
    const { stats } = catalogBrowseStats();
    const categories = new Map<string, { node: BrowserNode; count: number; packIds: Set<string> }>();
    const depth = query.browse!.path.length;
    let trail: BrowserNode[] = [];
    const rows = db
      .prepare('SELECT hits.* FROM words CROSS JOIN hits ON hits.position = words.rowid WHERE words MATCH ?')
      .iterate(catalogueFtsMatch(tokens, query)) as Iterable<Hit>;
    let seen = 0;
    for (const hit of rows) {
      if (++seen % 2048 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
      if (!keeps(hit)) continue;
      const pack = lists.packs[hit.pack]!;
      const [objects, moods, names] = hit.about ? hit.about.split('\n') : [];
      const fields: [number, string][] = [[3, ` ${hit.title} `]];
      if (objects) fields.push([2, ` ${objects} `]);
      if (moods) fields.push([2, ` ${moods} `]);
      const tier = (hit.flags >> 2) & 3;
      const rank = wordRank(fields, tier && names ? { tier, names: ` ${names} ` } : undefined, tokens, packText(pack));
      const more = { picture: (hit.flags >> 1) & 1, collection: 0, status: hit.flags >> 4 };
      found.push({ position: hit.position, pack: hit.pack, rank: { ...rank, ...more } });
      stats.total++;
      stats.matches[pack] = (stats.matches[pack] ?? 0) + 1;
      const path = lists.paths[hit.path]!;
      trail = path;
      const node = path[depth];
      if (!node) continue;
      let category = categories.get(node.id);
      if (!category) categories.set(node.id, (category = { node, count: 0, packIds: new Set() }));
      category.count++;
      category.packIds.add(pack);
    }
    stats.facets.pack = { ...stats.matches };
    found.sort((a, b) => compareCatalogRank(a.rank, b.rank) || a.position - b.position);
    const ordered = spreadTies(
      found,
      (a, b) => compareCatalogRank(a.rank, b.rank) === 0,
      (hit) => String(hit.pack),
    );
    // The shared page function merges the atlas and makes the cursor. It counts the results before this page.
    const page = ordered.slice(offset, offset + limit).map(({ position }) => read(position));
    const before = Array<CatalogAsset>(Math.min(offset, ordered.length)).fill(SKIPPED);
    const browser: BrowserAggregateState = {
      trail: trail.slice(0, depth),
      views: [],
      categories: [...categories.values()].map(({ node, count, packIds }) => ({
        ...node,
        count,
        packs: 0,
        samples: [],
        packIds: [...packIds],
        representatives: [],
      })),
    };
    return searchCatalogPageAsync(
      source,
      query,
      limit,
      cursor,
      includeFacets,
      [...before, ...page],
      false,
      stats,
      undefined,
      browser,
    );
  };
}
