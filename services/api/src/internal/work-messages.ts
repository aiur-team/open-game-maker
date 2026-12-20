import { createWorkEventLog } from '@ogm/builder';
import { Hono } from 'hono';
import { z } from 'zod';

import { requireOperator } from '../app/internal-auth.js';
import type { ApiBindings } from '../app/types.js';
import { parseQuery } from '../app/validate.js';

const query = z
  .object({
    repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/u),
    issue: z.coerce.number().int().positive(),
  })
  .strict();

// App messages to a worker's ticket (#3428). GitHub carries only an `ogm-msg:<key>` pointer, so a worker on the host
// reads the creator's words here with `gm work messages`, behind the internal token. A message posted is delivered;
// the first read records it as consumed, so "the worker has it" is never inferred from the pointer alone (#3432).
export const workMessageRoutes = new Hono<ApiBindings>().get('/work/messages', (c) => {
  requireOperator(c);
  const { repo, issue } = parseQuery(c, query);
  const log = createWorkEventLog(c.get('deps').db);
  const events = log.list({ repo, issue }, 'message.posted');
  for (const { detail } of events)
    if (!log.find({ repo, issue }, 'message.consumed', String(detail.key)))
      log.record({ repo, issue }, 'message.consumed', { key: detail.key });
  return c.json({
    messages: events.map(({ at, detail }) => ({ key: String(detail.key), at, text: String(detail.text ?? '') })),
  });
});
