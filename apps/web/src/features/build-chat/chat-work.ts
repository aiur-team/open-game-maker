import type { MemberJob } from '@ogm/contracts';
import { queryOptions, useQueries } from '@tanstack/react-query';

import { api } from '../../lib/api/client';
import { isTerminal } from './jobs';
import { awaitingWork, lostGameConversationAccess, type GameConversationTurn } from './useGameConversation';

const POLL_MS = 5_000;

export const chatWorkQueryKey = (jobId: string) => ['game-conversation-work', jobId] as const;

/** One of those jobs; null once the viewer may not read it. */
export const chatWorkQuery = (jobId: string, viewerId: string) =>
  queryOptions<MemberJob | null>({
    queryKey: chatWorkQueryKey(jobId),
    queryFn: ({ signal }) =>
      api<MemberJob>(`/jobs/${encodeURIComponent(jobId)}`, { expectedUserId: viewerId, signal }).catch(
        (error: unknown) => {
          if (lostGameConversationAccess(error)) return null;
          throw error;
        },
      ),
    retry: false,
    // Lost access stops polling. A transient error should keep checking for the job's real state.
    refetchInterval: ({ state }) =>
      state.data === null || (state.data && isTerminal(state.data.state)) ? false : POLL_MS,
  });

/** The live state of each job the chat started, polled until it finishes. */
export function useChatWork(turns: readonly GameConversationTurn[], viewerId: string) {
  const ids = [...new Set(turns.flatMap(({ jobId }) => (jobId ? [jobId] : [])))];
  const results = useQueries({ queries: ids.map((id) => chatWorkQuery(id, viewerId)) });
  return new Map(ids.map((id, index) => [id, results[index]?.data]));
}

// A refusal said in the chat, in the agent's voice.
export function refusalLine(code: string): string {
  if (code === 'game_not_ready')
    return "I couldn't start that change because this game isn't ready for editing yet. Try again once it's ready.";
  if (code === 'allowance_exceeded' || code === 'energy_limit_reached')
    return "I couldn't start that: today's allowance is used up.";
  if (code === 'platform_cap_reached') return "I couldn't start that: the studio is at its limit for now.";
  if (code === 'rate_limited') return "I couldn't start that: too many changes in one hour. Ask again later.";
  return "I couldn't start that change.";
}

/** No worker could take it yet. The job keeps its place and starts by itself, so this is a wait, not a failure. */
export function waitingForWorker(job: MemberJob | null | undefined): boolean {
  return Boolean(
    job &&
    (job.state === 'admitted' || job.state === 'queued') &&
    job.failureReasons?.includes('preflight_studio_not_ready'),
  );
}

/** Startup failures use safe reason codes. Never present raw job diagnostics as chat copy. */
export function preflightFailureLine(job: MemberJob | null | undefined): string | undefined {
  if (waitingForWorker(job)) return 'No agent is free right now. This starts by itself as soon as one is.';
  if (job?.state !== 'failed') return undefined;
  if (job.failureReasons?.includes('preflight_game_not_ready')) return refusalLine('game_not_ready');
  if (job.failureReasons?.includes('preflight_invalid_plan'))
    return "I couldn't start that change because I couldn't prepare a valid plan. Try asking for the change again.";
  if (job.failureReasons?.includes('preflight_studio_not_ready'))
    return "I couldn't start that change because the studio couldn't get a worker ready. Try again later.";
}

/** The initial reply is safe to present only once its proposed work has settled and passed startup checks. */
export function settledConversationReply(turn: GameConversationTurn, job: MemberJob | null | undefined) {
  if (
    awaitingWork(turn) ||
    (turn.jobId && (!job || ((job.state === 'queued' || job.state === 'admitted') && !waitingForWorker(job))))
  )
    return undefined;
  if (turn.admissionError) return refusalLine(turn.admissionError);
  return preflightFailureLine(job) ?? turn.reply ?? undefined;
}

/** The agent's closing message once the work ends; nothing while it runs. */
export function resultLine(job: MemberJob | null | undefined, title: string): string | undefined {
  if (!job || !isTerminal(job.state)) return undefined;
  if (job.state === 'done') return `Done: ${title}.`;
  if (job.state === 'cancelled') return `Stopped: ${title}.`;
  return preflightFailureLine(job) ?? `That didn't work: ${title}.`;
}

export type WorkingLine = { text: string; jobId?: string; title?: string };

function turnFailed(turn: GameConversationTurn, job: MemberJob | null | undefined): boolean {
  return Boolean(
    turn.delivery === 'failed' ||
    (awaitingWork(turn) && !turn.starting) ||
    turn.admissionError ||
    job?.state === 'failed',
  );
}

/**
 * The one working line under the thread: the agent replying, else the newest started work that has not finished
 * (an unreadable job, null, is skipped). Its words are the job's own stage ("Building", "Running final tests").
 */
export function workingLine(
  turns: readonly GameConversationTurn[],
  work: ReadonlyMap<string, MemberJob | null | undefined>,
): WorkingLine | undefined {
  if (turns.some(({ delivery, uploading }) => delivery === 'sending' && uploading)) return { text: 'Sending…' };
  if (turns.some(({ delivery }) => delivery === 'sending')) return { text: 'Thinking…' };
  const last = turns.at(-1);
  const lastFailed = Boolean(last && turnFailed(last, last.jobId ? work.get(last.jobId) : undefined));
  for (const turn of [...turns].reverse()) {
    if (turn.starting && !turnFailed(turn, undefined)) return lastFailed ? undefined : { text: 'Starting…' };
    if (!turn.jobId) continue;
    const job = work.get(turn.jobId);
    if (job === null || (job && isTerminal(job.state)) || waitingForWorker(job)) continue;
    const stopping = turns.some(({ stopJobId }) => stopJobId === turn.jobId);
    const words = stopping ? 'Stopping' : (job?.stageText ?? 'Starting');
    if (lastFailed && words === 'Starting') return undefined;
    return { text: `${words}…`, jobId: turn.jobId, title: turn.proposal?.plan.title };
  }
  return undefined;
}
