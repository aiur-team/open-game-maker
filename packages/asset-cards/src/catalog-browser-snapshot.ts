import type { DatabaseSync } from 'node:sqlite';

import { browserPackAliases, catalogBrowserPath, type BrowserCategory } from './catalog-browser.js';
import { catalogBrowserAggregate, type BrowserAggregateState } from './catalog-browser-aggregate.js';
import { generatedSets } from './catalog-state.js';
import {
  catalogBrowseStats,
  searchCatalogPageAsync,
  type CatalogAsset,
  type CatalogBrowseStats,
  type CatalogIndex,
  type CatalogPack,
  type CatalogQuery,
} from './catalog.js';

type SavedCategory = Omit<BrowserCategory, 'samples'> & {
  samples: number[];
  packIds: string[];
  representatives: [string, number][];
};
type SavedBrowser = Omit<BrowserAggregateState, 'categories'> & { categories: SavedCategory[] };
type SavedPath = { stats: CatalogBrowseStats; browser: SavedBrowser };
export type SavedBrowserPaths = { all: Record<string, SavedPath>; game: Record<string, SavedPath> };

/** Saved summaries cover category navigation through the set (`visual/pixel/smallscaleint`). */
export const BROWSER_PATH_DEPTH = '3';
const BROWSER_SAMPLE_VERSION = '2';
export const CLASSIFICATION_PROJECTION_VERSION = '2';

/** Older snapshots stay readable, but the host index check rebuilds them so set pages stop scanning. */
export function currentBrowserPaths(meta: Record<string, string | undefined>): boolean {
  return (
    Boolean(meta.browserPaths) &&
    meta.browserPathDepth === BROWSER_PATH_DEPTH &&
    meta.browserSampleVersion === BROWSER_SAMPLE_VERSION &&
    meta.classificationProjection === CLASSIFICATION_PROJECTION_VERSION
  );
}

/** Precompute the ordinary rows in browse order; Atlas remains live and is merged at request time. */
export function buildBrowserPaths(
  db: DatabaseSync,
  assets: readonly CatalogAsset[],
  packs: readonly CatalogPack[],
): SavedBrowserPaths {
  const positions = new WeakMap<CatalogAsset, number>();
  const packTitles = new Map(packs.map(({ id, title }) => [id, title]));
  let position = 0;
  const remember = (asset: CatalogAsset) => positions.set(asset, position);
  const scopes = ['all', 'game'] as const;
  type Accumulator = {
    stats: ReturnType<typeof catalogBrowseStats>;
    browser: ReturnType<typeof catalogBrowserAggregate>;
  };
  const accumulators = Object.fromEntries(scopes.map((scope) => [scope, new Map<string, Accumulator>()])) as Record<
    (typeof scopes)[number],
    Map<string, Accumulator>
  >;
  const accumulator = (scope: (typeof scopes)[number], path: string[]) => {
    const key = path.join('/');
    let found = accumulators[scope].get(key);
    if (!found)
      accumulators[scope].set(
        key,
        (found = {
          stats: catalogBrowseStats(),
          browser: catalogBrowserAggregate({ path, mode: 'categories' }, undefined, remember),
        }),
      );
    return found;
  };
  for (const scope of scopes)
    for (const group of ['', 'visual', 'audio', 'animation', 'vfx', 'tools']) accumulator(scope, group ? [group] : []);
  const rows = db.prepare('SELECT position FROM rows WHERE browse > 0 ORDER BY collection, status DESC, position');
  for (const row of rows.iterate() as Iterable<{ position: number }>) {
    position = row.position;
    const asset = assets[position]!;
    if (asset.cardType === 'collection') continue;
    const path = catalogBrowserPath(asset, generatedSets.get(asset), false);
    const branch = path[0]?.id;
    if (branch === 'tools' && path[1]) path[1] = { ...path[1], label: packTitles.get(asset.pack.id) ?? asset.pack.id };
    const prefixes = [[], ...(branch && accumulators.all.has(branch) ? [[branch]] : [])];
    if (prefixes.length > 1 && path[1]) prefixes.push([branch!, path[1].id]);
    if (path.length > 3) prefixes.push(path.slice(0, 3).map(({ id }) => id));
    const aliases = browserPackAliases(asset, path);
    for (const scope of asset.rights.uses.includes('in-game') ? scopes : (['all'] as const)) {
      for (const prefix of prefixes) {
        const { stats, browser } = accumulator(scope, prefix);
        stats.add(asset);
        browser.add(asset, 1, undefined, path);
      }
      for (const alias of aliases) {
        const { stats, browser } = accumulator(
          scope,
          alias.slice(0, 3).map(({ id }) => id),
        );
        stats.add(asset);
        browser.add(asset, 1, undefined, alias);
      }
    }
  }
  const positionOf = (asset: CatalogAsset): number => {
    const found = positions.get(asset);
    if (found === undefined) throw new Error('Browser sample is missing its snapshot position');
    return found;
  };
  return Object.fromEntries(
    scopes.map((scope) => [
      scope,
      Object.fromEntries(
        [...accumulators[scope]].flatMap(([key, { stats, browser }]) => {
          const state = browser.state();
          // A leaf page lists its assets, which a summary cannot answer; it keeps the row scan.
          if (key.includes('/') && !state.categories.length) return [];
          return [
            [
              key,
              {
                stats: stats.stats,
                browser: {
                  ...state,
                  categories: state.categories.map(({ samples, representatives, ...category }) => ({
                    ...category,
                    samples: samples.map(positionOf),
                    representatives: representatives.map(([id, asset]) => [id, positionOf(asset)]),
                  })),
                },
              },
            ],
          ];
        }),
      ),
    ]),
  ) as SavedBrowserPaths;
}

