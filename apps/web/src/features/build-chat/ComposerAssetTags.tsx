import { useQueries } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState } from 'react';

import { asBrowserItem } from '../../components/asset-browser/data';
import { GlassAssetChip, GlassPane } from '../../components/glass';
import { AssetBrowserRatingsDialog } from '../../components/glass/asset-browser/AssetBrowserRatings';
import { AssetBrowserReviewDialog } from '../../components/glass/asset-browser/AssetBrowserReviewDialog';
import type { AssetBrowserVote } from '../../components/glass/asset-browser/types';
import { catalogueAsset } from '../../routes/catalogue/api';
import { readChatAssets, removeChatAssets, stageChatAssets, type ChatAsset } from './asset-draft';
import './composer-asset-tags.css';

/** From this many on, the tags are one stack. */
const STACK_FROM = 5;
const MOST_ROWS = 2;
const GAP = 6;

/** "Torch + 4 more", with the other tags behind it. */
function AssetStack({ assets, onOpen }: { assets: readonly ChatAsset[]; onOpen?(anchor: HTMLElement): void }) {
  const [first, ...more] = assets;
  return (
    <span className="asset-tag-stack">
      <GlassPane className="ogm-glass-asset-chip asset-tag-behind" aria-hidden="true" />
      <GlassPane className="ogm-glass-asset-chip asset-tag-behind" aria-hidden="true" />
      <GlassAssetChip label={`${first!.name} + ${more.length} more`} image={first!.image} onOpen={onOpen} />
    </span>
  );
}

/**
 * What goes along with the next message: a tag each while they are few and fit in two rows, otherwise one stack. A tag
 * opens that asset's review, the stack the reviews of all of them (#5150).
 */
export function ComposerAssetTags({ draftKey, assets }: { draftKey: string; assets: readonly ChatAsset[] }) {
  const list = useRef<HTMLDivElement>(null);
  const [tooTall, setTooTall] = useState(false);
  const [open, setOpen] = useState<{ anchor: HTMLElement; id?: string }>();
  useLayoutEffect(() => {
    const element = list.current;
    const room = element?.closest('.composer-asset-tags');
    if (!element || !room) return;
    /* The tags keep their width while the stack shows, so that it is known when they fit again. */
    const measure = () => {
      const [width, chips] = [
        room.clientWidth - 8,
        room.querySelectorAll<HTMLElement>('[role] > .ogm-glass-asset-chip'),
      ];
      let [rows, used] = [1, 0];
      for (const { offsetWidth } of chips) {
        if (used && used + offsetWidth > width) [rows, used] = [rows + 1, 0];
        used += offsetWidth + GAP;
      }
      setTooTall(rows > MOST_ROWS);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(room);
    return () => observer.disconnect();
  }, [assets]);
  const stacked = assets.length >= STACK_FROM || tooTall;
  const change = (asset: ChatAsset, vote: AssetBrowserVote | null | undefined, note?: string) => {
    const now = readChatAssets(draftKey).find(({ id }) => id === asset.id) ?? asset;
    stageChatAssets(draftKey, [
      { ...now, review: vote === undefined ? now.review : vote, ...(note === undefined ? {} : { note }) },
    ]);
  };
  const one = assets.find(({ id }) => id === open?.id);
  return (
    <>
      <div role="group" aria-label="Tagged assets" ref={list} data-stacked={stacked || undefined}>
        {assets.map((asset) => (
          <GlassAssetChip
            key={asset.id}
            label={asset.name}
            image={asset.image}
            review={asset.review ?? undefined}
            note={asset.note}
            onOpen={(anchor) => setOpen({ anchor, id: asset.id })}
            onRemove={() => removeChatAssets(draftKey, [asset])}
          />
        ))}
      </div>
      {stacked ? <AssetStack assets={assets} onOpen={(anchor) => setOpen({ anchor })} /> : null}
      {open && one ? (
        <AssetBrowserReviewDialog
          review={{
            title: one.name,
            vote: one.review ?? undefined,
            note: one.note,
            canAllow: true,
            previews: [{ id: one.id, image: one.image ? { src: one.image, mode: 'contain' } : undefined }],
            onApply: (vote, note) => change(one, vote, note),
          }}
          anchor={open.anchor}
          onClose={() => setOpen(undefined)}
        />
      ) : null}
      {open && open.id === undefined ? (
        <AssetBrowserRatingsDialog
          ratings={{
            entries: assets.map((asset) => ({
              item: { id: asset.id, name: asset.name, image: asset.image },
              vote: asset.review ?? undefined,
              note: asset.note,
            })),
            onChange: (item, vote, note) => change({ id: item.id, name: item.name }, vote, note),
            onRemove: ({ id }) =>
              removeChatAssets(
                draftKey,
                readChatAssets(draftKey).filter((asset) => asset.id === id),
              ),
          }}
          anchor={open.anchor}
          onClose={() => setOpen(undefined)}
        />
      ) : null}
    </>
  );
}

/** A sent message's own words, and the assets that `withChatAssetIds` put before them. */
export function sentAssets(text: string): { words: string; assets: readonly string[] } {
  const [, ids] = /^Asset IDs: (\[.*\])$/mu.exec(text) ?? [];
  if (!ids) return { words: text, assets: [] };
  const words = text.replaceAll(/^Asset (IDs|notes|reviews|categories): .*$/gmu, '').trim();
  return { words, assets: JSON.parse(ids) as string[] };
}

export function SentAssetTags({ assets: ids }: { assets: readonly string[] }) {
  const assets = useQueries({
    queries: ids.map((id) => ({
      queryKey: ['catalogue-asset', id],
      queryFn: ({ signal }: { signal: AbortSignal }) => catalogueAsset(id, signal),
      staleTime: 300_000,
    })),
  }).flatMap(({ data }) => (data ? [asBrowserItem(data)] : []));
  if (!assets.length) return null;
  return (
    <span className="asset-tags-sent">
      {assets.length >= STACK_FROM ? (
        <AssetStack assets={assets} />
      ) : (
        assets.map(({ id, name, image }) => <GlassAssetChip key={id} label={name} image={image} />)
      )}
    </span>
  );
}
