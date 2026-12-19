import type { DatabaseSync } from 'node:sqlite';

import { catalogBrowserPath, type BrowserCategory } from './catalog-browser.js';
import { catalogBrowserAggregate, type BrowserAggregateState } from './catalog-browser-aggregate.js';
import { generatedSets } from './catalog-state.js';
import {
  catalogBrowseStats,
  type CatalogAsset,
  type CatalogBrowseStats,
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
  const groups = ['', 'visual', 'audio', 'animation', 'tools'];
  const scopes = ['all', 'game'] as const;
  const accumulators = Object.fromEntries(
    scopes.map((scope) => [
      scope,
      Object.fromEntries(
        groups.map((group) => [
          group,
          {
            stats: catalogBrowseStats(),
            browser: catalogBrowserAggregate({ path: group ? [group] : [], mode: 'categories' }, undefined, remember),
          },
        ]),
      ),
    ]),
  ) as Record<
    (typeof scopes)[number],
    Record<
      string,
      {
        stats: ReturnType<typeof catalogBrowseStats>;
        browser: ReturnType<typeof catalogBrowserAggregate>;
      }
    >
  >;
  const rows = db.prepare('SELECT position FROM rows WHERE browse > 0 ORDER BY collection, status DESC, position');
  for (const row of rows.iterate() as Iterable<{ position: number }>) {
    position = row.position;
    const asset = assets[position]!;
    if (asset.cardType === 'collection') continue;
    const path = catalogBrowserPath(asset, generatedSets.get(asset), false);
    const branch = path[0]?.id;
    if (branch === 'tools' && path[1]) path[1] = { ...path[1], label: packTitles.get(asset.pack.id) ?? asset.pack.id };
    for (const scope of asset.rights.uses.includes('in-game') ? scopes : (['all'] as const)) {
      for (const group of ['', branch]) {
        const accumulator = group === undefined ? undefined : accumulators[scope][group];
        if (!accumulator) continue;
        accumulator.stats.add(asset);
        accumulator.browser.add(asset, 1, undefined, path);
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
        groups.map((group) => {
          const { stats, browser } = accumulators[scope][group]!;
          const state = browser.state();
          return [
            group,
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
          ];
        }),
      ),
    ]),
  ) as SavedBrowserPaths;
}

/** Only queries whose filters are represented by the saved summary may skip the row scan. */
export function savedBrowserPath(paths: SavedBrowserPaths | undefined, query: CatalogQuery): SavedPath | undefined {
  const { browse, use, kinds, ...filters } = query;
  if (!paths || !browse || browse.mode !== 'categories' || browse.path.length > 1 || browse.view) return;
  if (use !== undefined && use !== 'in-game') return;
  if (Object.values(filters).some((value) => value !== undefined)) return;
  if (
    kinds?.length &&
    !(browse.path[0] === 'audio' && ['music', 'sfx', 'voice'].every((kind) => kinds.some((value) => value === kind)))
  )
    return;
  const scope = paths[use === 'in-game' ? 'game' : 'all'];
  const path = browse.path[0] ?? '';
  return Object.prototype.hasOwnProperty.call(scope, path) ? scope[path] : undefined;
}

/** Narrow game allowlists in SQLite before hydrating rows; the shared filter still checks exclusions. */
export function restrictAllowedRows(query: CatalogQuery, conditions: string[], parameters: string[]): void {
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