/** The snapshot meta entries for the saved summaries and the depth they cover. */
export function browserPathsMeta(db: DatabaseSync, assets: readonly CatalogAsset[], packs: readonly CatalogPack[]) {
  return {
    browserPaths: JSON.stringify(buildBrowserPaths(db, assets, packs)),
    browserPathDepth: BROWSER_PATH_DEPTH,
    browserSampleVersion: BROWSER_SAMPLE_VERSION,
  };
}

/** Only queries whose filters are represented by the saved summary may skip the row scan. */
function savedBrowserPath(paths: SavedBrowserPaths | undefined, query: CatalogQuery): SavedPath | undefined {
  const { browse, use, kinds, ...filters } = query;
  if (
    !paths ||
    !browse ||
    (browse.mode !== 'categories' && browse.mode !== 'facets') ||
    browse.path.length > Number(BROWSER_PATH_DEPTH) ||
    browse.view
  )
    return;
  if (use !== undefined && use !== 'in-game') return;
  if (Object.values(filters).some((value) => value !== undefined)) return;
  const scope = paths[use === 'in-game' ? 'game' : 'all'];
  const path = browse.path.join('/');
  const saved = Object.prototype.hasOwnProperty.call(scope, path) ? scope[path] : undefined;
  if (!saved || !kinds?.length) return saved;
  // A kinds filter that hides nothing on this path still matches its summary.
  const hides = ([kind, count]: [string, number]) => count > 0 && !kinds.some((value) => value === kind);
  return Object.entries(saved.stats.facets.kind ?? {}).some(hides) ? undefined : saved;
}

/** Answer a represented browse page from its saved summary; Atlas is still merged live. */
export function savedBrowserPage(
  paths: SavedBrowserPaths | undefined,
  source: CatalogIndex,
  query: CatalogQuery,
  limit: number,
  read: (position: number) => CatalogAsset,
): ReturnType<typeof searchCatalogPageAsync> | undefined {
  const saved = savedBrowserPath(paths, query);
  if (!saved) return;
  const browser = restoreBrowserPath(saved.browser, read);
  return searchCatalogPageAsync(source, query, limit, undefined, true, [], true, saved.stats, undefined, browser);
}

/**
 * The packs that can hold rows below the saved levels (`visual/lowpoly/<pack>`), from the parent's saved summary, so
 * opening a pack reads its own rows and not the whole library. Undefined when the summaries cannot tell.
 */
function browsePathPacks(paths: SavedBrowserPaths | undefined, query: CatalogQuery): string[] | undefined {
  const path = query.browse?.path ?? [];
  if (!paths || path.length < 2) return;
  // Pack narrowing still uses the parent of the opened set/pack, including on legacy snapshots.
  const depth = Math.min(path.length - 1, 2);
  const parent = path.slice(0, depth).join('/');
  const saved = Object.prototype.hasOwnProperty.call(paths.all, parent) ? paths.all[parent] : undefined;
  if (!saved) return;
  const id = path[depth]!;
  const category = saved.browser.categories.find((item) => item.id === id);
  // A pack that curation moved into a set keeps its old path (`browserPathForQuery`), which no summary lists.
  // A pack of effects that left Visual is only in the summary of the page that held it.
  const own = path.slice(0, 3).join('/');
  const moved = Object.prototype.hasOwnProperty.call(paths.all, own) ? paths.all[own] : undefined;
  const packs = [category, ...(moved?.browser.categories ?? [])].flatMap((item) => item?.packIds ?? []);
  return [...new Set([...packs, id])];
}

/** Narrow an opened pack and game allowlists in SQLite before hydrating rows; the shared filter still checks them. */
export function restrictRows(
  query: CatalogQuery,
  paths: SavedBrowserPaths | undefined,
  conditions: string[],
  parameters: string[],
): void {
  const opened = browsePathPacks(paths, query);
  if (opened) {
    conditions.push(`rows.pack IN (${opened.map(() => '?').join(', ')})`);
    parameters.push(...opened);
  }
  if (query.allowedIds === undefined && query.allowedPacks === undefined) return;
  const ids = query.allowedIds ?? [];
  const packs = query.allowedPacks ?? [];
  if (ids.length + packs.length > 30_000) return;
  const alternatives: string[] = [];
  for (const [column, values] of [
    ['rows.id', ids],
    ['rows.pack', packs],
  ] as const) {
    if (!values.length) continue;
    alternatives.push(`${column} IN (${values.map(() => '?').join(', ')})`);
    parameters.push(...values);
  }
  conditions.push(alternatives.length ? `(${alternatives.join(' OR ')})` : '0');
}

/** Small allowlists can sort their lean rows directly without retaining a large catalogue in SQLite's sort. */
export function smallAllowedQuery(query: CatalogQuery, packCounts: Record<string, number>): boolean {
  if (query.allowedIds === undefined && query.allowedPacks === undefined) return false;
  const packs = (query.allowedPacks ?? []).reduce(
    (sum, pack) => sum + (Object.prototype.hasOwnProperty.call(packCounts, pack) ? (packCounts[pack] ?? 0) : 0),
    0,
  );
  return (query.allowedIds?.length ?? 0) + packs <= 30_000;
}

export function restoreBrowserPath(
  saved: SavedBrowser,
  read: (position: number) => CatalogAsset,
): BrowserAggregateState {
  const assets = new Map<number, CatalogAsset>();
  const asset = (position: number) => {
    let found = assets.get(position);
    if (!found) assets.set(position, (found = read(position)));
    return found;
  };
  return {
    ...saved,
    categories: saved.categories.map(({ samples, representatives, ...category }) => ({
      ...category,
      samples: samples.map(asset),
      representatives: representatives.map(([id, position]) => [id, asset(position)]),
    })),
  };
}
