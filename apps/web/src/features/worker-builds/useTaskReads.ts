import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { TicketAgentView } from '@ogm/contracts/browser';
import { useId, useRef } from 'react';

import { api, ApiError } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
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

/**
 * What this visit's read last said. A lost connection keeps the data it already has; an answer that refuses the read
 * does not. The query itself drops its error while it tries again, and a refusal once the connection is lost after it,
 * so both are remembered here until the read succeeds.
 */
export function useAnswer<T>({ data, error, isSuccess }: UseQueryResult<T>, { key }: TaskRead) {
  const visit = JSON.stringify(key);
  const last = useRef<{ visit: string; error: Error | null }>({ visit, error: null });
  if (last.current.visit !== visit) last.current = { visit, error: null };
  if (isSuccess) last.current.error = null;
  else if (error && (error instanceof ApiError || !(last.current.error instanceof ApiError)))
    last.current.error = error;
  const problem = last.current.error;
  return { data: problem instanceof ApiError ? undefined : data, error: problem };
}

export function useTaskDetail(read: TaskRead) {
  const detail = useQuery({
    ...readOptions<TicketDetailView>(read, 'detail'),
    // Media still copying arrives on a later read.
    refetchInterval: ({ state }) => (state.data?.mediaPending ? 5_000 : 30_000),
  });
  const { data, error } = useAnswer(detail, read);
  return { data, failed: error !== null };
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
    stages: stages.data?.workflow?.stages,
    timeline: events.data?.timeline,
    failed: { workflow: stages.error !== null, timeline: events.error !== null },
    retry: { workflow: () => void workflow.refetch(), timeline: () => void timeline.refetch() },
  };
}
