import { type Context, Hono } from 'hono';
import { z } from 'zod';

import { admin } from '../admin/authorization.js';
import { HttpError } from '../app/errors.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { setLimit } from './controls.js';
import { checkLimits } from './limits.js';
import { COST_TARGETS, type CostTarget } from './providers.js';
import { resumeCosts, stopCosts } from './sync.js';
import { costsView } from './view.js';

/**
 * What each provider costs, its limit and its emergency stop, on Admin > Resources (#3721). Administrators only. Reading
 * is open to an administrator's agent; the changes are not (app/agent-table.ts), so no agent lifts a stop.
 */
export const prefix = '/api/v1/admin/costs';

const limitUsd = z.number().min(0.01).max(9_999_999.99);
const limitBody = z.object({ limitUsd, autoStop: z.boolean() }).strict();
const resumeBody = z.object({ limitUsd: limitUsd.optional() }).strict();

function asAdmin(c: Context<ApiBindings>) {
  const { userId } = admin(c, 'admin.budget.set');
  c.header('Cache-Control', 'private, no-store');
  const id = c.req.param('id') as CostTarget | undefined;
  if (id !== undefined && !COST_TARGETS.includes(id)) throw new HttpError(404, 'cost_provider_not_found');
  return { deps: c.get('deps'), by: { userId: userId! }, id: id!, now: new Date() };
}

/** The agent plans are paid until their month ends, whatever is used, so a limit on them would limit nothing. */
function requireMetered(id: CostTarget) {
  if (id === 'agents') throw new HttpError(409, 'fixed_price');
}

export default new Hono<ApiBindings>()
  .get('/', (c) => {
    const { deps, by, now } = asAdmin(c);
    return c.json(costsView(deps.db, now, by.userId));
  })
  .patch('/:id', async (c) => {
    const { deps, by, id, now } = asAdmin(c);
    requireMetered(id);
    const to = await parseBody(c, limitBody);
    if (setLimit(deps.db, id, to, by, now))
      deps.log({ event: 'cost_control_changed', kind: 'limit', provider: id, by: by.userId, ...to });
    await checkLimits(deps, now);
    return c.json(costsView(deps.db, now, by.userId));
  })
  .post('/:id/stop', async (c) => {
    const { deps, by, id, now } = asAdmin(c);
    await stopCosts(deps, id, by, now);
    return c.json(costsView(deps.db, now, by.userId));
  })
  .post('/:id/resume', async (c) => {
    const { deps, by, id, now } = asAdmin(c);
    const to = await parseBody(c, resumeBody);
    if (to.limitUsd !== undefined) requireMetered(id);
    const view = costsView(deps.db, now, by.userId);
    const { resetsAt } = id === 'total' ? view.total : view.providers.find((provider) => provider.id === id)!;
    resumeCosts(deps, id, { ...to, resetsAt }, by, now);
    await checkLimits(deps, now);
    return c.json(costsView(deps.db, now, by.userId));
  });
