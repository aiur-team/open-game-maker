import { useQuery } from '@tanstack/react-query';

import { api, ApiError } from '../../lib/api/client';
import { isTransientAdminError } from '../admin/AdminError';
import type { GameSummary } from '../games/types';

// What a shareable `/play/<ref>` link resolves to: the game, with the slug it answers to today so a stale link can be
// rewritten to the current one.
export type PlayLinkGame = GameSummary & { slug?: string | null };

export async function resolvePlayLink(ref: string): Promise<PlayLinkGame> {
  const { game } = await api<{ game: PlayLinkGame }>(`/games/resolve/${encodeURIComponent(ref)}`);
  return game;
}

const linkRetries = {
  // A lost request says nothing about the link (#3979): ask again soon, and go on asking while the page says so. A
  // real answer, a refusal, is final.
  retry: (failures: number, error: Error) => isTransientAdminError(error) && failures < 2,
  refetchInterval: ({ state }: { state: { error: Error | null; errorUpdateCount: number } }) =>
    state.error !== null && isTransientAdminError(state.error) && Math.min(1_000 * 2 ** state.errorUpdateCount, 15_000),
  refetchOnReconnect: true,
} as const;

/** A wrong code counts against the person (10 an hour), so coming back to the page must not send it again. */
const codeRetries = { ...linkRetries, refetchOnWindowFocus: false } as const;

export function usePlayLink(ref: string) {
  return useQuery({
    queryKey: ['play-link', ref],
    queryFn: () => resolvePlayLink(ref),
    enabled: ref !== '',
    ...linkRetries,
  });
}

export function useBuildLink(slug: string, code: string) {
  return useQuery({
    queryKey: ['build-link', slug, code],
    queryFn: () =>
      api<{ gameId: string; buildId: string }>(
        `/games/resolve/${encodeURIComponent(slug)}/builds/${encodeURIComponent(code)}`,
      ),
    ...codeRetries,
  });
}

export function useShortLink(code: string) {
  return useQuery({
    queryKey: ['short-link', code],
    queryFn: () => api<{ path: string }>(`/short-links/${encodeURIComponent(code)}`),
    ...linkRetries,
  });
}

// 403 means the game exists but this visitor may not play it; 404 means the link points at nothing at all.
export type PlayLinkDenial = 'coming_soon' | 'denied' | 'missing' | 'unavailable';

export function playLinkDenial(error: unknown): PlayLinkDenial {
  if (error instanceof ApiError && error.status === 403) {
    if (
      typeof error.body === 'object' &&
      error.body !== null &&
      'error' in error.body &&
      error.body.error === 'coming_soon'
    )
      return 'coming_soon';
    return 'denied';
  }
  if (error instanceof ApiError && error.status === 404) return 'missing';
  return 'unavailable';
}

// Where a resolved link goes: a stale slug is first rewritten to the current one so the shared address heals, then the
// game opens in play mode with the link's own query (`chat`, for instance) intact.
export function playTarget(ref: string, game: PlayLinkGame, search: string): string {
  const canonical = game.slug ?? game.id;
  if (ref !== canonical && ref !== game.id) return `/play/${encodeURIComponent(canonical)}${search}`;
  const params = new URLSearchParams(search);
  params.set('mode', 'play');
  return `/g/${encodeURIComponent(game.id)}?${params.toString()}`;
}
