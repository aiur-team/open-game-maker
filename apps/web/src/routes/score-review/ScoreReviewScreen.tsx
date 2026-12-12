import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { scoresPath } from '@ogm/contracts/scores';

import { StudioBackdrop } from '../../app/StudioChrome';
import { GlassButton, GlassOrb, GlassRow, GlassTag } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { api, ApiError } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import { useSession } from '../../lib/api/session';
import { useViewAs } from '../../lib/api/view-as';
import { useFocusable } from '../../lib/input';
import type { GameSummary } from '../games/types';
import './score-review.css';

type ReviewScore = {
  id: string;
  board: string;
  boardTitle?: string;
  player: string;
  value: number;
  at: string;
  source: 'web' | 'device';
  deviceName?: string;
  flags: string[];
};

type ReviewAction = 'approve' | 'hide';
type ReviewQueue = { entries: ReviewScore[] };

const flagLabels = new Map([
  ['unsigned', 'Missing device signature'],
  ['unsigned_device', 'Unverified device'],
  ['bad_signature', 'Device signature could not be verified'],
  ['implausible_value', 'Score outside the expected range'],
  ['too_fast', 'Run faster than expected'],
  ['seq_reused', 'Device reused a score number'],
  ['chain_gap', 'Earlier device records are missing'],
  ['clock_future', 'Device date is ahead'],
  ['burst', 'Many scores arrived in a short time'],
  ['unknown_board', 'Leaderboard unavailable in that game version'],
]);
const scoreFormat = new Intl.NumberFormat();
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

function isAccountChanged(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 409 &&
    error.body !== null &&
    typeof error.body === 'object' &&
    'error' in error.body &&
    error.body.error === 'account_changed'
  );
}

export function ScoreReviewScreen() {
  const { gameId = '' } = useParams();
  const { data: session } = useSession();
  const userId = session?.user.id;
  const sessionId = session?.session?.id;
  const viewAs = useViewAs(userId);
  const location = useLocation();
  const navigate = useNavigate();
  const goBack = () => {
    if (location.state?.fromGameDetail === true) void navigate(-1);
    else void navigate(`/all?spotlight=${encodeURIComponent(gameId)}`, { replace: true });
  };
  const back = useFocusable({ focusKey: 'score-review-back', onEnterPress: goBack });
  const client = useQueryClient();
  const path = scoresPath(gameId);
  const key = ['score-review', gameId, userId, sessionId] as const;
  const headers = userId ? { 'x-ogm-score-account': userId } : undefined;
  const viewingAsPlayer = viewAs === 'player';
  const game = useQuery({
    queryKey: ['score-review-access', gameId, userId, sessionId],
    queryFn: ({ signal }) =>
      withDeadline(signal, (requestSignal) =>
        api<Pick<GameSummary, 'canReviewScores' | 'ownerId'>>(`/games/${encodeURIComponent(gameId)}`, {
          signal: requestSignal,
        }),
      ),
    enabled: !!userId && !viewingAsPlayer,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
  const canReview =
    !viewingAsPlayer &&
    game.isSuccess &&
    game.data.canReviewScores === true &&
    (viewAs !== 'creator' || game.data.ownerId === userId);
  const queue = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      withDeadline(signal, (requestSignal) => api<ReviewQueue>(`${path}/review`, { headers, signal: requestSignal })),
    enabled: canReview,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
  const decide = useMutation({
    mutationKey: key,
    mutationFn: ({ id, action }: { id: string; action: ReviewAction }) =>
      withDeadline(new AbortController().signal, (signal) =>
        api(`${path}/${encodeURIComponent(id)}`, { method: 'PATCH', json: { action }, headers, signal }),
      ),
    onSuccess: (_result, { id, action }) => {
      if (document.activeElement?.getAttribute('data-score-review-id') === id) back.ref.current?.focus();
      client.setQueryData<ReviewQueue>(key, (current) =>
        current ? { entries: current.entries.filter((score) => score.id !== id) } : current,
      );
      void client.invalidateQueries({ queryKey: key });
      if (action === 'approve') void client.invalidateQueries({ queryKey: ['games', userId] });
    },
    onError: (error) => {
      if (error instanceof ApiError && [404, 409].includes(error.status)) {
        back.ref.current?.focus();
        if (!isAccountChanged(error)) void client.invalidateQueries({ queryKey: key });
      }
    },
  });

  useEffect(() => back.ref.current?.focus(), [back.ref]);
  const denied = [game.error, queue.error, decide.error].some(
    (error) => error instanceof ApiError && [401, 403].includes(error.status),
  );
  const accountChanged = isAccountChanged(queue.error) || isAccountChanged(decide.error);
  const unavailable = denied || viewingAsPlayer || (game.isSuccess && !canReview);
  const requestError = game.isError ? game : queue.isError ? queue : undefined;
  const tryAgain = () => void requestError?.refetch();
  const retry = useFocusable({
    focusable: Boolean(requestError && !unavailable && !accountChanged),
    onEnterPress: tryAgain,
  });
  const waiting = game.isPending || queue.isPending;

  return (
    <>
      <StudioBackdrop />
      <main
        className="score-review"
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.defaultPrevented) return;
          event.preventDefault();
          goBack();
        }}
      >
        <header className="score-review-head">
          <GlassOrb ref={back.ref} size="sm" aria-label="Back" onClick={goBack} onFocus={() => back.focusSelf()}>
            <Icon name="caretLeft" />
          </GlassOrb>
          <h1>Review scores</h1>
        </header>
        <div className="score-review-body">
          {accountChanged ? (
            <p role="alert">Your account changed. Reload this page to review scores.</p>
          ) : unavailable ? (
            <p role="alert">You don’t have access to review these scores.</p>
          ) : requestError ? (
            <p role="alert">
              Couldn’t load the scores.{' '}
              <GlassButton ref={retry.ref} size="sm" onClick={tryAgain} onFocus={() => retry.focusSelf()}>
                Try again
              </GlassButton>
            </p>
          ) : waiting ? (
            <p role="status">Loading scores…</p>
          ) : (
            <>
              {decide.isError && (
                <p role="alert">
                  {decide.error instanceof ApiError && [404, 409].includes(decide.error.status)
                    ? 'This score has already been reviewed.'
                    : 'Couldn’t save that decision. Try again.'}
                </p>
              )}
              {queue.data?.entries.length ? (
                <>
                  <p>
                    Players can see their own scores. Approval adds a score to its shared leaderboard when that board is
                    available.
                  </p>
                  <ul className="score-review-list" aria-label="Scores awaiting review">
                    {queue.data.entries.map((score) => (
                      <ScoreReviewRow
                        key={score.id}
                        score={score}
                        saving={decide.isPending}
                        onDecide={(action) => decide.mutate({ id: score.id, action })}
                      />
                    ))}
                  </ul>
                </>
              ) : (
                <p role="status">{queue.isFetching ? 'Loading scores…' : 'No scores need review.'}</p>
              )}
            </>
          )}
        </div>
      </main>
    </>
  );
}

