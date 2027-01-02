import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { assetScopeMatcher, type ResolvedAssetScope } from '@ogm/contracts/browser';

import { asBrowserItem, browserAllowed, browserPage, type BrowseParams } from '../../../components/asset-browser/data';
import { useAllowlist } from '../../../components/asset-browser/use-allowlist';
import type { AssetBrowserItem } from '../../../components/glass';
import { api } from '../../../lib/api/client';
import { useSession } from '../../../lib/api/session';
import type { EditorPanelProps } from '../shell';

export type AssetsChip = EditorPanelProps<'assets'>['subcategory'];

const fresh = { staleTime: 30_000, retry: false } as const;
/** One request filters by this many packs at most, and allows this many whole ones. */
const MAX_PACKS = 50;
const MAX_ALLOWED_PACKS = 100;
const none = {};
/** Where a chip without a path looks. Sounds, clips and tools have no place on a canvas. */
const placeable = [['visual'], ['vfx']];

/** What a game may place from the catalogue: the assets it approved, and of those only what its asset scope admits. */
function useApproval(gameId: string, enabled: boolean) {
  const user = useSession().data?.user.id;
  const list = useAllowlist(gameId, enabled);
  // The scope page uses the same key, so a new scope shows here at once.
  const scope = useQuery({
    queryKey: ['asset-scope', gameId, user],
    queryFn: ({ signal }) =>
      api<{ resolved: ResolvedAssetScope }>(`/games/${encodeURIComponent(gameId)}/assets/scope`, { signal }),
    enabled,
    ...fresh,
  });
  const approval = useMemo(() => {
    if (!list.data || !scope.data) return undefined;
    const inScope = assetScopeMatcher(scope.data.resolved);
    const packs = new Set(scope.data.resolved.packs);
    const { ids, packs: approved, excluded } = browserAllowed(list.data);
    const allowed = { ids: ids.filter(inScope), packs: approved.filter((id) => packs.has(id)), excluded };
    return { inScope, packs, allowed };
  }, [list.data, scope.data]);
  return { user, approval, queries: [list, scope] };
}

type Approval = ReturnType<typeof useApproval>['approval'];

/** The packs a chip names, of those in the game's asset scope. */
const namedPacks = (catalogue: AssetsChip['catalogue'], approval: Approval) =>
  catalogue?.packs?.length ? catalogue.packs.filter((id) => approval?.packs.has(id)) : undefined;
/** The packs whose assets can show in the game once they are approved, when a request can name them all. */
const scopePacks = (approval: Approval) =>
  approval && approval.packs.size <= MAX_PACKS ? [...approval.packs] : undefined;

/** Where the whole catalogue starts for a chip: an asset from any pack outside these never gets a card. */
export function useCataloguePacks(gameId: string, catalogue: AssetsChip['catalogue']) {
  const { approval, queries } = useApproval(gameId, catalogue !== undefined);
  return {
    packs: namedPacks(catalogue, approval) ?? scopePacks(approval),
    loading: queries.some(({ isLoading }) => isLoading),
  };
}

/**
 * The approved assets a chip's catalogue query finds, a page at a time. The catalogue answers for the approved assets;
 * the game's asset scope (#2382) is applied here, to the question and again to the answer.
 */
