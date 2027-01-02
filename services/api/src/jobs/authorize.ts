import type { Context } from 'hono';
import { schema, type Db } from '@ogm/db';
import { authorize, type Action } from '@ogm/policy';
import { eq } from 'drizzle-orm';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { requireNotStopped } from '../costs/stops.js';
import { isCurrentGameEditor } from '../games/authorize.js';
import { getGameAccess, ownerFor, requireGameVisibility } from '../games/games.js';
import { findJobRow, type JobRow } from './repo.js';

// The job's row and its game's row: the game carries the daemon's key (its slug) and the label prefix controls use.
export function loadAuthorized(
  c: Context<ApiBindings>,
  action: Action,
): { row: JobRow; game: typeof schema.games.$inferSelect } {
  const principal = requirePrincipal(c, ['user']);
  const expectedUserId = c.req.header('x-ogm-expected-user-id');
  if (expectedUserId !== undefined && expectedUserId !== principal.userId) throw new HttpError(409, 'account_changed');
  const deps = c.get('deps');
  const id = c.req.param('id');
  if (!id) throw new HttpError(404, 'job_not_found');
  const row = findJobRow(deps.db, id);
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, row.gameId)).get();
  if (!game) throw new HttpError(404, 'game_not_found');
  requireGameVisibility(deps.db, game, actorFromPrincipal(principal));
  if (!isCurrentGameEditor(deps, game, principal)) throw new HttpError(403, 'forbidden');
  const actor = actorFromPrincipal(principal);
  const decision = authorize(actor, action, {
    gameId: game.id,
    ownerId: ownerFor(deps.db, game, principal.userId),
  });
  if (!decision.ok && action === 'job.edit') {
    requireAuthorization(
      authorize(actor, 'game.edit', {
        gameId: game.id,
        ownerId: ownerFor(deps.db, game, principal.userId),
        gameAccess: getGameAccess(deps.db, game.id, principal.userId),
      }),
    );
  } else requireAuthorization(decision);
  return { row, game };
}

/** A creator's own Resume lifts neither an admin's stop of all agents nor a pause at the budget. */
export function requireResumable(db: Db, state: JobRow['state']): void {
  requireNotStopped(db, 'agents');
  if (state === 'paused_budget') throw new HttpError(409, 'job_budget_paused');
}
