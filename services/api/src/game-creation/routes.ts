import { Hono } from 'hono';

import { authorize } from '@ogm/policy';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { acceptedView, budgetAudience, refusalView } from '../budget/audience.js';
import { findVisibleGame, gameResponse, ownerFor } from '../games/games.js';
import { AdmissionRefused } from '../jobs/admission.js';
import { isEnergyProbe } from '../qa/energy-probe.js';
import { resumeGameCreation } from './resume.js';

export const prefix = '/api/v1';

// The owner continues a New Game that stopped ("Setup failed") from its first unfinished step.
export default new Hono<ApiBindings>().post('/games/:id/resume', async (c) => {
  const principal = requirePrincipal(c, ['user']);
  const deps = c.get('deps');
  const actor = actorFromPrincipal(principal);
  const game = findVisibleGame(deps.db, c.req.param('id'), actor);
  requireAuthorization(
    authorize(actor, 'job.create', { gameId: game.id, ownerId: ownerFor(deps.db, game, actor.userId) }),
  );
  try {
    const result = await resumeGameCreation(deps, game.id, actor, {
      qaEnergyProbe: isEnergyProbe(c, principal.userId),
    });
    return c.json({
      game: gameResponse(result.game, deps.db),
      ...(result.job ? { job: acceptedView(budgetAudience(c), result.job) } : {}),
    });
  } catch (error) {
    if (error instanceof AdmissionRefused) return c.json(refusalView(budgetAudience(c), error.body), 402);
    throw error;
  }
});