export function useApprovedAssets(gameId: string, catalogue: AssetsChip['catalogue'], words: string) {
  const { user, approval, queries } = useApproval(gameId, catalogue !== undefined);
  const packs = useMemo(() => namedPacks(catalogue, approval), [catalogue, approval]);
  /** One request, or where the game approved more packs than one can name, several to ask one after the other. */
  const requests = useMemo((): BrowseParams[] => {
    if (!catalogue || !approval || packs?.length === 0) return [];
    const { ids, packs: whole, excluded } = approval.allowed;
    if (ids.length + whole.length === 0) return [];
    return (catalogue.path ? [catalogue.path] : placeable).flatMap((path) =>
      Array.from({ length: Math.max(1, Math.ceil(whole.length / MAX_ALLOWED_PACKS)) }, (_, part) => ({
        path,
        q: words || undefined,
        packs,
        use: 'in-game' as const,
        allowed: {
          ids: part === 0 ? ids : [],
          packs: whole.slice(part * MAX_ALLOWED_PACKS, (part + 1) * MAX_ALLOWED_PACKS),
          excluded,
        },
        results: true,
        includeWaveforms: false,
      })),
    );
  }, [catalogue, approval, packs, words]);
  const pages = useInfiniteQuery({
    queryKey: ['editor-approved-assets', user, gameId, requests],
    queryFn: ({ pageParam: { part, cursor }, signal }) => browserPage(requests[part]!, cursor, signal),
    initialPageParam: { part: 0 } as { part: number; cursor?: string },
    getNextPageParam: ({ nextCursor }, _pages, { part }) => {
      if (nextCursor) return { part, cursor: nextCursor };
      return part + 1 < requests.length ? { part: part + 1 } : undefined;
    },
    enabled: requests.length > 0,
    placeholderData: keepPreviousData,
    ...fresh,
  });
  const assets = useMemo(() => {
    if (!requests.length || !approval) return [];
    const found = new Map<string, AssetBrowserItem>();
    for (const asset of pages.data?.pages.flatMap((page) => page.assets) ?? []) {
      const item = asBrowserItem(asset, approval.allowed);
      if (item.kind !== 'tool' && item.state === 'allowed' && approval.inScope(item.id)) found.set(item.id, item);
    }
    return [...found.values()];
  }, [requests, approval, pages.data]);
  /* A chip that asks for nothing has nothing to miss, whatever went wrong for the chip before it. */
  const failed = catalogue ? queries.filter(({ isError }) => isError) : [];
  return {
    assets,
    loading: queries.some(({ isLoading }) => isLoading) || pages.isLoading,
    error: failed.length ? 'Could not load game assets.' : pages.isError ? 'Could not load the catalogue.' : undefined,
    /** Pages load again from the first one: the catalogue may have changed since. */
    retry: () => (failed.length ? failed : [pages]).forEach((query) => void query.refetch()),
    more:
      requests.length && pages.hasNextPage && !pages.isFetching && !pages.isError
        ? () => void pages.fetchNextPage()
        : undefined,
  };
}

/**
 * The catalogue cards that picture the game's own items, by asset id. The catalogue has none for a file the game made
 * itself, so what it was made from stands in. An item with neither shows its chip's icon.
 */
export function useItemPictures(
  gameId: string,
  items: AssetsChip['items'],
): Readonly<Record<string, AssetBrowserItem>> {
  const user = useSession().data?.user.id;
  const ids = [...new Set(items?.flatMap(({ asset, thumbnail }) => (thumbnail ? [] : (asset ?? []))))].sort();
  /* What each of the game's own files was made from. Only its lock file says so. */
  const made = useQuery({
    queryKey: ['editor-originals', user, gameId],
    queryFn: async ({ signal }) => {
      const path = `/games/${encodeURIComponent(gameId)}/editor/originals`;
      return (await api<{ originals: Record<string, string[]> }>(path, { signal })).originals;
    },
    enabled: ids.some((id) => id.startsWith('t3:')),
    staleTime: 300_000,
    retry: false,
  });
  const looks = ids.map((id) => [id, ...(made.data?.[id] ?? [])] as const);
  const { data } = useQuery({
    queryKey: ['editor-item-pictures', user, looks],
    queryFn: async ({ signal }) => {
      const allowed = { ids: [...new Set(looks.flat())], packs: [], excluded: [] };
      const cards = new Map<string, AssetBrowserItem>();
      let cursor: string | undefined;
      do {
        const page = await browserPage({ path: [], results: true, includeWaveforms: false, allowed }, cursor, signal);
        for (const asset of page.assets) cards.set(asset.id, asBrowserItem(asset));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      const found: Record<string, AssetBrowserItem> = {};
      for (const [id, ...originals] of looks) {
        const card = cards.get(id) ?? standIn(originals.flatMap((original) => cards.get(original) ?? []));
        if (card) found[id] = card;
      }
      return found;
    },
    enabled: ids.length > 0 && !made.isLoading,
    staleTime: 300_000,
    retry: false,
  });
  return data ?? none;
}

/** The first of a file's originals that shows a thing, or else a surface. A clip or a sound does not show how it looks. */
function standIn(originals: readonly AssetBrowserItem[]): AssetBrowserItem | undefined {
  const first = (...kinds: string[]) => originals.find(({ kind = '', image }) => image && kinds.includes(kind));
  return first('model', 'sprite', 'sheet', 'tile', 'effect', 'map', 'ui-kit') ?? first('texture', '');
}
