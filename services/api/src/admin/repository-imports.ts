import { ImportRepositoryRequest } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { createRateLimiter } from '../auth/rate-limit.js';
import { findRepositories, searchBusy } from '../game-imports/github.js';
import { importRepository } from '../game-imports/repository.js';
import { gameResponse } from '../games/games.js';
import { COPY_RUNNING } from '../games/provision-failure.js';
import { admin } from './authorization.js';

const SEARCHES_A_MINUTE = 20;
const IMPORTS_AN_HOUR = 10;
/** Asking again is how a slow import is followed, so that has a limit of its own. */
const REQUESTS_A_MINUTE = 20;
const ASK_AGAIN_SEC = 30;
const newLimits = () => ({
  search: createRateLimiter(SEARCHES_A_MINUTE, 60_000),
  import: createRateLimiter(IMPORTS_AN_HOUR),
  request: createRateLimiter(REQUESTS_A_MINUTE, 60_000),
});
const limits = new WeakMap<AppDeps, ReturnType<typeof newLimits>>();
function limitsOf(deps: AppDeps) {
  const known = limits.get(deps) ?? newLimits();
  limits.set(deps, known);
  return known;
}

const secondsUntil = (time = 0) => Math.max(1, Math.ceil((time - Date.now()) / 1_000));
const privateResponse = { 'Cache-Control': 'no-store' };

/**
 * The owner must be able to edit the game: an allow-list maker or admin who has signed up. Only an admin names somebody
 * else.
 */
export function requireImportOwner(db: Db, actor: { userId: string; platformRole: string }, ownerId: string): void {
  if (ownerId !== actor.userId && actor.platformRole !== 'admin')
    throw new HttpError(403, 'import_owner_forbidden', 'Only an admin can import a game for someone else.');
  const owner = db
    .select({ role: schema.allowedUsers.role })
    .from(schema.user)
    .innerJoin(schema.allowedUsers, sql`lower(${schema.user.email}) = ${schema.allowedUsers.email}`)
    .where(eq(schema.user.id, ownerId))
    .get();
  if (!owner || owner.role === 'player') throw new HttpError(404, 'account_not_found');
}

/** Importing a game by its GitHub name alone (#4030); whoever may register a game's repository may use it. */
export const repositoryImportRoutes = new Hono<ApiBindings>()
  .get('/search', async (c) => {
    const { userId } = admin(c, 'game.create');
    const deps = c.get('deps');
    const { q } = parseQuery(c, z.object({ q: z.string().max(200) }));
    const { search } = limitsOf(deps);
    if (!search(userId)) throw searchBusy(secondsUntil(search.resetAt(userId)));
    return c.json({ repositories: await findRepositories(deps, q) }, 200, privateResponse);
  })
  .post('/repository', async (c) => {
    const actor = admin(c, 'game.create');
    const deps = c.get('deps');
    const { repository, title, ownerId = actor.userId } = await parseBody(c, ImportRepositoryRequest);
    requireImportOwner(deps.db, actor, ownerId);
    const { request, import: imports } = limitsOf(deps);
    if (!request(actor.userId))
      throw new HttpError(429, 'import_busy', 'Too many requests right now. Wait a moment and try again.', {
        retryAfterSec: secondsUntil(request.resetAt(actor.userId)),
      });
    const countNew = () => {
      if (!imports(actor.userId))
        throw new HttpError(429, 'import_limit_reached', 'That is enough imports for now. Try again in an hour.', {
          retryAfterSec: secondsUntil(imports.resetAt(actor.userId)),
        });
    };
    const input = { ownerId, repository, title, countNew };
    const { game, created, agentAccess, state } = await importRepository(deps, input);
    const answer = { ...gameResponse(game, deps.db), importedFrom: repository, agentAccess, state };
    if (state === 'ready') return c.json(answer, created ? 201 : 200, privateResponse);
    const waiting = { ...answer, creationStatus: 'creating', message: COPY_RUNNING, retryAfterSec: ASK_AGAIN_SEC };
    return c.json(waiting, 202, privateResponse);
  });
