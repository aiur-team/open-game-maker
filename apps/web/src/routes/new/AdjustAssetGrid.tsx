import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect, useMemo, useRef } from 'react';
import { GlassAdjustTile, GlassButton } from '../../components/glass';
import { ApiError } from '../../lib/api/client';
import { assetLicence } from '../catalogue/licence';
import { previewUrl, type Asset } from '../catalogue/api';
import { distinctGameCount } from './adjust-usage';
import { fetchAdjustPage, type AdjustCatalogFilters, type AdjustPage } from './adjust-catalog';
import type { AdjustChoice } from './adjust-selection';
import './adjust-assets.css';

type PageCursor = { kindIndex: number; cursor?: string };

export function AdjustAssetGrid({
  filters,
  choices,
  onChoice,
  onPreview,
}: {
  filters: AdjustCatalogFilters;
  choices: Readonly<Record<string, AdjustChoice>>;
  onChoice(id: string, choice: AdjustChoice, asset: Asset): void;
  onPreview(asset: Asset): void;
}) {
  const queryClient = useQueryClient();
  const queryKey = useMemo(
    () => ['adjust-catalogue', filters.kind, filters.style, filters.pack, filters.query, filters.allowAiGenerated],
    [filters.kind, filters.style, filters.pack, filters.query, filters.allowAiGenerated],
  );
  const recovered = useRef(false);
  const kinds = filters.kind === 'sprite' ? ['sprite', 'sheet', 'tile'] : [filters.kind];
  useEffect(() => {
    recovered.current = false;
  }, [queryKey]);
  const result = useInfiniteQuery<
    AdjustPage,
    Error,
    InfiniteData<AdjustPage, PageCursor>,
    readonly unknown[],
    PageCursor
  >({
    queryKey,
    queryFn: ({ pageParam, signal }) =>
      fetchAdjustPage({ ...filters, kind: kinds[pageParam.kindIndex] }, pageParam.cursor, signal),
    initialPageParam: { kindIndex: 0, cursor: undefined as string | undefined },
    getNextPageParam: (page, _pages, last, params) => {
      if (page.nextCursor) {
        return params.some((param) => param.kindIndex === last.kindIndex && param.cursor === page.nextCursor)
          ? undefined
          : { kindIndex: last.kindIndex, cursor: page.nextCursor };
      }
      return last.kindIndex + 1 < kinds.length ? { kindIndex: last.kindIndex + 1, cursor: undefined } : undefined;
    },
    retry: false,
  });
  useEffect(() => {
    if (
      result.isFetchNextPageError &&
      result.error instanceof ApiError &&
      result.error.status === 409 &&
      !recovered.current
    ) {
      recovered.current = true;
      void queryClient.resetQueries({ queryKey, exact: true });
    }
  }, [result.isFetchNextPageError, result.error, queryClient, queryKey]);
  const root = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = root.current;
    if (
      node &&
      node.clientHeight > 0 &&
      node.scrollHeight <= node.clientHeight &&
      result.hasNextPage &&
      !result.isFetching &&
      !result.isFetchNextPageError
    )
      void result.fetchNextPage({ cancelRefetch: false });
  }, [result.data, result.hasNextPage, result.isFetching, result.isFetchNextPageError, result.fetchNextPage]);
  useEffect(() => {
    const node = sentinel.current;
    if (
      !node ||
      !result.hasNextPage ||
      result.isFetching ||
      result.isFetchNextPageError ||
      !('IntersectionObserver' in window)
    )
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void result.fetchNextPage({ cancelRefetch: false });
      },
      { root: node.parentElement },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [result.hasNextPage, result.isFetching, result.isFetchNextPageError, result.fetchNextPage]);
  const assets = [
    ...new Map(
      result.data?.pages
        .flatMap((page) => page.assets)
        .filter((asset) => asset.cardType !== 'collection')
        .map((asset) => [asset.id, asset]) ?? [],
    ).values(),
  ];
  const lastCursor = result.data?.pages.at(-1)?.nextCursor;
  const lastKind = result.data?.pageParams.at(-1)?.kindIndex;
  const cursorLoop =
    !!lastCursor &&
    !!result.data?.pageParams.some((param) => param.kindIndex === lastKind && param.cursor === lastCursor);
  if (result.isPending) return <p>Loading assets…</p>;
  if (result.isError && !result.data)
    return (
      <p role="alert">
        Assets are unavailable. <GlassButton onClick={() => void result.refetch()}>Retry</GlassButton>
      </p>
    );
  return (
    <div
      className="adjust-assets"
      ref={root}
      onScroll={(event) => {
        const node = event.currentTarget;
        if (node.scrollHeight - node.scrollTop - node.clientHeight < 160 && result.hasNextPage && !result.isFetching)
          void result.fetchNextPage({ cancelRefetch: false });
      }}
    >
      {assets.length === 0 && <p>No matching assets.</p>}
      {assets.map((asset) => (
        <GlassAdjustTile
          key={asset.id}
          variant="asset"
          title={asset.title}
          pack={asset.pack.title}
          image={previewUrl(asset)}
          kind={asset.kind}
          licence={assetLicence(asset)}
          usedInCount={distinctGameCount(asset.usedIn)}
          value={choices[asset.id]}
          onOpen={() => onPreview(asset)}
          onChange={(choice) => onChoice(asset.id, choice, asset)}
        />
      ))}
      <div ref={sentinel} aria-hidden="true" />
      {cursorLoop && (
        <p role="alert">
          The catalogue changed.{' '}
          <GlassButton onClick={() => void queryClient.resetQueries({ queryKey, exact: true })}>Retry</GlassButton>
        </p>
      )}
      {result.isFetchNextPageError && (
        <p role="alert">
          More assets are unavailable. <GlassButton onClick={() => void result.fetchNextPage()}>Retry</GlassButton>
        </p>
      )}
    </div>
  );
}
