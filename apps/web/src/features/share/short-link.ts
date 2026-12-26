import { ticketLinkPath, type ShortLinkTarget } from '@ogm/contracts/browser';
import { useQuery } from '@tanstack/react-query';

import { api } from '../../lib/api/client';

/** The short link of a page of ours. Without an answer in time its long link works as well. */
async function shorten(target: ShortLinkTarget, long: string): Promise<string> {
  try {
    const { path } = await api<{ path: string }>('/short-links', {
      method: 'POST',
      json: target,
      signal: AbortSignal.timeout(3_000),
    });
    return new URL(path, window.location.origin).href;
  } catch {
    return long;
  }
}

export function shortSnapshotLink(link: string): Promise<string> {
  const { pathname, searchParams } = new URL(link);
  const seed = searchParams.get('seed');
  return shorten(
    {
      kind: 'snapshot',
      gameId: decodeURIComponent(pathname.split('/')[2] ?? ''),
      snapshotId: searchParams.get('snapshot') ?? '',
      scenario: searchParams.get('scenario') ?? undefined,
      seed: seed === null ? undefined : Number(seed),
    },
    link,
  );
}

/** Asked for before the tap: Safari lets a page write to the clipboard only at once. */
export function useShortTaskLink(source: string, ticket: string): string {
  const long = new URL(ticketLinkPath(source, ticket), window.location.origin).href;
  const { data } = useQuery({
    queryKey: ['short-task-link', source, ticket],
    queryFn: () => shorten({ kind: 'task', source, ticket }, long),
    staleTime: Infinity,
  });
  return data ?? long;
}
