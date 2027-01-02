import { useQueries } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { asBrowserItem } from '../../components/asset-browser/data';
import { GlassAssetChip, GlassPane } from '../../components/glass';
import { AssetBrowserRatingsDialog } from '../../components/glass/asset-browser/AssetBrowserRatings';
import { AssetBrowserReviewDialog } from '../../components/glass/asset-browser/AssetBrowserReviewDialog';
import type { AssetBrowserVote } from '../../components/glass/asset-browser/types';
import { catalogueAsset } from '../../routes/catalogue/api';
import { readChatAssets, removeChatAssets, stageChatAssets, type ChatAsset, type SentAsset } from './asset-draft';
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

/** Once a review closes whose tag is gone or in the stack by now, the focus goes to what stands there instead. */
function useFocusAfterReview(list: RefObject<HTMLElement | null>, open: boolean) {
  useEffect(() => {
    const composer = open && list.current?.closest<HTMLElement>('aiur-composer');
    if (!composer) return;
    return () =>
      queueMicrotask(() => {
        if (document.activeElement !== document.body) return;
        const tags = [...composer.querySelectorAll<HTMLElement>('.ogm-glass-asset-chip-open')];
        (tags.find((tag) => !tag.closest('[data-stacked]')) ?? composer).focus({ preventScroll: true });
      });
  }, [list, open]);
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
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(room);
    return () => observer.disconnect();
  }, [assets]);
  useFocusAfterReview(list, open !== undefined);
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

/** "goblin brute" of "t1:example-pack/goblin-brute@1", for an asset the catalogue does not answer for. */
const nameOf = (id: string) => id.replace(/^.*\//u, '').replace(/@.*$/u, '').replaceAll('-', ' ');

/** The pieces that went out with a message, as they stood in the message box. */
export function SentAssetTags({ assets: sent }: { assets: readonly SentAsset[] }) {
  const pictures = useQueries({
    queries: sent.map(({ id }, index) => ({
      queryKey: ['catalogue-asset', id],
      queryFn: ({ signal }: { signal: AbortSignal }) => catalogueAsset(id!, signal),
      /* A stack shows only its first. */
      enabled: id !== undefined && (index === 0 || sent.length < STACK_FROM),
      staleTime: 300_000,
    })),
  });
  const assets = sent.map(({ id, name, note, review }, index) => {
    const found = pictures[index]?.data && asBrowserItem(pictures[index].data);
    return {
      id: id ?? `category:${name}`,
      name: found?.name ?? name ?? nameOf(id ?? ''),
      image: found?.image,
      review,
      note,
    };
  });
  return (
    <span className="asset-tags-sent">
      {assets.length >= STACK_FROM ? (
        <AssetStack assets={assets} />
      ) : (
        assets.map(({ id, name, ...tag }) => <GlassAssetChip key={id} label={name} {...tag} />)
      )}
    </span>
  );
}
