import { useQuery } from '@tanstack/react-query';
import { GlassPlayButton, GlassReviewPlay } from '../../components/glass';
import { api } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { playCheckWords } from './play-check-words';

type Status = { state: 'unchecked' | 'checking' | 'fail' | 'pass'; generation?: string; url?: string };

/** Never reuse one session's Play verdict for a different signed-in user. */
export function useReviewPlayGate(gameId: string, url: string | undefined) {
  const session = useSession();
  const sessionId = session.data?.session?.id;
  const query = useQuery({
    queryKey: ['review-play-check', gameId, url, sessionId],
    queryFn: () =>
      api<Status>(`/games/${encodeURIComponent(gameId)}/review-play-check?url=${encodeURIComponent(url!)}`),
    enabled: Boolean(gameId && url && sessionId),
    /* Fast only while a check is running; a verdict changes rarely. */
    refetchInterval: ({ state }) => (state.data?.state === 'checking' ? 5000 : 30_000),
    retry: false,
  });
  const pending =
    Boolean(url) && (session.isPending || Boolean(sessionId && (query.isPending || query.data?.state === 'checking')));
  const failed = query.isError || query.data?.state === 'fail';
  if (!url || !sessionId || failed || query.data?.state !== 'pass') {
    const state = query.data?.state;
    /* Silent until the first answer: a card that turns out to be checked must not say otherwise first. */
    if (!url || (pending && !state)) return { checked: false as const, pending, failed, words: undefined };
    const words = playCheckWords[state === 'checking' || state === 'fail' ? state : 'unchecked'];
    return { checked: false as const, pending, failed, words };
  }
  /* A stored link may name this app's other address, which this device may not reach: open it on the one in use. */
  const { pathname, search } = new URL(query.data.url ?? url, window.location.origin);
  const target = new URL(`${window.location.origin}${pathname}${search}`);
  if (target.pathname.startsWith('/live/')) {
    if (!query.data.generation)
      return { checked: false as const, pending: false, failed: false, words: playCheckWords.unchecked };
    target.searchParams.set('generation', query.data.generation);
  }
  return { checked: true as const, pending: false, failed: false, words: undefined, url: target.href };
}

export function CheckedPlayLink({
  gameId,
  url,
  reviewCard = false,
}: {
  gameId: string;
  url: string;
  reviewCard?: boolean;
}) {
  const gate = useReviewPlayGate(gameId, url);
  if (gate.checked) return reviewCard ? <GlassReviewPlay href={gate.url} /> : <GlassPlayButton href={gate.url} />;
  return gate.words ? <p role="status">{gate.words}</p> : null;
}
