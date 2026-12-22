import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { queryClient } from '../../app/query';
import { api } from '../../lib/api/client';
import { REVIEW_LIST_MS, withDeadline } from '../../lib/api/deadline';
import { scrollToMessage } from '../../features/worker-builds/scroll-to-message';
import { ReReviewCheckbox, ReviewNoteField } from '../../features/worker-builds/ReReviewCheckbox';
import { GlassButton, GlassPlayButton, GlassStatus } from '../../components/glass';
import { SwipeVerdict } from '../../features/worker-builds/SwipeVerdict';
import { RoundMedia } from './RoundMedia';
import { usePromotionStep } from './usePromotionStep';
import type { MediaMeta as MediaMetaValue } from '@ogm/contracts';
import type { CreatorCommand } from '@ogm/contracts/browser';
import { answerCommand } from '../../features/commands-inbox/commands';
import { playCheckWords } from '../../features/commands-inbox/play-check-words';
import { UnreachableLine } from '../../features/live-preview/FrameCover';

export type Round = {
  category?: 'art' | 'gameplay' | 'sound';
  buildId?: string | null;
  track?: string;
  works?: string[];
  limitations?: string[];
  decisionIds?: string[];
  sourceTickets?: string[];
  clipStatus?: 'captured' | 'unchecked' | null;
  playUrl?: string | null;
  playUnchecked?: boolean;
  /** Where the iPhone check behind the withheld link stands. */
  playCheck?: keyof typeof playCheckWords | null;
  /** The reviewed build started in its scenario, which the card plays in place (#1281). */
  sliceUrl?: string | null;
  id: string;
  round?: number;
  superseded?: boolean;
  postedAt?: string;
  verdict?: 'approved' | 'needs_work' | 'kill' | 'dismissed' | null;
  verdictAt?: string | null;
  reReview?: boolean | null;
  changedPerNotesSha?: string | null;
  ticket: string;
  question: string | null;
  media: { kind: 'still' | 'clip' | 'audio'; id?: string; url?: string; role?: 'target'; meta?: MediaMetaValue }[];
};
const key = (gameId: string) => ['game-review-rounds', gameId] as const;

export function useReviewRounds(gameId: string) {
  return useQuery({
    queryKey: key(gameId),
    queryFn: ({ signal }) =>
      withDeadline(
        signal,
        (requestSignal) =>
          api<{ rounds: Round[] }>(`/games/${encodeURIComponent(gameId)}/review-rounds`, { signal: requestSignal }),
        REVIEW_LIST_MS,
      ),
    refetchInterval: 30_000,
    retry: false,
  });
}

export function RoundReviews({
  gameId,
  rounds,
  creatorId,
  readOnly,
}: {
  gameId: string;
  rounds: Round[];
  creatorId?: string;
  readOnly?: boolean;
}) {
  const previous = useRef(new Map<string, Set<string>>());
  const [newRounds, setNewRounds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const next = new Map<string, Set<string>>();
    for (const round of rounds) {
      const ids = next.get(round.ticket) ?? new Set<string>();
      ids.add(round.id);
      next.set(round.ticket, ids);
    }
    const replaced = rounds
      .filter((round) => previous.current.has(round.ticket) && !previous.current.get(round.ticket)?.has(round.id))
      .map((round) => round.id);
    if (replaced.length) setNewRounds((current) => new Set([...current, ...replaced]));
    previous.current = next;
  }, [rounds]);
  return (
    <>
      {rounds.map((round) => (
        <RoundCard
          key={round.id}
          gameId={gameId}
          round={round}
          creatorId={creatorId}
          readOnly={readOnly}
          isNew={newRounds.has(round.id)}
        />
      ))}
    </>
  );
}

