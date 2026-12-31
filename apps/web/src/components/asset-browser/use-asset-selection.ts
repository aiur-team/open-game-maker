import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

import type { Asset } from '../../routes/catalogue/api';
import type { AssetBrowserItem, AssetBrowserVote } from '../glass/asset-browser/types';
import {
  filtersOf,
  groupId,
  idsInGroup,
  isSameList,
  loadGroup,
  placedIn,
  type AssetGroup,
  type GroupItems,
  type Place,
} from './asset-groups';
import type { BrowseParams } from './data';
import { useSelectedCounts } from './use-selected-counts';
import {
  coversGroup,
  idsInWholes,
  isSameGroup,
  isWhole,
  useWholeCategories,
  type WholeCategory,
} from './whole-categories';

type GroupOptions = {
  /** The most assets one selection can hold. */
  limit: number;
  /** The user and the game whose catalogue this is. */
  owner: readonly unknown[];
  browse: BrowseParams;
  /** The category whose assets the open view lists. An album lists the same tracks whether it is opened or not. */
  path: readonly string[];
  queryKey: QueryKey;
  generation?: string;
  toItem(asset: Asset): AssetBrowserItem;
  onNotice(text: string): void;
};
/** The thumb chosen for the whole selection until it is applied; null takes the current one away. */
type Vote = AssetBrowserVote | null | undefined;
/** Set by a screen that keeps the thumb after the browser closes, as it keeps the selection. */
export const SelectionVoteContext = createContext<readonly [Vote, Dispatch<SetStateAction<Vote>>] | undefined>(
  undefined,
);
type Options = GroupOptions & {
  initial: readonly AssetBrowserItem[];
  hasCategories?: boolean;
  /** The assets that the open view shows. */
  listed: readonly AssetBrowserItem[];
  onChange?(items: readonly AssetBrowserItem[]): void;
};

const tooManyText = (limit: number) => `Select up to ${limit} assets at a time`;

const abortAll = (requests: ReadonlyMap<AbortController, string>) => {
  for (const request of requests.keys()) request.abort();
};

/** What a category is known to hold, past the pages on screen. */
type KnownList = { generation?: string; packs: Map<string, string | undefined>; whole: Set<string | undefined> };

/** Loads whole groups, and remembers which assets each list holds past the pages on screen. */
function useAssetGroups(options: GroupOptions) {
  const { limit, owner, browse, queryKey, generation, onNotice } = options;
  const client = useQueryClient();
  const filters = filtersOf(owner, browse);
  const lists = useRef(new Map<string, KnownList>());
  /** The group that each running request loads. It goes on while the creator looks elsewhere in the catalogue. */
  const requests = useRef(new Map<AbortController, string>());
  const [selecting, setSelecting] = useState<ReadonlySet<string>>(new Set());
  const ownerId = JSON.stringify(owner);
  useEffect(() => () => abortAll(requests.current), [ownerId]);

  /** What a category holds, for as long as the catalogue stays the same. */
  const listOf = (path: readonly string[]): KnownList => {
    const list = lists.current.get(groupId(filters, { path }));
    return list && list.generation === generation ? list : { generation, packs: new Map(), whole: new Set() };
  };
  function known({ path, packId, items, count }: AssetGroup) {
    const ids = new Set(items.map(({ id }) => id));
    const { packs, whole } = listOf(path);
    for (const [id, pack] of packs) if (!packId || pack === packId) ids.add(id);
    return { ids, whole: items.length >= count || whole.has(undefined) || whole.has(packId) };
  }
  /** Runs a request about a group, which its circle shows for as long as it takes. */
  async function track(group: AssetGroup, run: (signal: AbortSignal) => Promise<boolean>): Promise<boolean> {
    const controller = new AbortController();
    requests.current.set(controller, groupId(filters, group));
    setSelecting(new Set(requests.current.values()));
    try {
      return await run(controller.signal);
    } catch {
      if (!controller.signal.aborted) onNotice('Could not select these assets. Try again.');
      return false;
    } finally {
      requests.current.delete(controller);
      setSelecting(new Set(requests.current.values()));
    }
  }
  /** Loads the rest of a group, then applies the change to all of it. */
  async function withGroup(
    group: AssetGroup,
    apply: (items: GroupItems, signal: AbortSignal) => void | boolean | Promise<void | boolean>,
  ): Promise<boolean> {
    if (group.count > limit) {
      onNotice(tooManyText(limit));
      return false;
    }
    return track(group, async (signal) => {
      const items = await loadGroup(group, options, signal);
      if (signal.aborted) return false;
      if (items === 'changed') void client.resetQueries({ queryKey, exact: true });
      if (typeof items === 'string') {
        onNotice(items === 'changed' ? 'The catalogue changed. Try again.' : tooManyText(limit));
        return false;
      }
      if (!items.size || (await apply(items, signal)) === false) return false;
      const list = listOf(group.path);
      for (const { id, packId } of items.values()) list.packs.set(id, packId);
      list.whole.add(group.packId);
      lists.current.set(groupId(filters, { path: group.path }), list);
      return true;
    });
  }
  return {
    filters,
    selecting,
    isSelecting: (group: AssetGroup) => selecting.has(groupId(filters, group)),
    known,
    track,
    withGroup,
    cancel: () => abortAll(requests.current),
  };
}

