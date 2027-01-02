import { eq } from 'drizzle-orm';

import { schema } from '@ogm/db';

import { commitService } from '../app/commit-service.js';
import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import type { recordedSource } from './source.js';

type Source = Pick<
  NonNullable<ReturnType<typeof recordedSource>>,
  'upstream' | 'sourceId' | 'targetId' | 'importedRevision'
>;
export type NewRevision = {
  status: 'available';
  currentRevision: string;
  upstreamRevision: string;
  commits: number;
  latest: string;
};
export type Update =
  | { status: 'unknown' | 'unreadable' }
  /* Rewritten: the original's history no longer holds the pinned revision. */
  | (({ status: 'upToDate' | 'rewritten' } | NewRevision) & { isPublic: boolean });

const sha = /^[a-f0-9]{40}$/u;

/**
 * The App reaches private repositories of everyone who let it in. For one game it reads only what the game's owner may
 * see: as the instance's owner, or through a GitHub account that they connected themselves.
 */
export function ownerMayReadPrivate({ db, config }: AppDeps, game: GameRow, upstream: string): boolean {
  if (game.ownerId === config.instanceOwnerId) return true;
  const { githubConnections } = schema;
  const connection = db.select().from(githubConnections).where(eq(githubConnections.userId, game.ownerId)).get();
  return connection?.login.toLowerCase() === upstream.split('/')[0]!.toLowerCase();
}

function newRevision(result: object): NewRevision | undefined {
  const { currentRevision, upstreamRevision, commits, latest } = result as Record<string, unknown>;
  if (typeof currentRevision !== 'string' || !sha.test(currentRevision)) return undefined;
  if (typeof upstreamRevision !== 'string' || !sha.test(upstreamRevision)) return undefined;
  return {
    status: 'available',
    currentRevision,
    upstreamRevision,
    commits: Number.isSafeInteger(commits) ? Number(commits) : 0,
    latest: typeof latest === 'string' ? latest : '',
  };
}

export async function remoteUpdate(deps: AppDeps, game: GameRow, source: Source, daily = false): Promise<Update> {
  const commit = commitService(deps);
  if (!commit) throw new Error('remote update unavailable');
  const { upstream, sourceId, targetId, importedRevision } = source;
  const response = await fetch(`${commit.baseUrl}/internal/external-games/${encodeURIComponent(game.id)}/update`, {
    method: 'POST',
    headers: { authorization: `Bearer ${commit.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      upstream,
      sourceId,
      targetId,
      importedRevision,
      ...(ownerMayReadPrivate(deps, game, upstream) ? {} : { publicOnly: true }),
      ...(daily ? { daily } : {}),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error('remote update unavailable');
  const result: unknown = await response.json();
  if (!result || typeof result !== 'object' || !('status' in result)) throw new Error('invalid remote update');
  if (result.status === 'unknown' || result.status === 'unreadable') return { status: result.status };
  /* Only a clear answer makes an original public; its name is shown by it. */
  const isPublic = 'visibility' in result && result.visibility === 'public';
  if (result.status === 'upToDate' || result.status === 'rewritten') return { status: result.status, isPublic };
  const found = result.status === 'available' ? newRevision(result) : undefined;
  if (!found) throw new Error('invalid remote update');
  return { ...found, isPublic };
}
