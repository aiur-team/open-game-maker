import { useMemo, useRef, useState } from 'react';
import type { ScopeChoices } from '@ogm/contracts';
import type { DraftRatings } from '../../components/asset-browser/use-asset-ratings';
import type { AssetBrowserItem, AssetBrowserVote } from '../../components/glass/asset-browser/types';
import { useKept } from '../../features/scope-chat/wizard-memory';
import { emptyAdjustSelection } from './adjust-selection';

export function useNewGameAssetChoices() {
  const [assetPicks, setAssetPicks] = useKept<readonly AssetBrowserItem[]>('assetPicks', []);
  const [soundPicks, setSoundPicks] = useKept<readonly AssetBrowserItem[]>('soundPicks', []);
  // Without its thumb, a selection that was about to be turned down would come back as wanted.
  const [assetVote, setAssetVote] = useKept<AssetBrowserVote | null | undefined>('assetVote', undefined);
  const [soundVote, setSoundVote] = useKept<AssetBrowserVote | null | undefined>('soundVote', undefined);
  const [assetRatings, setAssetRatings] = useKept<DraftRatings>('assetRatings', {});
  const [soundRatings, setSoundRatings] = useKept<DraftRatings>('soundRatings', {});
  const reviewSnapshot = useRef<DraftRatings | null>(null);
  const [reviewsLocked, setReviewsLocked] = useState(false);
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
    const wanted = new Map(assetPicks.filter(({ categoryPath }) => !categoryPath).map((item) => [item.id, item]));
    for (const item of Object.values(assetRatings)) {
      if (item.categoryPath) continue;
      if (item.kind === 'want') wanted.set(item.id, item);
      else if (item.kind === 'avoid') wanted.delete(item.id);
    }
    return [...wanted.values()];
  }, [assetPicks, assetRatings]);
  const rate = (sound: boolean, items: readonly AssetBrowserItem[], vote?: AssetBrowserVote | null, note?: string) => {
    if (reviewSnapshot.current) return false;
    const at = new Date().toISOString();
    (sound ? setSoundRatings : setAssetRatings)((previous) => {
      const updated = { ...previous };
      for (const item of items) {
        const { id, name, image, categoryPath } = item;
        const kind = vote === undefined ? updated[id]?.kind : (vote ?? undefined);
        const text = note === undefined ? updated[id]?.note : note;
        if (kind || text) updated[id] = { id, name, image, categoryPath, kind, note: text, at, pending: false, item };
        else delete updated[id];
      }
      return updated;
    });
    return true;
  };
  const clearVisual = () => {
    if (reviewSnapshot.current) return;
    setAssetPicks([]);
    setAssetVote(undefined);
    setAssetRatings({});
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
    assetVote,
    setAssetVote,
    soundVote,
    setSoundVote,
    assetRatings,
    soundRatings,
    ratings,
    adjust,
    preferences,
    visualWants,
    rate,
    lockReviews,
    clearVisual,
    reviewsLocked,
  };
}

export function assetPreferences(
  picks: readonly AssetBrowserItem[],
  ratings: DraftRatings,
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
