import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { TicketAgentView } from '@ogm/contracts/browser';
import { useId, useRef } from 'react';

import { api, ApiError } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { isTransientAdminError } from '../../routes/admin/AdminError';
import { needsChatConfirmation } from '../build-chat/useChatConfirmation';
import type { TicketDetailView } from './TicketDetail';
import type { WorkflowView } from './WorkflowProgress';

/** A new id each time a view opens or its scope changes, so nothing read before that shows before a fresh check. */
function useVisit(scope: string) {
  const id = useId();
  const visit = useRef({ scope, count: 0 });
  if (visit.current.scope !== scope) visit.current = { scope, count: visit.current.count + 1 };
  return `${id}:${visit.current.count}`;
}

/** One opening of a task by one signed-in user: where its reads go and the key only this opening uses. */
export function useTaskRead(
  task: { gameId: string; ticket: string } | undefined,
  creatorId: string | undefined,
  activity = false,
) {
  const { data: session } = useSession();
  const visit = useVisit(
    JSON.stringify([creatorId, session?.user?.id, session?.session?.id, task?.gameId, task?.ticket, activity]),
  );
  const base = task && `/games/${encodeURIComponent(task.gameId)}/tickets/${encodeURIComponent(task.ticket)}`;
  return {
    activity,
    enabled: Boolean(base && creatorId),
    key: [creatorId, task?.gameId, task?.ticket, visit] as const,
    path: (name: string) => `${base}/${name}${activity ? '?activity=1' : ''}`,
  };
}
export type TaskRead = ReturnType<typeof useTaskRead>;

const readOptions = <T>(read: TaskRead, name: string) => ({
  queryKey: [`task-${name}`, ...read.key],
  queryFn: ({ signal }: { signal: AbortSignal }) => api<T>(read.path(name), { signal }),
  enabled: read.enabled,
  gcTime: 0,
  retry: false as const,
});

/** The work service is away, so a task's thread cannot be read. Its requests still can. */
export const threadUnavailable = (error: Error | null) =>
  error instanceof ApiError &&
  error.status === 503 &&
  (error.body as { error?: unknown } | null)?.error === 'ticket_conversation_unavailable';

/**
 * An answer that takes back what was read. A server that is away says nothing about it, so a restart keeps the chat and
 * its call (#3825), and the chat asks the same person to confirm a missing sign-in.
 */
export const refuses = (error: Error) => !isTransientAdminError(error) && !needsChatConfirmation(error);

/**
 * What this visit's read last said. A lost connection or server keeps the data it already has; an answer that refuses
 * the read does not. The query itself drops its error while it tries again, and a refusal once the connection is lost
 * after it, so both are remembered here until the read succeeds.
 */
export function useAnswer<T>({ data, error, isSuccess }: UseQueryResult<T>, { key }: TaskRead) {
  const visit = JSON.stringify(key);
  const last = useRef<{ visit: string; error: Error | null; refused: boolean }>({ visit, error: null, refused: false });
  if (last.current.visit !== visit || isSuccess) last.current = { visit, error: null, refused: false };
  if (error && (error instanceof ApiError || !(last.current.error instanceof ApiError)))
    last.current = { visit, error, refused: last.current.refused || refuses(error) };
  const { refused } = last.current;
  return { data: refused ? undefined : data, error: last.current.error, refused };
}

export function useTaskDetail(read: TaskRead) {
  const detail = useQuery({
    ...readOptions<TicketDetailView>(read, 'detail'),
    // Media still copying arrives on a later read.
    refetchInterval: ({ state }) => (state.data?.mediaPending ? 5_000 : 30_000),
  });
  const { data, error, refused } = useAnswer(detail, read);
  return { data, failed: error !== null, refused, readAt: detail.dataUpdatedAt, retry: () => void detail.refetch() };
}

type TaskStills = { stills: { id: string; at: string; lane: string; blobId: string }[]; pending: number };

/** The stills its workers took, newest first. */
export function useTaskStills(read: TaskRead) {
  const stills = useQuery({
    ...readOptions<TaskStills>(read, 'stills'),
    // A still being copied arrives on a later read.
    refetchInterval: ({ state }) => (state.data?.pending ? 5_000 : 30_000),
  });
  const { data, error } = useAnswer(stills, read);
  return { data, failed: error !== null, readAt: stills.dataUpdatedAt, retry: () => void stills.refetch() };
}

/** The model a task runs on. Saving writes the new answer under `queryKey`. */
export function useTaskModel(read: TaskRead) {
  const options = readOptions<TicketAgentView>(read, 'model');
  return { data: useAnswer(useQuery(options), read).data, queryKey: options.queryKey };
}

export function useTaskWorkflow(read: TaskRead) {
  const workflow = useQuery({
    ...readOptions<{ workflow: WorkflowView | null }>(read, 'workflow'),
    refetchInterval: 30_000,
  });
  const timeline = useQuery({
    ...readOptions<Pick<TicketDetailView, 'timeline'>>(read, 'timeline'),
    refetchInterval: 30_000,
  });
  const stages = useAnswer(workflow, read);
  const events = useAnswer(timeline, read);
  return {
    // Empty once the task is known to have no workflow.
    stages: stages.data && (stages.data.workflow?.stages ?? []),
    etaSeconds: stages.data?.workflow?.etaSeconds,
    timeline: events.data?.timeline,
    failed: { workflow: stages.error !== null, timeline: events.error !== null },
    retry: { workflow: () => void workflow.refetch(), timeline: () => void timeline.refetch() },
  };
}