/** How much of each category, album and view is selected. */
function useGroupStates({
  known,
  ...options
}: Parameters<typeof useSelectedCounts>[0] &
  Pick<ReturnType<typeof useAssetGroups>, 'known'> &
  Pick<Options, 'listed'>) {
  const singles = options.selected.filter((item) => !isWhole(item));
  const wholes = options.selected.filter(isWhole);
  const countInside = useSelectedCounts({ ...options, selected: singles });
  const { wholeOf, findWholeOf, countIn } = useWholeCategories({ ...options, wholes });
  /** The selected assets that a group holds, and those that only the server can place. */
  function inside(group: AssetGroup, items: readonly AssetBrowserItem[]) {
    const { ids, whole } = known(group);
    const here = new Set<string>();
    const unsure: AssetBrowserItem[] = [];
    for (const item of items) {
      if (isWhole(item)) {
        if (coversGroup(item, group) || countIn(item, group)) here.add(item.id);
        continue;
      }
      if (ids.has(item.id)) here.add(item.id);
      if (ids.has(item.id) || whole || (group.packId && item.packId !== group.packId)) continue;
      const placed = placedIn(options.placeOf(item.id), { ...options.view, path: group.path });
      if (placed) here.add(item.id);
      else if (placed === undefined) unsure.push(item);
    }
    return { here, unsure };
  }
  function groupState(group: AssetGroup): boolean | 'mixed' {
    if (wholes.some((whole) => coversGroup(whole, group))) return true;
    const { here, unsure } = inside(group, singles);
    const single = (unsure.length ? countInside(group) : undefined) ?? here.size;
    const count = wholes.reduce((sum, whole) => sum + countIn(whole, group), single);
    return count > 0 && (count >= group.count || 'mixed');
  }
  return { inside, groupState, wholeOf, findWholeOf };
}

/** The selected assets, each with the list it was picked from. */
function useSelectedItems(options: Options, filters: string) {
  const { initial, limit, path, generation, onChange, onNotice } = options;
  const [selected, setSelected] = useState(initial);
  const latest = useRef(selected);
  const ownVote = useState<Vote>();
  const [vote, setVote] = useContext(SelectionVoteContext) ?? ownVote;
  // The list each asset was picked from.
  const places = useRef(new Map<string, Place>());
  // For each list still loading, what was unchecked since: that must not come back when the list arrives.
  const unchecked = useRef(new Set<Set<string>>());

  function choose(items: readonly AssetBrowserItem[], from: readonly string[] = path) {
    const previous = new Set(latest.current.map(({ id }) => id));
    const kept = new Set(items.map(({ id }) => id));
    for (const ids of unchecked.current) for (const id of previous) if (!kept.has(id)) ids.add(id);
    for (const id of places.current.keys()) if (!kept.has(id)) places.current.delete(id);
    for (const id of kept) if (!previous.has(id)) places.current.set(id, { filters, path: from, generation });
    latest.current = items;
    setSelected(items);
    if (!items.length) setVote(undefined);
    onChange?.(items);
  }
  function toggle(item: AssetBrowserItem, select?: boolean) {
    const items = latest.current;
    const checked = items.some(({ id }) => id === item.id);
    if (checked === select) return;
    if (checked) choose(items.filter(({ id }) => id !== item.id));
    else if (limit === 1) {
      // Where only one fits, another takes its place, without the thumb that was for the first.
      setVote(undefined);
      choose([item]);
    } else if (items.length < limit) choose([...items, item]);
    else onNotice(tooManyText(limit));
  }
  function drop(ids: ReadonlySet<string>) {
    const rest = latest.current.filter(({ id }) => !ids.has(id));
    if (rest.length !== latest.current.length) choose(rest);
  }
  return { selected, latest, vote, setVote, places, unchecked, choose, toggle, drop };
}

type Toggles = {
  options: Options;
  groups: ReturnType<typeof useAssetGroups>;
  items: ReturnType<typeof useSelectedItems>;
  states: ReturnType<typeof useGroupStates>;
};

