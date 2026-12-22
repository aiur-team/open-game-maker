import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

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
type Options = GroupOptions & {
  initial: readonly AssetBrowserItem[];
  onChange?(items: readonly AssetBrowserItem[]): void;
};
type GroupItems = ReadonlyMap<string, AssetBrowserItem>;

const pageSize = 48;
const tooManyText = (limit: number) => `Select up to ${limit} assets at a time`;

/** Everything in a group, under the open view's own filters. */
async function loadGroup(
  group: AssetGroup,
  { browse, generation, limit, toItem }: GroupOptions,
  signal: AbortSignal,
): Promise<GroupItems | 'changed' | 'too many'> {
  if (group.items.length >= group.count) return new Map(group.items.map((item) => [item.id, item]));
  const input: BrowseParams = { ...browse, results: true, includeWaveforms: false, includeFacets: false };
  if (group.packId) input.packs = [group.packId];
  const items = new Map<string, AssetBrowserItem>();
  const requested = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await browserPage(input, cursor, signal);
    if (page.generation !== generation) return 'changed';
    for (const asset of page.assets) {
      const item = toItem(asset);
      if (!group.packId || (item.audio && item.packId === group.packId)) items.set(item.id, item);
    }
    cursor = page.nextCursor ?? undefined;
    if (items.size > limit || (cursor && (requested.has(cursor) || requested.size * pageSize > 2 * limit)))
      return 'too many';
    if (cursor) requested.add(cursor);
  } while (cursor);
  return items;
}

/** Loads one group at a time, and remembers which assets each list holds past the pages on screen. */
function useAssetGroups(options: GroupOptions) {
  const { limit, queryKey, generation, scope, onNotice } = options;
  const client = useQueryClient();
  const lists = useRef(new Map<string, { generation?: string; packs: Map<string, string | undefined> }>());
  const request = useRef<AbortController | null>(null);
  const [selecting, setSelecting] = useState<string>();
  const queryId = JSON.stringify(queryKey);
  useEffect(() => () => request.current?.abort(), [queryId, generation]);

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
    if (request.current) return false;
    if (group.count > limit) {
      onNotice(tooManyText(limit));
      return false;
    }
    const controller = new AbortController();
    request.current = controller;
    setSelecting(group.id);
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
      request.current = null;
      setSelecting(undefined);
    }
  }
  return { selecting, knownIds, withGroup, cancel: () => request.current?.abort() };
}

/** The assets checked for bulk review, one at a time or a whole album or view at once. */
export function useAssetSelection(options: Options) {
  const { initial, limit, scope, onChange, onNotice } = options;
  const { selecting, knownIds, withGroup, cancel } = useAssetGroups(options);
  const [selected, setSelected] = useState(initial);
  const latest = useRef(selected);
  const [vote, setVote] = useState<AssetBrowserVote | null>();
  // The list each asset was picked from.
  const origins = useRef(new Map<string, string>());

  function choose(items: readonly AssetBrowserItem[]) {
    const previous = new Set(latest.current.map(({ id }) => id));
    const kept = new Set(items.map(({ id }) => id));
    for (const id of origins.current.keys()) if (!kept.has(id)) origins.current.delete(id);
    for (const id of kept) if (!previous.has(id)) origins.current.set(id, scope);
    latest.current = items;
    setSelected(items);
    if (!items.length) setVote(undefined);
    onChange?.(items);
  }
  function toggle(item: AssetBrowserItem) {
    cancel();
    if (selected.some(({ id }) => id === item.id)) choose(selected.filter(({ id }) => id !== item.id));
    else if (selected.length < limit) choose([...selected, item]);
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
  async function toggleGroup(group: AssetGroup): Promise<boolean> {
    if (groupState(group) === true) {
      const ids = knownIds(group);
      choose(latest.current.filter(({ id }) => !ids.has(id)));
      return true;
    }
    return withGroup(group, (items) => {
      // A refreshed catalogue can drop assets that were picked from this same list.
      const current = latest.current.filter(
        ({ id, packId }) =>
          items.has(id) || origins.current.get(id) !== scope || (!!group.packId && packId !== group.packId),
      );
      const ids = new Set(current.map(({ id }) => id));
      const next = [...current, ...[...items.values()].filter(({ id }) => !ids.has(id))];
      if (next.length <= limit) return choose(next);
      onNotice(tooManyText(limit));
      return false;
    });
  }

  return {
    selected,
    selecting,
    /** The thumb chosen for the whole selection until it is applied; null takes the current one away. */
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
