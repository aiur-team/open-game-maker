import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { queryClient } from '../../app/query';
import { api } from '../../lib/api/client';
import { REVIEW_LIST_MS, withDeadline } from '../../lib/api/deadline';
import { ReviewCard } from '../../features/worker-builds/ReviewCard';
import { ReviewSlice } from '../../features/worker-builds/ReviewSlice';
import { useReviewDictationTarget } from '../../features/worker-builds/useReviewDictationTarget';
import { legacyRoundAnswer, OUTCOME_CHOICE, roundCardItems } from './round-card-adapter';
import { GlassReviewOutcome } from '../../components/glass/GlassReviewCard';
import { usePromotionStep } from './usePromotionStep';
import type { MediaMeta as MediaMetaValue } from '@ogm/contracts';
import type { CreatorCommand } from '@ogm/contracts/browser';
import { answerCommand } from '../../features/commands-inbox/commands';
import { playCheckWords } from '../../features/commands-inbox/play-check-words';
import { UnreachableLine } from '../../features/live-preview/FrameCover';
import './round-media.css';

export type Round = {
  category?: 'art' | 'gameplay' | 'sound';
  buildId?: string | null;
  track?: string;
  works?: string[];
  limitations?: string[];
  /** The design decisions the round names, and the Commands that asked for it. */
  decisionIds?: string[];
  /** The open decisions among them, in the creator's words. */
  questions?: { question: string; recommendation: string }[];
  commandIds?: string[];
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
  onPendingChange,
  onPlay,
  isNew = false,
  readOnly = false,
  creatorId,
  taskCommand,
  actions,
  collapsed,
  onToggleCollapsed,
  pendingCount,
  initialDraft,
  onDraftChange,
  disabled,
}: {
  gameId: string;
  round: Round;
  onAnswered?(choice?: string): void;
  onPendingChange?(pending: boolean): void;
  onPlay?(): void;
  isNew?: boolean;
  readOnly?: boolean;
  creatorId?: string;
  taskCommand?: CreatorCommand;
  actions?: ReactNode;
  collapsed?: boolean;
  onToggleCollapsed?(): void;
  pendingCount?: number;
  initialDraft?: Partial<import('../../features/worker-builds/ReviewCard').ReviewCardDraft>;
  onDraftChange?(draft: import('../../features/worker-builds/ReviewCard').ReviewCardDraft): void;
  disabled?: boolean;
}) {
  const [saved, setSaved] = useState<import('../../features/worker-builds/ReviewCard').ReviewCardDraft>();
  const dictationTarget = useReviewDictationTarget(gameId, creatorId);
  const answer = useMutation({
    mutationFn: ({ verdict, note: answerNote, reReview: requested }: ReturnType<typeof legacyRoundAnswer>) =>
      taskCommand
        ? answerCommand(
            gameId,
            taskCommand,
            verdict,
            {
              likes: [verdict],
              dislikes: [],
              ...(answerNote.trim() ? { notes: answerNote } : {}),
              ...(verdict === 'needs_work' || answerNote.trim() || requested ? { reReview: requested } : {}),
            },
            creatorId,
          )
        : api(`/games/${encodeURIComponent(gameId)}/review-rounds/${encodeURIComponent(round.id)}/answer`, {
            method: 'POST',
            reauthenticate: true,
            ...(creatorId ? { expectedUserId: creatorId } : {}),
            json: {
              verdict,
              ...(verdict === 'needs_work' || answerNote.trim() || requested ? { reReview: requested } : {}),
              ...(answerNote.trim() ? { note: answerNote } : {}),
            },
          }),
    onSuccess: async (_data, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['game-commands', gameId] }),
        queryClient.invalidateQueries({ queryKey: ['creator-commands'] }),
      ]);
      await queryClient.invalidateQueries({ queryKey: key(gameId) });
      onAnswered?.(OUTCOME_CHOICE[variables.outcome]);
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
  const items = roundCardItems(round.media);
  const slice = round.sliceUrl ? (
    <ReviewSlice url={inAppPath(round.sliceUrl)} title={`Play the build for task ${round.ticket}`} />
  ) : undefined;
  /* A published build has an item of its own; a live round's build sits behind the card's Play button. */
  const published = round.track === 'prototype-publish';
  if (slice && published) {
    items.push({
      id: 'play',
      label: 'Playable build',
      image: items.find((item) => item.image && !item.original)?.image,
      playable: slice,
    });
  }
  if (!items.length) items.push({ id: 'round', label: 'Review this round' });
  const stored =
    !taskCommand && round.verdict && round.verdict !== 'dismissed'
      ? {
          votes: Object.fromEntries(
            items
              .filter((item) => !item.original)
              .map((item) => [
                item.id,
                round.verdict === 'approved'
                  ? ('up' as const)
                  : round.verdict === 'kill'
                    ? ('down' as const)
                    : ('changes' as const),
              ]),
          ),
          note: '',
          notes: {},
          again: round.reReview ?? false,
        }
      : undefined;
  const submit = async (draft: import('../../features/worker-builds/ReviewCard').ReviewCardDraft) => {
    const data = legacyRoundAnswer(draft, items, taskCommand?.options);
    onPendingChange?.(true);
    try {
      await answer.mutateAsync(data);
      setSaved(draft);
    } finally {
      onPendingChange?.(false);
    }
  };
  return (
    <section
      className="review-deck"
      aria-label={`Review for task ${round.ticket}`}
      data-decision-pending={!readOnly && !answer.isSuccess ? '' : undefined}
    >
      {isNew ? (
        <p className="review-round-new" role="status">
          New round
        </p>
      ) : null}
      <ReviewCard
        title={round.question || `Review for task ${round.ticket}`}
        round={round.round}
        items={items}
        answer={saved ?? stored}
        onSubmit={readOnly ? undefined : submit}
        actions={actions}
        collapsed={collapsed}
        onToggleCollapsed={onToggleCollapsed}
        pendingCount={pendingCount}
        initialDraft={initialDraft}
        onDraftChange={onDraftChange}
        dictationTarget={dictationTarget}
        disabled={disabled || answer.isPending || needsPreview}
        playUrl={round.playUrl ? inAppPath(round.playUrl) : undefined}
        onPlay={round.playUrl ? onPlay : undefined}
        playable={published ? undefined : slice}
      >
        {(round.sliceUrl || round.playUrl) && (
          <UnreachableLine
            gameId={gameId}
            build={round.track === 'prototype-publish' ? buildIn((round.sliceUrl ?? round.playUrl)!) : null}
          />
        )}
        {round.playUnchecked && <p role="status">{playCheckWords[round.playCheck ?? 'unchecked']}</p>}
        {round.buildId && !round.playUrl && !round.sliceUrl && !round.playUnchecked && (
          <p role="alert">The playable review is unavailable. Try again later.</p>
        )}
        {round.clipStatus === 'unchecked' && <p>Clip: unchecked</p>}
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
        {round.questions?.map(({ question, recommendation }, index) => (
          <p key={question}>
            {index === 0 && <strong>Weigh in on: </strong>}
            {question} Recommended: {recommendation}
          </p>
        ))}
      </ReviewCard>
      {answer.isSuccess && (
        <p role="status">
          <GlassReviewOutcome verdict={answer.variables.outcome} /> Saved ·{' '}
          {delivery.data?.status === 'sent' ? 'sent to agent' : 'sending to agent'}
          {delivery.data?.newRound ? ' · New round ready' : ''}
          {delivery.data?.nextPhase
            ? ` · Next phase: ${delivery.data.nextPhase.phase} (task ${delivery.data.nextPhase.ticket})`
            : ''}
          {promotion ? ` · ${promotion}` : ''}
        </p>
      )}
    </section>
  );
}

const buildIn = (url: string) => new URL(url, window.location.origin).searchParams.get('build');

function inAppPath(url: string): string {
  const parsed = new URL(url, window.location.origin);
  return `${parsed.pathname}${parsed.search}`;
}