export function RoundCard({
  gameId,
  round,
  onAnswered,
  swipe = false,
  onPendingChange,
  onPlay,
  isNew = false,
  readOnly = false,
  creatorId,
  taskCommand,
}: {
  gameId: string;
  round: Round;
  onAnswered?(choice?: string): void;
  swipe?: boolean;
  onPendingChange?(pending: boolean): void;
  onPlay?(): void;
  isNew?: boolean;
  readOnly?: boolean;
  creatorId?: string;
  taskCommand?: CreatorCommand;
}) {
  const [note, setNote] = useState('');
  const [reReview, setReReview] = useState(false);
  const answer = useMutation({
    mutationFn: ({
      verdict,
      note: answerNote,
      reReview: requested,
    }: {
      verdict: 'approved' | 'needs_work';
      note: string;
      reReview?: boolean;
    }) =>
      taskCommand
        ? answerCommand(
            gameId,
            taskCommand,
            verdict,
            {
              likes: [verdict],
              dislikes: [],
              ...(answerNote.trim() ? { notes: answerNote } : {}),
              ...(verdict === 'needs_work' || answerNote.trim() || requested === true
                ? { reReview: requested ?? false }
                : {}),
            },
            creatorId,
          )
        : api(`/games/${encodeURIComponent(gameId)}/review-rounds/${encodeURIComponent(round.id)}/answer`, {
            method: 'POST',
            reauthenticate: true,
            ...(creatorId ? { expectedUserId: creatorId } : {}),
            json: {
              verdict,
              ...(verdict === 'needs_work' || answerNote.trim() || requested === true
                ? { reReview: requested ?? false }
                : {}),
              ...(answerNote.trim() ? { note: answerNote } : {}),
            },
          }),
    onSuccess: async (_data, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['game-commands', gameId] }),
        queryClient.invalidateQueries({ queryKey: ['creator-commands'] }),
      ]);
      await queryClient.invalidateQueries({ queryKey: key(gameId) });
      onAnswered?.(variables.verdict === 'approved' ? 'Looks right' : 'Needs work');
    },
  });
  const delivery = useQuery({
    queryKey: ['review-round-status', gameId, round.id],
    enabled: answer.isSuccess,
    queryFn: () =>
      api<{ status: 'open' | 'pending' | 'sent'; nextPhase?: { phase: string; ticket: string }; newRound?: boolean }>(
        `/games/${encodeURIComponent(gameId)}/review-rounds/${encodeURIComponent(round.id)}/status`,
      ),
    refetchInterval: 30_000,
    retry: false,
  });
  const promotion = usePromotionStep(gameId, round.id, answer.isSuccess && answer.variables.verdict === 'approved');
  const needsPreview =
    Boolean(round.buildId) && round.track !== 'prototype-publish' && round.buildId !== `live-${round.id}`;
  const media = (
    <>
      <RoundMedia media={round.media} />
      {round.sliceUrl ? (
        <div className="review-deck-playable">
          <iframe
            allow="autoplay; fullscreen; gamepad"
            className="review-slice"
            loading="lazy"
            src={inAppPath(round.sliceUrl)}
            title={`Play the build for ticket ${round.ticket}`}
          />
        </div>
      ) : null}
      {round.question ? <p>{round.question}</p> : null}
      {taskCommand?.ticket && <p>Ticket {taskCommand.ticket}</p>}
      {round.playUrl ? (
        <p>
          {/* The build opens in the game's editor inside the app; a new tab would take a home-screen app to the browser. */}
          <GlassPlayButton to={inAppPath(round.playUrl)} onClick={onPlay} />
        </p>
      ) : null}
      {round.sliceUrl || round.playUrl ? <UnreachableLine published={round.track === 'prototype-publish'} /> : null}
      {round.playUnchecked ? (
        <p role="status">{playCheckWords[round.playCheck ?? 'unchecked']}</p>
      ) : (
        round.buildId && !round.playUrl && <p role="alert">The playable review is unavailable. Try again later.</p>
      )}
      {round.clipStatus === 'unchecked' ? <p>Clip: unchecked</p> : null}
      {round.works?.length ? (
        <p>
          <strong>Works now:</strong> {round.works.join('; ')}
        </p>
      ) : null}
      {round.limitations?.length ? (
        <p>
          <strong>Known limitations:</strong> {round.limitations.join('; ')}
        </p>
      ) : null}
      {round.decisionIds?.length ? (
        <p>
          <strong>Weigh in on:</strong> {round.decisionIds.join(', ')}
        </p>
      ) : null}
    </>
  );
  return (
    <section
      className="review-deck"
      aria-label={`Review for ticket ${round.ticket}`}
      data-decision-pending={!readOnly && !answer.isSuccess ? '' : undefined}
    >
      {isNew ? (
        <p className="review-round-new" role="status">
          New round
        </p>
      ) : null}
      {readOnly ? (
        media
      ) : swipe ? (
        <SwipeVerdict
          disabled={answer.isPending || answer.isSuccess || needsPreview}
          onPendingChange={onPendingChange}
          onSend={async (verdict, answerNote, requested) => {
            await answer.mutateAsync({ verdict, note: answerNote, reReview: requested });
          }}
        >
          {media}
        </SwipeVerdict>
      ) : (
        <>
          {media}
          <ReviewNoteField
            disabled={answer.isPending || answer.isSuccess || needsPreview}
            value={note}
            maxLength={3900}
            onChange={setNote}
          >
            <ReReviewCheckbox
              checked={reReview}
              disabled={answer.isPending || answer.isSuccess || needsPreview}
              onChange={setReReview}
            />
          </ReviewNoteField>
          <div className="review-deck-actions">
            <GlassButton
              disabled={answer.isPending || answer.isSuccess || needsPreview}
              onClick={() => answer.mutate({ verdict: 'approved', note, reReview })}
            >
              Looks right
            </GlassButton>
            <GlassButton
              disabled={answer.isPending || answer.isSuccess || needsPreview}
              onClick={() => answer.mutate({ verdict: 'needs_work', note, reReview })}
            >
              Needs work
            </GlassButton>
          </div>
        </>
      )}
      {answer.isSuccess && (
        <p role="status">
          <GlassStatus tone="done">
            {answer.variables.verdict === 'approved' ? 'Looks right' : 'Needs work'}
          </GlassStatus>{' '}
          Saved · {delivery.data?.status === 'sent' ? 'sent to agent' : 'sending to agent'}
          {delivery.data?.newRound ? ' · New round ready' : ''}
          {delivery.data?.nextPhase
            ? ` · Next phase: ${delivery.data.nextPhase.phase} (ticket ${delivery.data.nextPhase.ticket})`
            : ''}
          {promotion ? ` · ${promotion}` : ''}
        </p>
      )}
      {answer.isError ? (
        <p role="alert" ref={scrollToMessage}>
          The review may not have sent. Tap the same verdict to retry.
        </p>
      ) : null}
    </section>
  );
}

function inAppPath(url: string): string {
  const parsed = new URL(url, window.location.origin);
  return `${parsed.pathname}${parsed.search}`;
}
