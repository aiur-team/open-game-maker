import type { MemberJob } from '@ogm/contracts';
import { useQueries } from '@tanstack/react-query';

import { api } from '../../lib/api/client';
import { isTerminal } from './jobs';
import type { GameConversationTurn } from './useGameConversation';

const POLL_MS = 5_000;

export const chatWorkQueryKey = (jobId: string) => ['game-conversation-work', jobId] as const;

/** The live state of each job the chat started, polled until it finishes. */
export function useChatWork(turns: readonly GameConversationTurn[], viewerId: string) {
  const ids = [...new Set(turns.flatMap(({ jobId }) => (jobId ? [jobId] : [])))];
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: chatWorkQueryKey(id),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api<MemberJob>(`/jobs/${encodeURIComponent(id)}`, { expectedUserId: viewerId, signal }),
      retry: false,
      refetchInterval: (query: { state: { data?: MemberJob } }) =>
        query.state.data && isTerminal(query.state.data.state) ? false : POLL_MS,
    })),
  });
  return new Map(ids.map((id, index) => [id, results[index]?.data]));
}

// A refusal said in the chat, in the agent's voice.
export function refusalLine(code: string): string {
  if (code === 'allowance_exceeded' || code === 'energy_limit_reached')
    return "I couldn't start that: today's allowance is used up.";
  if (code === 'platform_cap_reached') return "I couldn't start that: the studio is at its limit for now.";
  if (code === 'rate_limited') return "I couldn't start that: too many changes at once. Ask again in a minute.";
  return "I couldn't start that change.";
}

/** The agent's closing message once the work ends; nothing while it runs. */
export function resultLine(job: MemberJob | undefined, title: string): string | undefined {
  if (!job || !isTerminal(job.state)) return undefined;
  if (job.state === 'done') return `Done: ${title}.`;
  if (job.state === 'cancelled') return `Stopped: ${title}.`;
  return `That didn't work: ${title}.`;
}

export type WorkingLine = { text: string; jobId?: string; title?: string };

/**
 * The one working line under the thread: the agent replying, else the newest started work that has not finished.
 * Its words are the job's own stage ("Building", "Running final tests").
 */
export function workingLine(
  turns: readonly GameConversationTurn[],
  work: ReadonlyMap<string, MemberJob | undefined>,
): WorkingLine | undefined {
  if (turns.some(({ delivery }) => delivery === 'sending')) return { text: 'Thinking…' };
  for (const turn of [...turns].reverse()) {
    if (!turn.jobId) continue;
    const job = work.get(turn.jobId);
    if (job && isTerminal(job.state)) return undefined;
    const stopping = turns.some(({ stopJobId }) => stopJobId === turn.jobId);
    const words = stopping ? 'Stopping' : (job?.stageText ?? 'Starting');
    return { text: `${words}…`, jobId: turn.jobId, title: turn.proposal?.plan.title };
  }
  return undefined;
}
