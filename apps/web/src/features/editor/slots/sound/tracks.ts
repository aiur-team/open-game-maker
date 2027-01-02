import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { asBrowserItem, browserPage } from '../../../../components/asset-browser/data';
import type { AssetBrowserItem } from '../../../../components/glass';
import { useSession } from '../../../../lib/api/session';
import { nameFromId } from '../../asset-slots';

export async function catalogueTracks(ids: string[], signal: AbortSignal): Promise<AssetBrowserItem[]> {
  const found: AssetBrowserItem[] = [];
  let cursor: string | undefined;
  do {
    const allowed = { ids, packs: [], excluded: [] };
    const page = await browserPage({ path: [], results: true, allowed }, cursor, signal);
    found.push(...page.assets.map((asset) => asBrowserItem(asset)));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return found;
}

/** What the catalogue knows about the tracks a game plays: name, album art, length, sound and waveform. */
export function useTracks(ids: readonly string[]) {
  const user = useSession().data?.user.id;
  const wanted = [...new Set(ids)].sort();
  const query = useQuery({
    queryKey: ['editor-tracks', user, wanted],
    queryFn: ({ signal }) => catalogueTracks(wanted, signal),
    enabled: wanted.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 300_000,
    retry: false,
  });
  // A track picked in the browser is known before the catalogue answers again.
  const [picked, remember] = useState<readonly AssetBrowserItem[]>([]);
  const known = new Map([...picked, ...(query.data ?? [])].map((item) => [item.id, item]));
  return {
    track: (id: string): AssetBrowserItem => known.get(id) ?? { id, name: nameFromId(id) },
    remember: (items: readonly AssetBrowserItem[]) => remember((before) => [...before, ...items]),
    failed: query.isError,
    /** The tracks the catalogue still has, once it has answered. */
    found: query.data,
    loading: query.isLoading,
  };
}
