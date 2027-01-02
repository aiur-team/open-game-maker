import { useQuery } from '@tanstack/react-query';

import { api } from '../../lib/api/client';

// The promotion an approved creator edit starts (#3326): merge, CDN upload, prod, then Live.
const STEPS = {
  queued: 'Merge requested',
  merging: 'Merging',
  publishing: 'Uploading to the CDN',
  promoting: 'Promoting',
  live: 'Live',
  failed: 'Not promoted',
} as const;

/** A listed game gets its new version once nobody plays it (#5324). */
const WAITS = {
  somebody: 'Goes live when nobody plays',
  unknown: 'Waits: can’t tell whether somebody plays',
} as const;

/** The card's promotion step after a thumbs-up, or null when the round started none. */
export function usePromotionStep(gameId: string, roundId: string, approved: boolean): string | null {
  const promotion = useQuery({
    queryKey: ['review-round-promotion', gameId, roundId],
    enabled: approved,
    queryFn: () =>
      api<{ promotion: { step: keyof typeof STEPS; waitsFor?: keyof typeof WAITS } | null }>(
        `/games/${encodeURIComponent(gameId)}/review-rounds/${encodeURIComponent(roundId)}/promotion`,
      ),
    refetchInterval: (query) => (['live', 'failed'].includes(query.state.data?.promotion?.step ?? '') ? false : 15_000),
    retry: false,
  });
  const { step, waitsFor } = promotion.data?.promotion ?? {};
  return waitsFor ? WAITS[waitsFor] : step ? STEPS[step] : null;
}
