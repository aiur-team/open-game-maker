import { useEffect, useRef, useState } from 'react';
import type { CommandAdvance } from '@ogm/contracts';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from '../../lib/api/client';
import { queryClient } from '../../app/query';
import { creatorCommandsQueryKey, gameCommandsQueryKey } from '../commands-inbox/commands';
import { answerJobCommand } from '../build-chat/commands';
import { commandPath, commandSource, ticketStatePath, type ReviewCommand } from './review-command';
import { RUNG_LABEL } from './ReviewPhases';
import type { ReviewSend, SentReview } from './useAnsweredReviews';
import { commandCardAnswer } from './command-card-adapter';
import type { ReviewCardDraft } from './review-card-model';
import { decisionIdentity } from './useHistorySending';

export type CommandAnswerCallbacks = {
  onAnswered(review: SentReview, advancePending?: boolean): void;
  onLedgerPending?(review: SentReview): void;
  onSend?: ReviewSend;
  onSendingChange?(sending: boolean): void;
  creatorId?: string;
  ticketState?: string;
  useJobEndpoint?: boolean;
};

// The existing command endpoint uses decision id and version as its stable server-side request identity.
// Share the in-flight key between views so a double tap or another mounted context cannot start a second answer.
const inFlight = new Set<string>();

export function useCommandCardAnswer(command: ReviewCommand, callbacks: CommandAnswerCallbacks) {
  const { onAnswered, onLedgerPending, onSend, onSendingChange, creatorId, ticketState } = callbacks;
  const [sending, setSending] = useState(false);
  const [answer, setAnswer] = useState<SentReview>();
  const [error, setError] = useState<string>();
  // Another answer came first: it is the one that counts, and this person's own review stays readable.
  const [takenBy, setTakenBy] = useState<string>();
  const requestId = JSON.stringify([creatorId, commandSource(command), ...decisionIdentity(command)]);
  const current = useRef(requestId);
  current.current = requestId;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    setAnswer(undefined);
    setError(undefined);
    setTakenBy(undefined);
  }, [requestId]);
  useEffect(() => {
    onSendingChange?.(sending);
    return () => onSendingChange?.(false);
  }, [onSendingChange, sending]);
  const liveTicketState = useReviewTicketState(command, !!answer);

  const submit = async (draft: ReviewCardDraft, advance?: CommandAdvance) => {
    if (inFlight.has(requestId) || answer) throw new Error('Review is already being sent');
    const { review, optionId, choice, changeRequest } = commandCardAnswer(command, draft);
    const label = [choice, advance ? `Approved → ${RUNG_LABEL[advance]}` : undefined].filter(Boolean).join(' · ');
    const sent = {
      ...review,
      optionId,
      ...(advance ? { advance } : {}),
      ...(label ? { choice: label } : {}),
      votes: draft.votes,
    };
    inFlight.add(requestId);
    setSending(true);
    setError(undefined);
    try {
      onSend?.start?.(sent);
      const result = await deliverCommandAnswer(command, { review, optionId, changeRequest }, callbacks, advance);
      const completed =
        result?.advanced === false
          ? {
              ...sent,
              advancePending: true,
              pendingMessage: 'Answer saved. The phase advance is pending and will retry automatically.',
            }
          : sent;
      onSend?.result?.(completed, false, result?.advanced === false);
      if (!mounted.current || current.current !== requestId) return;
      setAnswer(completed);
      onAnswered(completed, ...(result?.advanced === false ? [true] : []));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: creatorCommandsQueryKey }),
        queryClient.invalidateQueries({ queryKey: ['tasks'] }),
        queryClient.invalidateQueries({ queryKey: gameCommandsQueryKey(commandSource(command)) }),
      ]);
    } catch (failure) {
      const conflict = answerConflict(failure);
      if (conflict && mounted.current && current.current === requestId)
        return await settleConflict(conflict, failure, command, sent, { setError, setTakenBy, setAnswer, onAnswered });
      const state = classifyAnswerFailure(failure);
      const pendingAnswer = { ...sent, pendingMessage: state.message };
      if (state.pending) onSend?.result?.(pendingAnswer, true);
      if (!mounted.current || current.current !== requestId) return;
      if (state.pending) {
        setAnswer(pendingAnswer);
        onLedgerPending?.(pendingAnswer);
      }
      setError(state.message);
      if (!state.pending) throw failure;
    } finally {
      inFlight.delete(requestId);
      setSending(false);
      onSend?.settled?.();
    }
  };
  return {
    answer,
    error,
    takenBy,
    advanceFailed: answer?.advancePending,
    submit,
    ticketState: ('source' in command ? liveTicketState : ticketState) ?? 'updating',
  };
}

