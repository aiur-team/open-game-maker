import { ticketLinkPath, type ShortLinkTarget } from '@ogm/contracts/browser';
import { useQuery } from '@tanstack/react-query';

import { api } from '../../lib/api/client';

async function shorten(target: ShortLinkTarget): Promise<string> {
  // An iPhone opens its share sheet only soon after the tap, so a slow answer is no answer.
  const init = { method: 'POST', json: target, signal: AbortSignal.timeout(1_000) };
  const { path } = await api<{ path?: string }>('/short-links', init);
  if (!path?.startsWith('/s/')) throw new Error('no short link');
  return new URL(path, window.location.origin).href;
}

/** The short link of a moment, or its long one when there is no answer in time. */
export function shortSnapshotLink(link: string): Promise<string> {
  const { pathname, searchParams } = new URL(link);
  const seed = searchParams.get('seed');
  return shorten({
    kind: 'snapshot',
    gameId: decodeURIComponent(pathname.split('/')[2] ?? ''),
    snapshotId: searchParams.get('snapshot') ?? '',
    scenario: searchParams.get('scenario') ?? undefined,
    seed: seed === null ? undefined : Number(seed),
  }).catch(() => link);
}

/** Asked for before the tap: Safari lets a page write to the clipboard only at once. */
export function useShortTaskLink(source: string, ticket: string): string {
  const long = new URL(ticketLinkPath(source, ticket), window.location.origin).href;
  const { data } = useQuery({
    queryKey: ['short-task-link', source, ticket],
    queryFn: () => shorten({ kind: 'task', source, ticket }),
    staleTime: Infinity,
    retry: false,
  });
  return data ?? long;
}
