import type { AppDeps } from '../app/types.js';

type Source = { upstream: string; sourceId: number; targetId: number; importedRevision: string };
type Update =
  { status: 'unknown' | 'upToDate' } | { status: 'available'; currentRevision: string; upstreamRevision: string };

export async function remoteUpdate(deps: AppDeps, gameId: string, source: Source): Promise<Update> {
  const base = deps.config.commitInternalUrl.replace(/\/$/u, '');
  const response = await fetch(`${base}/internal/external-games/${encodeURIComponent(gameId)}/update`, {
    method: 'POST',
    headers: { authorization: `Bearer ${deps.config.commitServiceToken}`, 'content-type': 'application/json' },
    body: JSON.stringify(source),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error('remote update unavailable');
  const result: unknown = await response.json();
  if (!result || typeof result !== 'object' || !('status' in result)) throw new Error('invalid remote update');
  if (result.status === 'unknown' || result.status === 'upToDate') return { status: result.status };
  if (
    result.status === 'available' &&
    'currentRevision' in result &&
    typeof result.currentRevision === 'string' &&
    /^[a-f0-9]{40}$/u.test(result.currentRevision) &&
    'upstreamRevision' in result &&
    typeof result.upstreamRevision === 'string' &&
    /^[a-f0-9]{40}$/u.test(result.upstreamRevision)
  )
    return { status: 'available', currentRevision: result.currentRevision, upstreamRevision: result.upstreamRevision };
  throw new Error('invalid remote update');
}
