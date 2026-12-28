import { useQuery } from '@tanstack/react-query';
import { TasksPage } from '@ogm/contracts/browser';
import { ApiError } from '../../lib/api/client';
import { pollWithAccess } from '../../lib/api/poll-access';
import { useCheckStands } from '../../routes/admin/last-answer';
import { readList } from '../../lib/api/read-list';

export function useTasks(creatorId?: string, sessionId?: string) {
  const query = useQuery({
    queryKey: ['tasks', creatorId, sessionId],
    enabled: Boolean(creatorId),
    queryFn: ({ signal }) =>
      pollWithAccess(sessionId, '/me/tasks', () =>
        readList<unknown>('/me/tasks', { signal, headers: { 'x-ogm-expected-user-id': creatorId! } }).then((data) =>
          TasksPage.parse(data),
        ),
      ),
    refetchInterval: 30_000,
    retry: false,
  });
  const denied = query.error instanceof ApiError && [401, 403, 409].includes(query.error.status);
  // Without an answer the last list still counts (#3890).
  const known = useCheckStands(JSON.stringify([creatorId, sessionId]), query, !query.isError);
  const list = creatorId && !denied && known ? query.data : undefined;
  return {
    tasks: list?.tasks ?? [],
    loading: Boolean(creatorId) && query.isLoading,
    error: !denied && (list ? list.incomplete === true : query.isError),
    denied,
  };
}
