import { Hono } from 'hono';
import { z } from 'zod';

import { EstimateRequest, Id } from '@ogm/contracts';
import { authorize } from '@ogm/policy';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { requireJobAdmissionGame } from '../jobs/admission.js';
import { budgetAudience, estimateView, statusView } from './audience.js';
import { estimate } from './estimate.js';
import { getBudgetSettings } from './settings.js';
import { budgetStatus } from './status.js';

const statusQuery = z.object({ userId: Id.optional(), unit: z.enum(['units', 'usd']).default('units') }).strict();

function defaults(deps: AppDeps) {
  return {
    dailyAllowanceMicroUsd: deps.config.defaultDailyAllowanceMicroUsd,
    defaultAllowanceConfigured: deps.config.defaultDailyAllowanceConfigured,
    resetZone: deps.config.resetZoneDefault,
  };
}

const routes = new Hono<ApiBindings>()
  .get('/status', (c) => {
    const actor = actorFromPrincipal(requirePrincipal(c, ['user']));
    const { userId = actor.userId, unit } = parseQuery(c, statusQuery);
    const deps = c.get('deps');
    const isAdmin = authorize(actor, 'admin.budget.set', {}).ok;
    if (unit === 'usd' && !isAdmin) throw new HttpError(403, 'unit_not_allowed');
    if (userId !== actor.userId) {
      requireAuthorization(authorize(actor, 'admin.budget.set', {}));
    }
    const status = budgetStatus({ db: deps.db, defaults: defaults(deps) }, { userId, now: new Date() });
    if (unit === 'usd') return c.json({ ...status, usd: status.remainingMicroUsd / 1_000_000 });
    const settings = getBudgetSettings(deps.db, defaults(deps));
    return c.json(statusView(budgetAudience(c), status, settings.unitLabel));
  })
  .post('/estimate', async (c) => {
    const actor = actorFromPrincipal(requirePrincipal(c, ['user']));
    const body = await parseBody(c, EstimateRequest);
    const deps = c.get('deps');
    const game = requireJobAdmissionGame(deps.db, { gameId: body.gameId, kind: 'feature' }, actor);
    return c.json(
      estimateView(
        budgetAudience(c),
        estimate(
          { db: deps.db, defaults: defaults(deps) },
          { creatorId: actor.userId, gameId: game.id, summary: body.summary, complexity: body.complexity },
        ),
      ),
    );
  });

export default routes;