function ScoreReviewRow({
  score,
  saving,
  onDecide,
}: {
  score: ReviewScore;
  saving: boolean;
  onDecide(action: ReviewAction): void;
}) {
  const hideScore = () => {
    if (!saving) onDecide('hide');
  };
  const approveScore = () => {
    if (!saving) onDecide('approve');
  };
  const hide = useFocusable({ onEnterPress: hideScore });
  const approve = useFocusable({ onEnterPress: approveScore });
  const description = useId();
  const achieved = new Date(score.at);
  return (
    <li>
      <GlassRow className="score-review-row">
        <GlassTag className="score-review-initial" aria-hidden="true">
          {Array.from(score.player)[0]?.toLocaleUpperCase()}
        </GlassTag>
        <div className="score-review-details" id={description}>
          <strong>{scoreFormat.format(score.value)}</strong>
          <span>
            {score.player} · {score.boardTitle ?? score.board} ·{' '}
            {score.deviceName ?? (score.source === 'web' ? 'Web' : 'Handheld')}
            {Number.isFinite(achieved.valueOf()) && (
              <>
                {' '}
                · <time dateTime={score.at}>{dateFormat.format(achieved)}</time>
              </>
            )}
          </span>
          <span>
            {score.flags.map((flag) => flagLabels.get(flag) ?? 'Score needs a check').join(' · ') ||
              'Score needs a check'}
          </span>
        </div>
        <div className="score-review-actions">
          <GlassOrb
            ref={hide.ref}
            size="sm"
            aria-label={`Hide score by ${score.player}`}
            aria-describedby={description}
            aria-disabled={saving}
            data-score-review-id={score.id}
            onClick={hideScore}
            onFocus={() => hide.focusSelf()}
          >
            <Icon name="eyeOff" />
          </GlassOrb>
          <GlassButton
            ref={approve.ref}
            size="sm"
            tone="go"
            aria-label={`Approve score by ${score.player}`}
            aria-describedby={description}
            aria-disabled={saving}
            data-score-review-id={score.id}
            onClick={approveScore}
            onFocus={() => approve.focusSelf()}
          >
            Approve
          </GlassButton>
        </div>
      </GlassRow>
    </li>
  );
}
