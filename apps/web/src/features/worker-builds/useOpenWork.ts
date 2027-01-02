import { useQuery } from '@tanstack/react-query';
import { orDenied } from '../../routes/admin/last-answer';
import { readList } from '../../lib/api/read-list';
import type { WorkerBuild } from './worker-build';

type OpenWork = {
  gameId: string;
  gameTitle: string;
  kind: 'ticket' | 'pull';
  number: string;
  ticket: string | null;
  title: string;
  state: string;
  percent: number;
};

/** Every open ticket and pull request of the games this person may edit, and the app's own for an administrator. */
export function useOpenWork(creatorId: string | undefined, sessionId: string | undefined, open: boolean) {
  const query = useQuery({
    queryKey: ['open-work', creatorId, sessionId],
    queryFn: () =>
      orDenied(readList<{ work: OpenWork[]; stale: boolean }>('/me/open-work'), { work: [], stale: false }),
    enabled: open && Boolean(creatorId),
    refetchInterval: 60_000,
    retry: false,
  });
  return {
    work: (creatorId && query.data?.work) || [],
    loading: query.isLoading,
    error: query.data ? Boolean(query.data.denied || query.data.stale) : query.isError,
  };
}

/** The agents' tasks with the rest of the open work after them. A task in both keeps its agent's row and number. */
export function withOpenWork(workers: readonly WorkerBuild[], work: readonly OpenWork[]): WorkerBuild[] {
  const tickets = new Map<string, OpenWork>(
    work.flatMap((item) => (item.kind === 'ticket' ? [[`${item.gameId}:${item.number}`, item] as const] : [])),
  );
  const known = new Set(workers.map(({ ticket }) => ticket));
  return [
    // N/A stays where a read failed; a task that nobody has reported on stands where its stage does.
    ...workers.map((worker) =>
      worker.percent === null && worker.source !== 'failed'
        ? { ...worker, percent: tickets.get(worker.ticket)?.percent ?? null }
        : worker,
    ),
    ...work.flatMap(({ gameId, gameTitle, kind, number, ticket, title, state, percent }): WorkerBuild[] => {
      const id = `${gameId}:${number}`;
      if (kind === 'ticket' && known.has(id)) return [];
      const opens = ticket === null ? undefined : { ticket, title: tickets.get(`${gameId}:${ticket}`)?.title ?? title };
      return [{ ticket: id, title, state, percent, etaSeconds: null, listed: { kind, gameTitle, opens } }];
    }),
  ];
}
