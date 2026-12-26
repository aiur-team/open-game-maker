import { useQueries, useQueryClient } from '@tanstack/react-query';

import type { AssetBrowserItem } from '../glass/asset-browser/types';
import { idsInGroup, within, type AssetGroup, type Place } from './asset-groups';
import { browserPage, type BrowseParams, type BrowserPage } from './data';

/** A category or album that holds too many assets to select one by one, selected as one thing. */
export type WholeCategory = AssetBrowserItem & { categoryPath: readonly string[] };
export const isWhole = (item: AssetBrowserItem): item is WholeCategory => !!item.categoryPath;

/** An album under its genre is one more level of the catalogue. */
const isAlbumLevel = (path: readonly string[]) => path[0] === 'audio' && path.length === 3;
const treePath = ({ path, packId }: Pick<AssetGroup, 'path' | 'packId'>) =>
  packId && isAlbumLevel(path) ? [...path, packId] : path;

export const coversGroup = (whole: WholeCategory, group: AssetGroup) => within(treePath(group), whole.categoryPath);
export const isSameGroup = (whole: WholeCategory, group: AssetGroup) =>
  coversGroup(whole, group) && treePath(group).length === whole.categoryPath.length;
const wholeGroup = ({ categoryPath, count = 0 }: WholeCategory): AssetGroup => ({
  path: categoryPath,
  count,
  items: [],
});

/** The server takes this many assets of one list at a time. */
const pageLimit = 500;

/** Which of these assets a whole category holds. */
async function idsInWhole(
  whole: WholeCategory,
  items: readonly AssetBrowserItem[],
  browse: BrowseParams,
  signal: AbortSignal,
): Promise<ReadonlySet<string>> {
  const found = new Set<string>();
  for (let start = 0; start < items.length; start += pageLimit) {
    const part = items.slice(start, start + pageLimit);
    for (const id of await idsInGroup(wholeGroup(whole), part, { browse, limit: pageLimit }, signal)) found.add(id);
  }
  return found;
}

/** What any selected whole category holds of these assets. Another one can be selected while the server answers. */
export async function idsInWholes(
  selected: () => readonly WholeCategory[],
  items: readonly AssetBrowserItem[],
  browse: BrowseParams,
  signal: AbortSignal,
): Promise<ReadonlySet<string>> {
  const found = new Set<string>();
  const asked = new Set<string>();
  for (;;) {
    const whole = selected().find(({ id }) => !asked.has(id));
    if (!whole) return found;
    asked.add(whole.id);
    for (const id of await idsInWhole(whole, items, browse, signal)) found.add(id);
  }
}

type Options = {
  wholes: readonly WholeCategory[];
  browse: BrowseParams;
  /** The open view. */
  view: Place;
  /** The assets it shows. */
  listed: readonly AssetBrowserItem[];
  placeOf(id: string): Place | undefined;
};

/** What the selected whole categories hold of the open view, which can be a search or a filter above them. */
export function useWholeCategories({ wholes, browse, view, listed, placeOf }: Options) {
  const client = useQueryClient();
  const deeper = wholes.filter(
    ({ categoryPath }) => categoryPath.length > view.path.length && within(categoryPath, view.path),
  );
  const tallies = useQueries({
    queries: deeper.map((whole) => ({
      queryKey: ['asset-browser-whole', view.filters, whole.categoryPath],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        browserPage(
          { ...browse, path: whole.categoryPath, sort: undefined, results: undefined, facetsOnly: true },
          undefined,
          signal,
        ),
      // Where it was selected, its own count says the same.
      enabled: placeOf(whole.id)?.filters !== view.filters,
      staleTime: 30_000,
      retry: false,
    })),
  });
  // An album's tracks name their album. Any other asset in a list above a category can be anywhere.
  const mixed = isAlbumLevel(view.path) ? [] : deeper;
  const memberQuery = (whole: WholeCategory, items: readonly AssetBrowserItem[]) => ({
    queryKey: ['asset-browser-whole-members', view.filters, whole.categoryPath, items.map(({ id }) => id)],
    queryFn: ({ signal }: { signal: AbortSignal }) => idsInWhole(whole, items, browse, signal),
    staleTime: 30_000,
    retry: false,
  });
  const members = useQueries({
    queries: mixed.map((whole) => ({
      ...memberQuery(whole, listed),
      enabled: listed.length > 0,
      // More of a list leaves what was already known as it is.
      placeholderData: (shown: ReadonlySet<string> | undefined) => shown,
    })),
  });

  /** The selected category that holds a listed asset. Undefined where the server has not said yet. */
  function wholeOf(item: AssetBrowserItem): WholeCategory | null | undefined {
    const above = wholes.find(
      ({ categoryPath }) =>
        within(view.path, categoryPath) ||
        (isAlbumLevel(view.path) && !!item.packId && within([...view.path, item.packId], categoryPath)),
    );
    if (above) return above;
    let unknown = false;
    for (const [index, whole] of mixed.entries()) {
      const { data, isPlaceholderData } = members[index]!;
      if (data?.has(item.id)) return whole;
      if (!data || isPlaceholderData) unknown = true;
    }
    return unknown ? undefined : null;
  }
  /** The same, asking the server where it has to. */
  async function findWholeOf(item: AssetBrowserItem): Promise<WholeCategory | null> {
    const known = wholeOf(item);
    if (known !== undefined) return known;
    for (const whole of mixed) if ((await client.fetchQuery(memberQuery(whole, [item]))).has(item.id)) return whole;
    return null;
  }
  /** How many assets a whole category adds to a group that it does not cover. */
  function countIn(whole: WholeCategory, { path, packId }: AssetGroup): number {
    if (!within(whole.categoryPath, path) || (packId && isAlbumLevel(path))) return 0;
    const page: BrowserPage | undefined = tallies[deeper.indexOf(whole)]?.data;
    if (page) return packId ? (page.packs[packId] ?? 0) : Object.values(page.packs).reduce((sum, n) => sum + n, 0);
    return placeOf(whole.id)?.filters === view.filters && !packId ? (whole.count ?? 0) : 0;
  }
  return { wholeOf, findWholeOf, countIn };
}
