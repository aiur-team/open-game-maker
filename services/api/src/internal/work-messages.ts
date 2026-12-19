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
// reads the creator's words here with `gm work messages`, behind the internal token.
export const workMessageRoutes = new Hono<ApiBindings>().get('/work/messages', (c) => {
  requireOperator(c);
  const { repo, issue } = parseQuery(c, query);
  const events = createWorkEventLog(c.get('deps').db).list({ repo, issue }, 'message.posted');
  return c.json({
    messages: events.map(({ at, detail }) => ({ key: String(detail.key), at, text: String(detail.text ?? '') })),
  });
});
