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

type Options = {
  initial: readonly AssetBrowserItem[];
  /** The most assets one selection can hold. */
  limit: number;
  browse: BrowseParams;
  queryKey: QueryKey;
  generation?: string;
  /** Names this list of assets however it is sorted. */
  scope: string;
  toItem(asset: Asset): AssetBrowserItem;
  onChange?(items: readonly AssetBrowserItem[]): void;
  onNotice(text: string): void;
};

const pageSize = 48;

/** The assets checked for bulk review, one at a time or a whole album or view at once. */
export function useAssetSelection({
  initial,
  limit,
  browse,
  queryKey,
  generation,
  scope,
  toItem,
  onChange,
  onNotice,
}: Options) {
  const client = useQueryClient();
  const [selected, setSelected] = useState(initial);
  const latest = useRef(selected);
  const [vote, setVote] = useState<AssetBrowserVote | null>();
  const origins = useRef(new Map<string, string>());
  // Which assets each list holds, past the pages on screen, for as long as the catalogue stays the same.
  const lists = useRef(new Map<string, { generation?: string; packs: Map<string, string | undefined> }>());
  const request = useRef<AbortController | null>(null);
  const [selecting, setSelecting] = useState<string>();
  const queryId = JSON.stringify(queryKey);
  useEffect(() => () => request.current?.abort(), [queryId, generation]);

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
  const cancel = () => request.current?.abort();
  const tooMany = () => {
    onNotice(`Select up to ${limit} assets at a time`);
    return false;
  };

  function toggle(item: AssetBrowserItem) {
    cancel();
    if (selected.some(({ id }) => id === item.id)) choose(selected.filter(({ id }) => id !== item.id));
    else if (selected.length < limit) choose([...selected, item]);
    else tooMany();
  }
  function drop(items: readonly AssetBrowserItem[]) {
    const ids = new Set(items.map(({ id }) => id));
    const rest = latest.current.filter(({ id }) => !ids.has(id));
    if (rest.length !== latest.current.length) choose(rest);
  }

  function knownIds(group: AssetGroup): ReadonlySet<string> {
    const ids = new Set(group.items.map(({ id }) => id));
    const list = lists.current.get(scope);
    if (list && list.generation === generation)
      for (const [id, packId] of list.packs) if (!group.packId || packId === group.packId) ids.add(id);
    return ids;
  }
  function groupState(group: AssetGroup): boolean | 'mixed' {
    const ids = knownIds(group);
    const count = selected.filter(({ id }) => ids.has(id)).length;
    return count > 0 && (count === group.count || 'mixed');
  }

  /** Loads the rest of a group under the open view's own filters, then applies the change to all of it. */
  async function withGroup(
    group: AssetGroup,
    apply: (items: ReadonlyMap<string, AssetBrowserItem>) => void | boolean,
  ): Promise<boolean> {
    if (request.current) return false;
    if (group.count > limit) return tooMany();
    const controller = new AbortController();
    request.current = controller;
    setSelecting(group.id);
    try {
      const items = new Map(group.items.map((item) => [item.id, item]));
      if (items.size < group.count) {
        items.clear();
        const input = { ...browse, results: true, includeWaveforms: false } as const;
        const requested = new Set<string>();
        let cursor: string | undefined;
        do {
          const page = await browserPage(
            group.packId ? { ...input, packs: [group.packId] } : input,
            cursor,
            controller.signal,
          );
          if (controller.signal.aborted) return false;
          if (page.generation !== generation) {
            void client.resetQueries({ queryKey, exact: true });
            onNotice('The catalogue changed. Try again.');
            return false;
          }
          for (const asset of page.assets) {
            const item = toItem(asset);
            if (!group.packId || (item.audio && item.packId === group.packId)) items.set(item.id, item);
          }
          cursor = page.nextCursor ?? undefined;
          if (items.size > limit || (cursor && (requested.has(cursor) || requested.size * pageSize > 2 * limit)))
            return tooMany();
          if (cursor) requested.add(cursor);
        } while (cursor);
      }
      if (!items.size || apply(items) === false) return false;
      const list = lists.current.get(scope);
      const packs = list && list.generation === generation ? list.packs : new Map<string, string | undefined>();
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
      if (next.length > limit) return tooMany();
      choose(next);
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
    clear: () => {
      cancel();
      choose([]);
    },
  };
}
