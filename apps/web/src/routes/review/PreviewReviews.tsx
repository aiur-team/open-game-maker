import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';

import type { CreatorCommand, DesignDoc } from '@ogm/contracts/browser';
import { scrollToMessage } from '../../features/worker-builds/scroll-to-message';
import { answerCommand } from '../../features/commands-inbox/commands';

import { queryClient } from '../../app/query';
import { mountGameFrame, type GameFrameState } from '../../features/editor/frame';
import { FrameCover } from '../../features/live-preview/FrameCover';
import { api } from '../../lib/api/client';
import { REVIEW_LIST_MS, withDeadline } from '../../lib/api/deadline';
import { ReReviewCheckbox, ReviewNoteField } from '../../features/worker-builds/ReReviewCheckbox';
import { GlassButton, GlassStatus } from '../../components/glass';
import { SwipeVerdict } from '../../features/worker-builds/SwipeVerdict';
import { RoundMedia } from './RoundMedia';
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
}) {
  const container = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState('');
  const [reReview, setReReview] = useState(false);
  const pending = /^Preview review of preview-[0-9a-f-]{36}: (looks right|needs work)\.(?:\n([\s\S]*))?$/u.exec(
    taskCommand ? '' : (preview.pendingMessage ?? ''),
  );
  const pendingNote = pending?.[2] ?? '';
  const suffix = /\n?Re-review: (required|unchecked; use discretion)\.$/u.exec(pendingNote);
  const actualNote = pending ? (suffix ? pendingNote.slice(0, suffix.index) : pendingNote) : note;
  const actualReReview = pending ? suffix?.[1] === 'required' : reReview;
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
      onAnswered?.(variables.verdict === 'looks right' ? 'Looks right' : 'Needs work');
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
    if (!container.current || !design.data || !gate.checked) return;
    setFrameReady(false);
    setFrame('connecting');
    const controller = mountGameFrame({
      container: container.current,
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
  }, [design.data, gameId, preview.buildId, preview.ticket, swipeControls, gate.checked]);
  const content = (
    <>
      {taskCommand?.ticket && <p>Ticket {taskCommand.ticket}</p>}
      <RoundMedia
        media={media}
        playable={
          <div
            className="review-deck-playable"
            data-qa-preview-state={
              design.isError || gate.failed || frame === 'error'
                ? 'error'
                : gate.pending || (gate.checked && !frameReady)
                  ? 'loading'
                  : gate.checked
                    ? 'ready'
                    : 'unchecked'
            }
          >
            <div className="review-deck-playable-frame" ref={container} />
            <FrameCover
              gameId={gameId}
              state={design.isError ? 'error' : frame}
              words={design.isError ? undefined : gate.words}
            />
          </div>
        }
      />
      {preview.question ? <p>{preview.question}</p> : null}
    </>
  );
  return (
    <section
      id={`preview-${preview.buildId}`}
      className="review-deck"
      aria-label={`Preview for ticket ${preview.ticket}`}
      data-decision-pending={!readOnly && !answer.isSuccess ? '' : undefined}
    >
      {readOnly ? (
        content
      ) : swipeControls ? (
        <SwipeVerdict
          disabled={answer.isPending || answer.isSuccess}
          onPendingChange={onPendingChange}
          onSend={async (verdict, answerNote, requested) => {
            await answer.mutateAsync({
              verdict: verdict === 'approved' ? 'looks right' : 'needs work',
              answerNote,
              reReview: requested,
            });
          }}
        >
          {content}
        </SwipeVerdict>
      ) : (
        <>
          {content}
          <ReviewNoteField
            value={actualNote}
            readOnly={pending !== null}
            disabled={answer.isPending || answer.isSuccess}
            maxLength={3900}
            onChange={setNote}
          >
            <ReReviewCheckbox
              checked={actualReReview}
              onChange={setReReview}
              disabled={pending !== null || answer.isPending || answer.isSuccess}
            />
          </ReviewNoteField>
          <div className="review-deck-actions">
            <GlassButton
              disabled={answer.isPending || answer.isSuccess || (pending !== null && pending[1] !== 'looks right')}
              onClick={() => answer.mutate({ verdict: 'looks right', answerNote: actualNote, reReview })}
            >
              Looks right
            </GlassButton>
            <GlassButton
              disabled={answer.isPending || answer.isSuccess || (pending !== null && pending[1] !== 'needs work')}
              onClick={() => answer.mutate({ verdict: 'needs work', answerNote: actualNote, reReview })}
            >
              Needs work
            </GlassButton>
          </div>
        </>
      )}
      {answer.isSuccess && (
        <p role="status">
          <GlassStatus tone="done">
            {answer.variables.verdict === 'looks right' ? 'Looks right' : 'Needs work'}
          </GlassStatus>{' '}
          Saved · {!roundId || delivery.data?.status === 'sent' ? 'sent to agent' : 'sending to agent'}
          {delivery.data?.newRound ? ' · New round ready' : ''}
          {delivery.data?.nextPhase
            ? ` · Next phase: ${delivery.data.nextPhase.phase} (ticket ${delivery.data.nextPhase.ticket})`
            : ''}
        </p>
      )}
      {answer.isError || pending ? (
        <p role="alert" ref={scrollToMessage}>
          The review may not have sent. Tap the same verdict to retry.
        </p>
      ) : null}
    </section>
  );
}
