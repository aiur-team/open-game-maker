import { createHash, timingSafeEqual } from 'node:crypto';

import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import {
  createExternalUpdateChecker,
  DAILY_CHECK_READS,
  type ExternalUpdateInput,
  type UpdateCache,
} from './external-game-update.js';
import { keepLateFailures } from './late-failures.js';
import type { OperationContext, RepositoryResolver } from './ops/context.js';
import { hasPlaceForCopy } from './ops/fork-game.js';
import { registerPublicRepositoryRoutes } from './public-repositories.js';
import { clearVisibility } from './repo-visibility.js';
import { registerSourceRoutes } from './source/routes.js';

export type RefuseCaller = (context: Context) => Response | undefined;

export function internalCallerGuard(
  token: string,
  remoteAddress: (context: Context) => string | undefined,
): RefuseCaller {
  return (context) => {
    const address = remoteAddress(context);
    if (address !== '127.0.0.1' && address !== '::1' && address !== '::ffff:127.0.0.1')
      return context.json({ error: 'loopback required' }, 403);
    const authorization = context.req.header('authorization');
    if (!authorization?.startsWith('Bearer ')) return context.json({ error: 'unauthorized' }, 401);
    const expected = createHash('sha256').update(token).digest();
    const received = createHash('sha256').update(authorization.slice('Bearer '.length)).digest();
    if (!timingSafeEqual(expected, received)) return context.json({ error: 'unauthorized' }, 401);
    return undefined;
  };
}

function validExternalUpdate(value: unknown): value is Omit<ExternalUpdateInput, 'gameId'> & { daily?: boolean } {
  if (!value || typeof value !== 'object') return false;
  const { publicOnly = false, daily = false, ...input } = value as Record<string, unknown>;
  return (
    Object.keys(input).length === 4 &&
    typeof publicOnly === 'boolean' &&
    typeof daily === 'boolean' &&
    typeof input.upstream === 'string' &&
    input.upstream.length <= 140 &&
    /^[a-z\d-]+\/[a-z\d._-]+$/iu.test(input.upstream) &&
    Number.isSafeInteger(input.sourceId) &&
    Number(input.sourceId) > 0 &&
    Number.isSafeInteger(input.targetId) &&
    Number(input.targetId) > 0 &&
    typeof input.importedRevision === 'string' &&
    /^[a-f0-9]{40}$/u.test(input.importedRevision)
  );
}

export function registerExternalUpdateRoute(
  app: Hono,
  refuseCaller: RefuseCaller,
  dependencies: Pick<OperationContext, 'app' | 'repos'>,
): void {
  /* Shared, so the screen knows at once what the daily check told the owner. */
  const cache: UpdateCache = new Map();
  const check = createExternalUpdateChecker(dependencies, undefined, undefined, cache);
  const dailyCheck = createExternalUpdateChecker(dependencies, undefined, DAILY_CHECK_READS, cache);
  app.post('/internal/external-games/:gameId/update', bodyLimit({ maxSize: 2048 }), async (context) => {
    const refused = refuseCaller(context);
    if (refused !== undefined) return refused;
    const gameId = context.req.param('gameId');
    const input: unknown = await context.req.json().catch(() => null);
    if (!/^g_[a-f0-9-]{36}$/u.test(gameId) || !validExternalUpdate(input))
      return context.json({ error: 'invalid_external_update' }, 400);
    try {
      const { daily, ...question } = input;
      return context.json(await (daily ? dailyCheck : check)({ ...question, gameId }));
    } catch {
      return context.json({ error: 'external_update_unavailable' }, 503);
    }
  });
}

function registerVisibilityRoute(app: Hono, refuseCaller: RefuseCaller, github: OperationContext['app']): void {
  app.get('/internal/repositories/:owner/:name/visibility', async (context) => {
    const { owner, name } = context.req.param();
    return refuseCaller(context) ?? context.json({ visibility: await clearVisibility(github, { owner, name }) });
  });
}

/** What the API reads of one game's repository, and of those a game can be imported from. Goes before the operations. */
export function registerGameRoutes(
  app: Hono,
  refuseCaller: RefuseCaller,
  dependencies: {
    operations: Omit<OperationContext, 'repos'>;
    repos: RepositoryResolver;
    sourceRepos?: RepositoryResolver;
  },
): void {
  keepLateFailures(app, '/internal/commit', refuseCaller);
  const { repos, sourceRepos } = dependencies;
  const { app: github, checkouts, publicRepositories } = dependencies.operations;
  registerPublicRepositoryRoutes(app, refuseCaller, publicRepositories);
  // Asked before a copy is offered of a game in a repository of its own.
  app.get('/internal/games/:gameId/copies/:owner/:sha', async (context) => {
    const refused = refuseCaller(context);
    if (refused !== undefined) return refused;
    const { gameId, owner, sha } = context.req.param();
    if (!/^[a-z\d-]{1,39}$/iu.test(owner) || !/^[a-f\d]{40}$/u.test(sha))
      return context.json({ error: 'invalid_copy' }, 400);
    try {
      const place = await hasPlaceForCopy({ gameId, sha }, owner, { ...dependencies.operations, repos });
      return context.json({ place });
    } catch {
      return context.json({ error: 'copy_place_unavailable' }, 503);
    }
  });
  registerVisibilityRoute(app, refuseCaller, github);
  registerExternalUpdateRoute(app, refuseCaller, { app: github, repos: sourceRepos ?? repos });
  registerSourceRoutes(app, refuseCaller, { app: github, repos, checkouts });
}
