import { useQueries } from '@tanstack/react-query';
import { api } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { latestTaskImage, type TaskImage, type TaskMedia } from './taskImages';

export type Ticket = { gameId: string; ticket: string };
type Detail = { media?: TaskMedia[]; mediaPending?: number; mediaFailed?: boolean; running?: boolean };

let active = 0;
const waiting: Array<() => void> = [];
function acquire(signal: AbortSignal): Promise<() => void> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      const index = waiting.indexOf(start);
      if (index >= 0) waiting.splice(index, 1);
      reject(new DOMException('Request aborted', 'AbortError'));
    };
    const start = () => {
      signal.removeEventListener('abort', abort);
      active += 1;
      resolve(() => {
        active -= 1;
        waiting.shift()?.();
      });
    };
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    if (active < 3) start();
    else waiting.push(start);
  });
}

export const TASK_PICTURE_KEY = 'task-thumbnail';

export const taskImageQuery = (
  { gameId, ticket }: Ticket,
  creatorId: string | undefined,
  sessionId: string | undefined,
  open: boolean,
) => ({
  queryKey: [TASK_PICTURE_KEY, creatorId, sessionId, gameId, ticket],
  enabled: open && Boolean(creatorId && ticket),
  queryFn: async ({ signal }: { signal: AbortSignal }) => {
    const release = await acquire(signal);
    try {
      return await api<Detail>(
        `/games/${encodeURIComponent(gameId)}/tickets/${encodeURIComponent(ticket)}/detail?taskThumbnail=1`,
        { signal, expectedUserId: creatorId },
      );
    } finally {
      release();
    }
  },
  refetchInterval: (query: { state: { data?: Detail } }) =>
    query.state.data?.mediaPending
      ? 5_000
      : query.state.data?.mediaFailed || query.state.data?.running
        ? 30_000
        : false,
  retry: false,
});

export function useTaskImages(tickets: readonly Ticket[], creatorId: string | undefined, open: boolean) {
  const { data: session } = useSession();
  const unique = [...new Map(tickets.map((ticket) => [`${ticket.gameId}:${ticket.ticket}`, ticket])).values()];
  const results = useQueries({
    queries: unique.map((ticket) => taskImageQuery(ticket, creatorId, session?.session?.id, open)),
  });
  const images = new Map<string, TaskImage>();
  results.forEach((query, index) => {
    if (query.isError || !Array.isArray(query.data?.media)) return;
    const image = latestTaskImage(query.data.media);
    const ticket = unique[index]!;
    if (image) images.set(`${ticket.gameId}:${ticket.ticket}`, image);
  });
  return images;
}
