import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useReducer } from 'react';
import { useLocation } from 'react-router';

import { GlassEditorGoingLive, GlassEditorLive, GlassEditorNotLive } from '../../components/glass/GlassEditorRelease';
import { api, ApiError } from '../../lib/api/client';
import { timeAgo } from '../../lib/time-ago';
import { PROMOTION_WAITS } from '../review/usePromotionStep';

type Step = 'queued' | 'merging' | 'publishing' | 'promoting';
/** What the studio says about the newest change of the editor's chat that was sent to players (#4981). */
export type ChangeRelease = {
  roundId: string;
  jobId: string;
  title: string;
  step: Step | 'live' | 'drafted' | 'failed';
  version?: string;
  liveAt?: string;
  failedStep?: Step;
  reason?: string;
  mayRetry?: boolean;
  waitsFor?: keyof typeof PROMOTION_WAITS;
  playersHave?: string;
  /** Its maker alone opens the game: `drafted` is the end, and nobody else gets it. */
  private?: boolean;
};

const gameUrl = (gameId: string) => `/games/${encodeURIComponent(gameId)}`;
const releaseKey = (gameId: string, creatorId?: string) => ['change-release', gameId, creatorId];

export function useChangeRelease(gameId: string, creatorId: string | undefined) {
  return useQuery({
    queryKey: releaseKey(gameId, creatorId),
    enabled: !!creatorId,
    queryFn: () => api<{ change?: ChangeRelease | null }>(`${gameUrl(gameId)}/change-release`),
    /* A failed read, as while the studio restarts, is asked again; a refused one is not. */
    refetchInterval: ({ state }) =>
      state.error instanceof ApiError && [401, 403, 404].includes(state.error.status) ? false : 10_000,
    retry: false,
  }).data?.change;
}

const DONE: Record<Step, number> = { queued: 1, merging: 1, publishing: 2, promoting: 3 };
const STOPPED: Record<Step, string> = {
  queued: 'The change could not be merged.',
  merging: 'The change could not be merged.',
  publishing: 'The upload to prod stopped.',
  promoting: 'The last step to prod stopped.',
};

/** An approved change of the editor's chat on its way to players, with them, or stopped (EditorReviewLoop.dc.html). */
export function EditRelease({ gameId, change }: { gameId: string; change: ChangeRelease }) {
  const queries = useQueryClient();
  const { search } = useLocation();
  const retry = useMutation({
    mutationFn: () =>
      api(`${gameUrl(gameId)}/review-rounds/${encodeURIComponent(change.roundId)}/promotion/retry`, { method: 'POST' }),
    onSettled: () => queries.invalidateQueries({ queryKey: releaseKey(gameId).slice(0, 2) }),
  });
  const { title, step, version, liveAt, waitsFor } = change;
  const ended = step === 'live' || step === 'drafted';
  /* The time it names gets older by itself. */
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (!ended) return;
    const timer = setInterval(redraw, 60_000);
    return () => clearInterval(timer);
  }, [ended]);
  if (ended) {
    const since = [step === 'drafted' ? 'In your game' : version && `v${version}`, liveAt && timeAgo(liveAt)]
      .filter(Boolean)
      .join(' · ');
    return (
      <GlassEditorLive
        title={title}
        version={since}
        playUrl={`/g/${encodeURIComponent(gameId)}?mode=play`}
        own={step === 'drafted'}
      />
    );
  }
  if (step === 'failed') {
    const at = change.failedStep ?? 'publishing';
    /* When the last step stops, nobody here knows which version players got. */
    const why = change.reason === 'taken_back' ? 'The game went back to another version.' : STOPPED[at];
    const still = at !== 'promoting' && change.playersHave ? ` Prod still runs v${change.playersHave}.` : '';
    const report = new URLSearchParams(search);
    report.set('menu', 'bug');
    return (
      <GlassEditorNotLive
        title={title}
        reason={retry.isError ? 'It could not start again. Try again in a moment.' : `${why}${still}`}
        retrying={retry.isPending}
        onRetry={change.mayRetry ? () => retry.mutate() : undefined}
        reportTo={`?${report}`}
      />
    );
  }
  const last = waitsFor ? PROMOTION_WAITS[waitsFor] : change.private ? 'In your game' : 'Live on prod';
  /* A listed game waits before its upload, with nothing uploading meanwhile. */
  const steps = ['Approved', 'Merged', ...(waitsFor ? [] : ['Uploading new files']), last];
  return (
    <GlassEditorGoingLive title={title} steps={steps} done={waitsFor ? 2 : DONE[step]} takesFocus={retry.isSuccess} />
  );
}