const refreshCommands = (command: ReviewCommand) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: creatorCommandsQueryKey }),
    queryClient.invalidateQueries({ queryKey: gameCommandsQueryKey(commandSource(command)) }),
  ]);

// Another answer came first (409). A newer version of the question: show it again, keeping the draft to send. Already
// answered: a retry can't succeed, so say which answer counts, keep this review readable, and let the card leave.
async function settleConflict(
  conflict: { status: 'answered' | 'open'; option_id?: string },
  failure: unknown,
  command: ReviewCommand,
  sent: SentReview,
  set: {
    setError(message: string): void;
    setTakenBy(message: string): void;
    setAnswer(answer: SentReview): void;
    onAnswered(answer: SentReview): void;
  },
) {
  await refreshCommands(command);
  if (conflict.status === 'open') {
    set.setError('This question changed. Look at it again, then send.');
    throw failure;
  }
  const taken = { ...sent, pendingMessage: takenMessage(command, conflict.option_id) };
  set.setTakenBy(taken.pendingMessage);
  set.setAnswer(taken);
  set.onAnswered(taken);
}

function takenMessage(command: ReviewCommand, optionId?: string): string {
  const counted = command.options.find(({ id }) => id === optionId)?.label;
  return `Already answered${counted ? `: ${counted}` : ''}. That answer counts; yours was not sent.`;
}

function answerConflict(error: unknown): { status: 'answered' | 'open'; option_id?: string } | undefined {
  if (!(error instanceof ApiError) || error.status !== 409) return undefined;
  const body = error.body as { status?: unknown; by?: unknown; option_id?: unknown } | null;
  if (!body || body.by !== 'other' || (body.status !== 'answered' && body.status !== 'open')) return undefined;
  return { status: body.status, ...(typeof body.option_id === 'string' ? { option_id: body.option_id } : {}) };
}

function classifyAnswerFailure(error: unknown) {
  const body = error instanceof ApiError ? error.body : null;
  const code = body && typeof body === 'object' && 'error' in body ? body.error : undefined;
  const pending = error instanceof ApiError && error.status === 503 && code === 'review_ledger_pending';
  const held =
    code === 'review_ticket_held' ||
    (code && typeof code === 'object' && 'code' in code && code.code === 'review_ticket_held');
  return {
    pending,
    message: held
      ? 'This task is on hold. Its review can advance after the hold is lifted.'
      : pending
        ? 'Answer saved. The review is still being recorded; you do not need to send it again.'
        : 'That answer did not send. Try again.',
  };
}

function useReviewTicketState(command: ReviewCommand, answered: boolean) {
  const statePath =
    'source' in command && command.ticket ? ticketStatePath({ ...command, ticket: command.ticket }) : undefined;
  const coreState = useQuery({
    queryKey: ['core-review-state', commandSource(command), command.ticket],
    enabled: answered && statePath !== undefined,
    queryFn: () => api<{ state: string }>(statePath!),
    refetchInterval: 30_000,
    retry: false,
  });
  return coreState.data?.state;
}

// The existing job route permits a creator to amend an answered command. Use it on legacy deck entry points.
// Phase advance still uses the direct route, which owns the versioned phase-transition guard.
async function deliverCommandAnswer(
  command: ReviewCommand,
  {
    review,
    optionId,
    changeRequest,
  }: Pick<ReturnType<typeof commandCardAnswer>, 'review' | 'optionId' | 'changeRequest'>,
  { creatorId, useJobEndpoint }: CommandAnswerCallbacks,
  advance?: CommandAdvance,
): Promise<{ advanced?: boolean } | undefined> {
  if (useJobEndpoint && !('source' in command) && command.job_id && !advance) {
    await answerJobCommand(command.job_id, command.command_id, optionId, review, command.version, {
      expectedUserId: creatorId,
    });
    return undefined;
  }
  return api<{ advanced?: boolean }>(commandPath(command, `/${encodeURIComponent(command.decision_id)}/answer`), {
    method: 'POST',
    reauthenticate: true,
    ...(creatorId ? { expectedUserId: creatorId } : {}),
    json: {
      // This route still requires an id; it takes a review without a like from the review itself.
      option_id: optionId ?? command.recommend ?? command.options[0]?.id,
      version: command.version,
      review,
      ...(changeRequest ? { change_request: true } : {}),
      ...(advance ? { advance } : {}),
    },
  });
}
