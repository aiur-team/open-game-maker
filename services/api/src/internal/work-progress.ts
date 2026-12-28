import { Hono } from 'hono';
import { z } from 'zod';

import { requireOperator } from '../app/internal-auth.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { askDue, latestReport, listMissing, recordMissing, recordReport } from '../worker-progress/reports.js';

const ticket = {
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/u),
  issue: z.coerce.number().int().positive(),
};
const agent = z
  .string()
  .regex(/^[\w.:-]{1,64}$/u)
  .default('worker');
const words = z.string().trim().min(1).max(500);
const body = z.union([
  z.object({ ...ticket, agent, percent: z.number().int().min(0).max(100), reason: words }).strict(),
  z.object({ ...ticket, agent, failed: z.object({ step: words, error: words }).strict() }).strict(),
]);

// Host agents report their progress here with `gm work progress` (#3934), behind the internal token.
export const workProgressRoutes = new Hono<ApiBindings>()
  .post('/work/progress', async (c) => {
    requireOperator(c);
    const input = await parseBody(c, body);
    const { db } = c.get('deps');
    const ref = { repo: input.repo, issue: input.issue };
    if ('failed' in input) {
      recordMissing(db, ref, { agent: input.agent, ...input.failed });
      return c.json({ recorded: true });
    }
    const { percent, reason } = input;
    return c.json({ report: recordReport(db, ref, { percent, reason, agent: input.agent }) });
  })
  .get('/work/progress', (c) => {
    requireOperator(c);
    const ref = parseQuery(c, z.object(ticket).strict());
    const { db } = c.get('deps');
    return c.json({ report: latestReport(db, ref) ?? null, ask: askDue(db, ref) });
  })
  .get('/work/progress/missing', (c) => {
    requireOperator(c);
    return c.json({ missing: listMissing(c.get('deps').db) });
  });
