import { useQuery } from '@tanstack/react-query';
import { TasksPage } from '@ogm/contracts/browser';
import { api, ApiError } from '../../lib/api/client';
import { pollWithAccess } from '../../lib/api/poll-access';

export function useTasks(creatorId?: string, sessionId?: string) {
  const query = useQuery({
    queryKey: ['tasks', creatorId, sessionId],
    enabled: Boolean(creatorId),
    queryFn: ({ signal }) =>
      pollWithAccess(sessionId, '/me/tasks', () =>
        api<unknown>('/me/tasks', { signal, headers: { 'x-ogm-expected-user-id': creatorId! } }).then((data) =>
          TasksPage.parse(data),
        ),
      ),
    refetchInterval: 30_000,
    retry: false,
  });
  const denied = query.error instanceof ApiError && [401, 403, 409].includes(query.error.status);
  return {
    tasks: creatorId && !denied && !query.isError ? (query.data?.tasks ?? []) : [],
    loading: Boolean(creatorId) && query.isLoading,
    error: !denied && (query.isError || query.data?.incomplete === true),
    denied,
  };
}
