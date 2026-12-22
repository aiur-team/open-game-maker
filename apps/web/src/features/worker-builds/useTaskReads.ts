import { useQuery } from '@tanstack/react-query';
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

/** A lost connection keeps what this visit already read. An answer that refuses the read does not. */
const kept = <T>({ data, error }: { data: T | undefined; error: unknown }) =>
  error instanceof ApiError ? undefined : data;

export function useTaskDetail(read: TaskRead) {
  const detail = useQuery({
    ...readOptions<TicketDetailView>(read, 'detail'),
    // Media still copying arrives on a later read.
    refetchInterval: ({ state }) => (state.data?.mediaPending ? 5_000 : 30_000),
  });
  return { data: kept(detail), failed: detail.isError };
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
  return {
    stages: kept(workflow)?.workflow?.stages,
    timeline: kept(timeline)?.timeline,
    failed: { workflow: workflow.isError, timeline: timeline.isError },
    retry: { workflow: () => void workflow.refetch(), timeline: () => void timeline.refetch() },
  };
}
