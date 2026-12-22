import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';

import type { CreatorCommand, DesignDoc } from '@ogm/contracts/browser';
import { answerCommand } from '../../features/commands-inbox/commands';

import { queryClient } from '../../app/query';
import { mountGameFrame, type GameFrameState } from '../../features/editor/frame';
import { FrameCover, UnreachableLine } from '../../features/live-preview/FrameCover';
import { api } from '../../lib/api/client';
import { REVIEW_LIST_MS, withDeadline } from '../../lib/api/deadline';
import { ReviewCard, type ReviewCardDraft } from '../../features/worker-builds/ReviewCard';
import { useReviewDictationTarget } from '../../features/worker-builds/useReviewDictationTarget';
import { GlassReviewOutcome } from '../../components/glass/GlassReviewCard';
import { legacyRoundAnswer, roundCardItems } from './round-card-adapter';
import { useReviewPlayGate } from '../../features/commands-inbox/review-play-gate';
import type { Round } from './RoundReviews';

export type Preview = {
  ticket: string;
  buildId: string;
  createdAt: string;
  pendingMessage?: string;
  title?: string;
  question?: string;
};
const key = (gameId: string) => ['game-previews', gameId] as const;

export function usePreviews(gameId: string, enabled = true) {
  return useQuery({
    queryKey: key(gameId),
    queryFn: ({ signal }) =>
      withDeadline(
        signal,
        (requestSignal) =>
          api<{ previews: Preview[] }>(`/games/${encodeURIComponent(gameId)}/previews`, { signal: requestSignal }),
        REVIEW_LIST_MS,
      ),
    refetchInterval: 30_000,
    retry: false,
    enabled,
  });
}

export function PreviewReviews({
  gameId,
  previews,
  creatorId,
  readOnly,
}: {
  gameId: string;
  previews: Preview[];
  creatorId?: string;
  readOnly?: boolean;
}) {
  const { hash } = useLocation();
  useEffect(() => {
    if (hash.startsWith('#preview-')) {
      try {
        document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView();
      } catch {
        // An invalid fragment cannot identify a preview.
      }
    }
  }, [hash, previews]);
  return (
    <>
      {previews.map((preview) => (
        <PreviewCard
          key={preview.buildId}
          gameId={gameId}
          preview={preview}
          creatorId={creatorId}
          readOnly={readOnly}
        />
      ))}
    </>
  );
}