/** Checks and unchecks what a view shows, so that no asset is selected twice: by itself and with its category. */
function selectionToggles({ options, groups, items: selection, states }: Toggles) {
  const { limit, browse, generation, onNotice } = options;
  const { filters, track, withGroup } = groups;
  const { latest, places, unchecked, choose, toggle, drop } = selection;
  const { inside, groupState, wholeOf, findWholeOf } = states;
  const selectedWholes = () => latest.current.filter(isWhole);

  /** A category that is selected as one thing cannot leave out a part, so unchecking a part lets go of all of it. */
  function dropWhole(whole: WholeCategory) {
    drop(new Set([whole.id]));
    onNotice(tooManyText(limit));
  }
  async function toggleItem(item: AssetBrowserItem, select?: boolean) {
    let whole = wholeOf(item);
    try {
      if (whole === undefined) whole = await findWholeOf(item);
    } catch {
      onNotice('Could not select these assets. Try again.');
      return;
    }
    if (!whole || !selectedWholes().includes(whole)) toggle(item, select);
    else if (!select) dropWhole(whole);
  }

  /** Finds what a group holds of the selection, wherever that was checked. */
  async function withInside(group: AssetGroup, apply: (ids: ReadonlySet<string>) => void): Promise<boolean> {
    const { here, unsure } = inside(group, latest.current);
    if (!unsure.length) {
      apply(here);
      return true;
    }
    return track(group, async (signal) => {
      const found = await idsInGroup(group, unsure, options, signal);
      if (signal.aborted) return false;
      apply(new Set([...here, ...found]));
      return true;
    });
  }
  async function dropGroup(group: AssetGroup): Promise<boolean> {
    const above = selectedWholes().find((whole) => coversGroup(whole, group));
    if (!above || isSameGroup(above, group)) return withInside(group, drop);
    dropWhole(above);
    return true;
  }
  /** Selects a category as one thing, in the place of what was checked inside it. */
  const addWhole = (group: AssetGroup, whole: WholeCategory) =>
    withInside(group, (ids) => {
      const rest = latest.current.filter(({ id }) => !ids.has(id));
      if (rest.length < limit) choose([...rest, whole], group.path);
      else onNotice(tooManyText(limit));
    });

  /** Checks each asset in a group. */
  async function addEach(group: AssetGroup): Promise<boolean> {
    const dropped = new Set<string>();
    unchecked.current.add(dropped);
    const place: Place = { filters, path: group.path, generation };
    const done = await withGroup(group, async (items, signal) => {
      const taken = selectedWholes().length
        ? await idsInWholes(selectedWholes, [...items.values()], browse, signal)
        : dropped;
      if (signal.aborted) return false;
      // A refreshed catalogue can drop assets that were picked from this same list.
      const current = latest.current.filter(({ id, packId }) => {
        return (
          items.has(id) || !isSameList(places.current.get(id), place) || (!!group.packId && packId !== group.packId)
        );
      });
      const ids = new Set(current.map(({ id }) => id));
      const isNew = ({ id }: AssetBrowserItem) => !ids.has(id) && !dropped.has(id) && !taken.has(id);
      const next = [...current, ...[...items.values()].filter(isNew)];
      if (next.length > limit) {
        onNotice(tooManyText(limit));
        return false;
      }
      choose(next, group.path);
      // This list says more about an asset than the one above it, or a search, where it was checked first.
      for (const id of items.keys())
        if (places.current.has(id) && placedIn(places.current.get(id), { filters, path: group.path }) === undefined)
          places.current.set(id, place);
    });
    unchecked.current.delete(dropped);
    return done;
  }
  async function toggleGroup(group: AssetGroup, select?: boolean): Promise<boolean> {
    const state = groupState(group);
    const { whole, count } = group;
    // One that cannot be checked at all can still lose what was checked inside it.
    if (!(select ?? (state !== true && !(state && count > limit && !whole)))) return dropGroup(group);
    return whole && count > limit ? addWhole(group, whole) : addEach(group);
  }
  return { toggleItem, toggleGroup };
}

/** The assets checked for bulk review: single ones, whole albums and whole categories, from anywhere in the catalogue. */
export function useAssetSelection(options: Options) {
  const { browse, path, generation, hasCategories, listed } = options;
  const groups = useAssetGroups(options);
  const { filters, selecting, isSelecting, known, withGroup, cancel } = groups;
  const items = useSelectedItems(options, filters);
  const { selected, places, vote, setVote, choose, drop } = items;
  const states = useGroupStates({
    selected,
    browse,
    view: { filters, path, generation },
    placeOf: (id) => places.current.get(id),
    hasCategories,
    listed,
    known,
  });
  const { toggleItem, toggleGroup } = selectionToggles({ options, groups, items, states });
  return {
    selected,
    /** Listed assets that are selected with their whole category. */
    covered: new Set(listed.filter((item) => states.wholeOf(item)).map(({ id }) => id)),
    /** Set while a list that was checked is still loading, so the selection is not all there yet. */
    loading: selecting.size > 0,
    isSelecting,
    vote,
    setVote,
    toggle: (item: AssetBrowserItem, select?: boolean) => void toggleItem(item, select),
    toggleGroup,
    withGroup,
    groupState: states.groupState,
    /** What a group holds, or nothing until all of it is known. */
    knownIds: (group: AssetGroup) => {
      const { ids } = known(group);
      return ids.size === group.count ? ids : undefined;
    },
    drop: (gone: readonly { id: string }[]) => drop(new Set(gone.map(({ id }) => id))),
    clear: () => {
      cancel();
      choose([]);
    },
  };
}
