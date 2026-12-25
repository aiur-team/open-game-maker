import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

import type { Asset } from '../../routes/catalogue/api';
import type { AssetBrowserItem, AssetBrowserVote } from '../glass/asset-browser/types';
import { browserPage, type BrowseParams } from './data';

/** An album, or everything the open view lists. */
export type AssetGroup = {
  id: string;
  /** Set for an album: the pack its tracks come from. */
  packId?: string;
  count: number;
  /** What has already loaded. */
  items: readonly AssetBrowserItem[];
};

type GroupOptions = {
  /** The most assets one selection can hold. */
  limit: number;
  browse: BrowseParams;
  queryKey: QueryKey;
  generation?: string;
  /** Names this list of assets however it is sorted. */
  scope: string;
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
  onChange?(items: readonly AssetBrowserItem[]): void;
};
type GroupItems = ReadonlyMap<string, AssetBrowserItem>;

const tooManyText = (limit: number) => `Select up to ${limit} assets at a time`;

const abortAll = (requests: ReadonlyMap<AbortController, string>) => {
  for (const request of requests.keys()) request.abort();
};

/** Everything in a group, under the open view's own filters. */
async function loadGroup(
  group: AssetGroup,
  { browse, generation, limit, toItem }: GroupOptions,
  signal: AbortSignal,
): Promise<GroupItems | 'changed' | 'too many'> {
  if (group.items.length >= group.count) return new Map(group.items.map((item) => [item.id, item]));
  const input: BrowseParams = { ...browse, results: true, includeWaveforms: false, limit };
  if (group.packId) input.packs = [group.packId];
  const page = await browserPage(input, undefined, signal);
  if (page.generation !== generation) return 'changed';
  if (page.nextCursor) return 'too many';
  return new Map(page.assets.map((asset) => [asset.id, toItem(asset)]));
}

/** Loads whole groups, and remembers which assets each list holds past the pages on screen. */
function useAssetGroups(options: GroupOptions) {
  const { limit, queryKey, generation, scope, onNotice } = options;
  const client = useQueryClient();
  const lists = useRef(new Map<string, { generation?: string; packs: Map<string, string | undefined> }>());
  /** The group that each running request loads. */
  const requests = useRef(new Map<AbortController, string>());
  const [selecting, setSelecting] = useState<ReadonlySet<string>>(new Set());
  const queryId = JSON.stringify(queryKey);
  useEffect(() => () => abortAll(requests.current), [queryId, generation]);

  /** What each list holds, for as long as the catalogue stays the same. */
  const listed = () => {
    const list = lists.current.get(scope);
    return list && list.generation === generation ? list.packs : new Map<string, string | undefined>();
  };
  function knownIds(group: AssetGroup): ReadonlySet<string> {
    const ids = new Set(group.items.map(({ id }) => id));
    for (const [id, packId] of listed()) if (!group.packId || packId === group.packId) ids.add(id);
    return ids;
  }
  /** Loads the rest of a group, then applies the change to all of it. */
  async function withGroup(group: AssetGroup, apply: (items: GroupItems) => void | boolean): Promise<boolean> {
    if (group.count > limit) {
      onNotice(tooManyText(limit));
      return false;
    }
    const controller = new AbortController();
    requests.current.set(controller, group.id);
    setSelecting(new Set(requests.current.values()));
    try {
      const items = await loadGroup(group, options, controller.signal);
      if (controller.signal.aborted) return false;
      if (items === 'changed') void client.resetQueries({ queryKey, exact: true });
      if (typeof items === 'string') {
        onNotice(items === 'changed' ? 'The catalogue changed. Try again.' : tooManyText(limit));
        return false;
      }
      if (!items.size || apply(items) === false) return false;
      const packs = listed();
      for (const { id, packId } of items.values()) packs.set(id, packId);
      lists.current.set(scope, { generation, packs });
      return true;
    } catch {
      if (!controller.signal.aborted) onNotice('Could not select these assets. Try again.');
      return false;
    } finally {
      requests.current.delete(controller);
      setSelecting(new Set(requests.current.values()));
    }
  }
  return { selecting, knownIds, withGroup, cancel: () => abortAll(requests.current) };
}

/** The assets checked for bulk review, one at a time or a whole album or view at once. */
export function useAssetSelection(options: Options) {
  const { initial, limit, scope, onChange, onNotice } = options;
  const { selecting, knownIds, withGroup, cancel } = useAssetGroups(options);
  const [selected, setSelected] = useState(initial);
  const latest = useRef(selected);
  const ownVote = useState<Vote>();
  const [vote, setVote] = useContext(SelectionVoteContext) ?? ownVote;
  // The list each asset was picked from.
  const origins = useRef(new Map<string, string>());
  // For each list still loading, what was unchecked since: that must not come back when the list arrives.
  const unchecked = useRef(new Set<Set<string>>());

  function choose(items: readonly AssetBrowserItem[]) {
    const previous = new Set(latest.current.map(({ id }) => id));
    const kept = new Set(items.map(({ id }) => id));
    for (const ids of unchecked.current) for (const id of previous) if (!kept.has(id)) ids.add(id);
    for (const id of origins.current.keys()) if (!kept.has(id)) origins.current.delete(id);
    for (const id of kept) if (!previous.has(id)) origins.current.set(id, scope);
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
  function drop(items: readonly AssetBrowserItem[]) {
    const ids = new Set(items.map(({ id }) => id));
    const rest = latest.current.filter(({ id }) => !ids.has(id));
    if (rest.length !== latest.current.length) choose(rest);
  }
  function clear() {
    cancel();
    choose([]);
  }

  function groupState(group: AssetGroup): boolean | 'mixed' {
    const ids = knownIds(group);
    const count = selected.filter(({ id }) => ids.has(id)).length;
    return count > 0 && (count === group.count || 'mixed');
  }
  async function toggleGroup(group: AssetGroup, select = groupState(group) !== true): Promise<boolean> {
    if (!select) {
      const ids = knownIds(group);
      choose(latest.current.filter(({ id }) => !ids.has(id)));
      return true;
    }
    const dropped = new Set<string>();
    unchecked.current.add(dropped);
    const done = await withGroup(group, (items) => {
      // A refreshed catalogue can drop assets that were picked from this same list.
      const current = latest.current.filter(
        ({ id, packId }) =>
          items.has(id) || origins.current.get(id) !== scope || (!!group.packId && packId !== group.packId),
      );
      const ids = new Set(current.map(({ id }) => id));
      const next = [...current, ...[...items.values()].filter(({ id }) => !ids.has(id) && !dropped.has(id))];
      if (next.length <= limit) return choose(next);
      onNotice(tooManyText(limit));
      return false;
    });
    unchecked.current.delete(dropped);
    return done;
  }

  return {
    selected,
    selecting,
    vote,
    setVote,
    toggle,
    toggleGroup,
    withGroup,
    groupState,
    knownIds,
    drop,
    cancel,
    clear,
  };
}
