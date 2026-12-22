import { useMemo, useRef, useState } from 'react';
import type { ScopeChoices } from '@ogm/contracts';
import type { SoundRatings } from '../../components/asset-browser/AssetBrowser';
import type { AssetBrowserItem, AssetBrowserVote } from '../../components/glass/asset-browser/types';
import {
  newGameAssetDraftKey,
  readChatAssets,
  removeChatAssets,
  stageChatAssets,
} from '../../features/build-chat/asset-draft';
import { emptyAdjustSelection } from './adjust-selection';

export function useNewGameAssetChoices() {
  const [assetPicks, setAssetPicks] = useState<readonly AssetBrowserItem[]>([]);
  const [soundPicks, setSoundPicks] = useState<readonly AssetBrowserItem[]>([]);
  const [assetRatings, setAssetRatings] = useState<SoundRatings>({});
  const [soundRatings, setSoundRatings] = useState<SoundRatings>({});
  const reviewSnapshot = useRef<SoundRatings | null>(null);
  const [reviewsLocked, setReviewsLocked] = useState(false);
  const assetPacks = useRef(new Map<string, string>());
  const stagedVisualIds = useRef(new Set<string>());
  const ratings = useMemo(() => ({ ...assetRatings, ...soundRatings }), [assetRatings, soundRatings]);
  const preferences = useMemo(
    () => assetPreferences([...assetPicks, ...soundPicks], ratings),
    [assetPicks, soundPicks, ratings],
  );
  const adjust = useMemo(() => {
    const result = emptyAdjustSelection();
    for (const { id, review, categoryPath } of preferences) {
      if (!categoryPath && review) result.asset[id] = review;
    }
    return result;
  }, [preferences]);
  const visualWants = useMemo(() => {
    const wanted = new Map(assetPicks.map((item) => [item.id, item]));
    for (const item of Object.values(assetRatings)) {
      if (item.categoryPath) continue;
      if (item.kind === 'want') wanted.set(item.id, item);
      else if (item.kind === 'avoid') wanted.delete(item.id);
    }
    return [...wanted.values()];
  }, [assetPicks, assetRatings]);
  const rate = (sound: boolean, items: readonly AssetBrowserItem[], vote?: AssetBrowserVote | null, note?: string) => {
    if (reviewSnapshot.current) return false;
    const updated = { ...(sound ? soundRatings : assetRatings) };
    const at = new Date().toISOString();
    for (const item of items) {
      const { id, name, image, categoryPath, packId } = item;
      const kind = vote === undefined ? updated[id]?.kind : (vote ?? undefined);
      const text = note === undefined ? updated[id]?.note : note;
      if (kind || text) updated[id] = { id, name, image, categoryPath, kind, note: text, at, pending: false, item };
      else delete updated[id];
      if (packId) assetPacks.current.set(id, packId);
    }
    (sound ? setSoundRatings : setAssetRatings)(updated);
    return true;
  };
  const clearVisual = () => {
    if (reviewSnapshot.current) return;
    setAssetPicks([]);
    setAssetRatings({});
    removeChatAssets(
      newGameAssetDraftKey,
      readChatAssets(newGameAssetDraftKey).filter(({ id }) => stagedVisualIds.current.has(id)),
    );
    stagedVisualIds.current.clear();
  };
  const attach = (sound: boolean, items: readonly AssetBrowserItem[]) => {
    if (!sound) for (const { id } of items) stagedVisualIds.current.add(id);
    stageChatAssets(newGameAssetDraftKey, items);
  };
  const lockReviews = () => {
    if (!reviewSnapshot.current) {
      reviewSnapshot.current = Object.fromEntries(Object.entries(ratings).filter(([, item]) => !item.categoryPath));
      setReviewsLocked(true);
    }
    return reviewSnapshot.current;
  };
  return {
    assetPicks,
    setAssetPicks,
    soundPicks,
    setSoundPicks,
    assetRatings,
    soundRatings,
    ratings,
    adjust,
    preferences,
    visualWants,
    rate,
    lockReviews,
    clearVisual,
    attach,
    reviewsLocked,
    assetPacks,
  };
}

export function assetPreferences(
  picks: readonly AssetBrowserItem[],
  ratings: SoundRatings,
): NonNullable<ScopeChoices['assetPreferences']> {
  const entries = new Map<string, NonNullable<ScopeChoices['assetPreferences']>[number]>();
  for (const { id, name, categoryPath } of picks) {
    entries.set(id, {
      id,
      name: name.slice(0, 200),
      review: 'want',
      ...(categoryPath ? { categoryPath: [...categoryPath] } : {}),
    });
  }
  for (const { id, name, kind, categoryPath, note } of Object.values(ratings)) {
    const review = kind ?? entries.get(id)?.review;
    const base = { id, name: name.slice(0, 200), ...(categoryPath ? { categoryPath: [...categoryPath] } : {}) };
    if (review) entries.set(id, { ...base, review, ...(note ? { note } : {}) });
    else if (note) entries.set(id, { ...base, note });
  }
  return [...entries.values()];
}
