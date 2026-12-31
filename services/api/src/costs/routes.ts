import { Hono } from 'hono';

import { admin } from '../admin/authorization.js';
import type { ApiBindings } from '../app/types.js';
import { costsView } from './view.js';

/** What each provider costs, on Admin > Resources (#3721). Administrators only. */
export const prefix = '/api/v1/admin/costs';

export default new Hono<ApiBindings>().get('/', (c) => {
  admin(c, 'admin.budget.set');
  c.header('Cache-Control', 'private, no-store');
  return c.json(costsView(c.get('deps').db, new Date()));
});