export function PreviewCard({
  gameId,
  preview,
  onAnswered,
  swipe = false,
  onPendingChange,
  media = [],
  roundId,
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
  preview: Preview;
  onAnswered?(choice?: string): void;
  swipe?: boolean;
  onPendingChange?(pending: boolean): void;
  media?: readonly Round['media'][number][];
  roundId?: string;
  readOnly?: boolean;
  creatorId?: string;
  taskCommand?: CreatorCommand;
  actions?: ReactNode;
  collapsed?: boolean;
  onToggleCollapsed?(): void;
  pendingCount?: number;
  initialDraft?: Partial<ReviewCardDraft>;
  onDraftChange?(draft: ReviewCardDraft): void;
  disabled?: boolean;
}) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [saved, setSaved] = useState<ReviewCardDraft>();
  const dictationTarget = useReviewDictationTarget(gameId, creatorId);
  const pending = /^Preview review of preview-[0-9a-f-]{36}: (looks right|needs work)\.(?:\n([\s\S]*))?$/u.exec(
    taskCommand ? '' : (preview.pendingMessage ?? ''),
  );
  const pendingNote = pending?.[2] ?? '';
  const suffix = /\n?Re-review: (required|unchecked; use discretion)\.$/u.exec(pendingNote);
  const actualNote = suffix ? pendingNote.slice(0, suffix.index) : pendingNote;
  const actualReReview = suffix?.[1] === 'required';
  const swipeControls = swipe && !pending;
  const [frame, setFrame] = useState<GameFrameState['bridgeState']>('connecting');
  const [frameReady, setFrameReady] = useState(false);
  const path = `/games/${encodeURIComponent(gameId)}/previews/${encodeURIComponent(preview.ticket)}`;
  const checkParams = new URLSearchParams({ build: preview.buildId, preview: preview.ticket });
  const checkUrl = new URL(`/g/${encodeURIComponent(gameId)}/review-play-test?${checkParams}`, window.location.origin)
    .href;
  const gate = useReviewPlayGate(gameId, checkUrl);
  const design = useQuery({
    queryKey: ['preview-design', gameId, preview.buildId],
    queryFn: () =>
      api<{ rev: number; doc: DesignDoc }>(`${path}/design?buildId=${encodeURIComponent(preview.buildId)}`),
    retry: false,
  });
  const answer = useMutation({
    mutationFn: ({
      verdict,
      answerNote,
      reReview: requested,
    }: {
      verdict: 'looks right' | 'needs work';
      answerNote: string;
      reReview?: boolean;
    }) =>
      taskCommand
        ? answerCommand(
            gameId,
            taskCommand,
            verdict === 'looks right' ? 'approved' : 'needs_work',
            {
              likes: [verdict === 'looks right' ? 'approved' : 'needs_work'],
              dislikes: [],
              ...(answerNote.trim() ? { notes: answerNote } : {}),
              ...(verdict === 'needs work' || answerNote.trim() || requested === true || (pending && actualReReview)
                ? { reReview: pending ? actualReReview : (requested ?? false) }
                : {}),
            },
            creatorId,
          )
        : api(`${path}/answer`, {
            method: 'POST',
            reauthenticate: true,
            ...(creatorId ? { expectedUserId: creatorId } : {}),
            json: {
              buildId: preview.buildId,
              verdict,
              ...(verdict === 'needs work' || answerNote.trim() || requested === true || (pending && actualReReview)
                ? { reReview: pending ? actualReReview : (requested ?? false) }
                : {}),
              ...(answerNote.trim() ? { note: answerNote } : {}),
            },
          }),
    onSuccess: async (_data, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['game-commands', gameId] }),
        queryClient.invalidateQueries({ queryKey: ['creator-commands'] }),
      ]);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: key(gameId) }),
        queryClient.invalidateQueries({ queryKey: ['game-review-rounds', gameId] }),
      ]);
      onAnswered?.(variables.verdict === 'looks right' ? 'Approved' : 'Needs changes');
    },
    onError: () => queryClient.invalidateQueries({ queryKey: key(gameId) }),
  });
  const delivery = useQuery({
    queryKey: ['review-round-status', gameId, roundId],
    enabled: answer.isSuccess && Boolean(roundId),
    queryFn: () =>
      api<{ status: 'open' | 'pending' | 'sent'; nextPhase?: { phase: string; ticket: string }; newRound?: boolean }>(
        `/games/${encodeURIComponent(gameId)}/review-rounds/${encodeURIComponent(roundId!)}/status`,
      ),
    refetchInterval: 30_000,
    retry: false,
  });
  useEffect(() => {
    if (!container || !design.data || !gate.checked) return;
    setFrameReady(false);
    setFrame('connecting');
    const controller = mountGameFrame({
      container,
      gamesOrigin: import.meta.env.VITE_GAMES_ORIGIN ?? 'http://127.0.0.1:10000',
      gameId,
      buildId: preview.buildId,
      authenticatedAssets: true,
      preview: true,
      previewTicket: preview.ticket,
      mode: 'play',
      design: design.data,
      onState: (state) => {
        setFrame(state.bridgeState);
        setFrameReady(state.bridgeState !== 'error' && state.firstFrame === true);
      },
    });
    return () => controller.dispose();
  }, [container, design.data, gameId, preview.buildId, preview.ticket, swipeControls, gate.checked]);
  // `gm qa app-routes` reads this: a build that says playable has not been started yet.
  const qaState =
    design.isError || gate.failed || frame === 'error'
      ? 'error'
      : gate.pending || (gate.checked && playing && !frameReady)
        ? 'loading'
        : !gate.checked
          ? 'unchecked'
          : playing
            ? 'ready'
            : 'playable';
  // The game stands under the card's options, which can be past the edge of the chat. The effect must return nothing:
  // Chromium answers a scroll with a promise, which React would call as the cleanup when the card goes away.
  useEffect(() => {
    container?.scrollIntoView?.({ block: 'nearest' });
  }, [container]);
  const playable = (
    <div className="review-deck-playable">
      <div className="review-deck-playable-frame" ref={setContainer} />
      <FrameCover
        gameId={gameId}
        state={design.isError ? 'error' : frame}
        words={design.isError ? undefined : gate.words}
      />
    </div>
  );
  const items = roundCardItems(media);
  if (!items.some((item) => !item.original))
    items.push({ id: 'preview', label: 'Playable build', group: items[0]?.group });
  const pendingDraft: ReviewCardDraft | undefined = pending
    ? {
        note: actualNote,
        again: actualReReview,
        notes: {},
        votes: { [items.find((item) => !item.original)!.id]: pending[1] === 'looks right' ? 'up' : 'changes' },
      }
    : undefined;
  const submit = async (draft: ReviewCardDraft) => {
    const data = legacyRoundAnswer(draft, items);
    if (data.verdict === 'kill' && !pending) throw new Error('This legacy preview does not support rejection.');
    const verdict = pending
      ? (pending[1] as 'looks right' | 'needs work')
      : data.verdict === 'approved'
        ? 'looks right'
        : 'needs work';
    onPendingChange?.(true);
    try {
      await answer.mutateAsync({
        verdict,
        answerNote: pending ? actualNote : data.note,
        reReview: pending ? actualReReview : data.reReview,
      });
      setSaved(pendingDraft ?? draft);
    } finally {
      onPendingChange?.(false);
    }
  };
  return (
    <section
      id={`preview-${preview.buildId}`}
      className="review-deck"
      aria-label={`Preview for task ${preview.ticket}`}
      data-decision-pending={!readOnly && !answer.isSuccess ? '' : undefined}
      data-qa-preview-state={qaState}
    >
      <ReviewCard
        title={preview.question || preview.title || `Preview for task ${preview.ticket}`}
        items={items}
        actions={actions}
        collapsed={collapsed}
        onToggleCollapsed={onToggleCollapsed}
        pendingCount={pendingCount}
        answer={saved}
        onSubmit={readOnly ? undefined : submit}
        disabled={disabled || answer.isPending}
        draftLocked={Boolean(pending)}
        onDraftChange={onDraftChange}
        dictationTarget={dictationTarget}
        onPlay={gate.checked ? () => setPlaying(true) : undefined}
        version={pending ? 2 : 1}
        initialDraft={pendingDraft ?? initialDraft}
        playing={playing && playable}
      >
        {playing ? null : gate.words ? <p role="status">{gate.words}</p> : <UnreachableLine published={false} />}
      </ReviewCard>
      {answer.isSuccess && (
        <p role="status">
          <GlassReviewOutcome verdict={answer.variables.verdict === 'looks right' ? 'up' : 'changes'} /> Saved ·{' '}
          {!roundId || delivery.data?.status === 'sent' ? 'sent to agent' : 'sending to agent'}
          {delivery.data?.newRound ? ' · New round ready' : ''}
          {delivery.data?.nextPhase
            ? ` · Next phase: ${delivery.data.nextPhase.phase} (task ${delivery.data.nextPhase.ticket})`
            : ''}
        </p>
      )}
      {answer.isError || pending ? (
        <p role="alert">The review may not have sent. Tap the same verdict to retry.</p>
      ) : null}
    </section>
  );
}
