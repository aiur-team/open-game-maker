import type { Asset } from '../../routes/catalogue/api';
import type { AssetBrowserItem } from '../glass/asset-browser/types';
import type { WholeCategory } from './whole-categories';
import { browserPage, isAllowed, type BrowseParams } from './data';

/** A category, an album, or everything the open view lists. */
export type AssetGroup = {
  /** The category that holds it. */
  path: readonly string[];
  /** Set for an album: the pack its tracks come from. */
  packId?: string;
  count: number;
  /** What has already loaded. */
  items: readonly AssetBrowserItem[];
  /** Stands for all of it in a selection that cannot hold its assets one by one. */
  whole?: WholeCategory;
};

/** What decides which assets a view lists, wherever it is and however it is sorted. */
export const filtersOf = (owner: readonly unknown[], browse: BrowseParams) =>
  JSON.stringify([...owner, { ...browse, path: undefined, sort: undefined, results: undefined }]);
export const groupId = (filters: string, { path, packId }: Pick<AssetGroup, 'path' | 'packId'>) =>
  JSON.stringify([filters, path, packId]);

/** The list an asset was selected from. The catalogue is a tree, so this also says which categories hold the asset. */
export type Place = { filters: string; path: readonly string[]; generation?: string };
export const within = (path: readonly string[], parent: readonly string[]) =>
  parent.every((id, index) => path[index] === id);
const samePath = (a: readonly string[], b: readonly string[]) => a.length === b.length && within(a, b);

export const isSameList = (a: Place | undefined, b: Place) =>
  !!a && a.filters === b.filters && samePath(a.path, b.path);

/** Whether a category lists an asset. Undefined where only the server can tell. */
export function placedIn(place: Place | undefined, { filters, path, generation }: Place): boolean | undefined {
  if (!place) return undefined;
  // One that left this same list when the catalogue changed.
  if (isSameList(place, { filters, path })) return place.generation === generation;
  if (!within(place.path, path) && !within(path, place.path)) return false;
  return place.filters === filters && within(place.path, path) ? true : undefined;
}

/** The same view, with nothing in it but these assets. */
export function onlyThese(browse: BrowseParams, items: readonly AssetBrowserItem[]): BrowseParams {
  const { allowed } = browse;
  const ids = items.filter((item) => !allowed || isAllowed(allowed, item)).map(({ id }) => id);
  return { ...browse, sort: undefined, allowed: { ids: ids.sort(), packs: [], excluded: [] } };
}

export type GroupItems = ReadonlyMap<string, AssetBrowserItem>;
type LoadOptions = {
  browse: BrowseParams;
  generation?: string;
  limit: number;
  toItem(asset: Asset): AssetBrowserItem;
};

const wholeList = (browse: BrowseParams, group: AssetGroup, limit: number): BrowseParams => ({
  ...browse,
  path: group.path,
  packs: group.packId ? [group.packId] : browse.packs,
  results: true,
  includeWaveforms: false,
  limit,
});

/** Everything in a group, under the open view's own filters. */
export async function loadGroup(
  group: AssetGroup,
  { browse, generation, limit, toItem }: LoadOptions,
  signal: AbortSignal,
): Promise<GroupItems | 'changed' | 'too many'> {
  if (group.items.length >= group.count) return new Map(group.items.map((item) => [item.id, item]));
  const page = await browserPage(wholeList(browse, group, limit), undefined, signal);
  if (page.generation !== generation) return 'changed';
  if (page.nextCursor) return 'too many';
  return new Map(page.assets.map((asset) => [asset.id, toItem(asset)]));
}

/** Which of these assets a group holds. */
export async function idsInGroup(
  group: AssetGroup,
  items: readonly AssetBrowserItem[],
  { browse, limit }: Pick<LoadOptions, 'browse' | 'limit'>,
  signal: AbortSignal,
): Promise<ReadonlySet<string>> {
  const input = wholeList(onlyThese(browse, items), group, limit);
  if (!input.allowed?.ids.length) return new Set();
  const page = await browserPage(input, undefined, signal);
  return new Set(page.assets.map(({ id }) => id));
}
