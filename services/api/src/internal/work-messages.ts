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
    unread: z.literal('1').optional(),
  })
  .strict();

// App messages to a worker's ticket (#3428). GitHub carries only an `ogm-msg:<key>` pointer, so a worker on the host
// reads the creator's words here with `gm work messages`, behind the internal token. A message posted is delivered;
// the first read records it as consumed, so "the worker has it" is never inferred from the pointer alone (#3432).
// `unread=1` is the launcher's look at what no worker has read yet; it consumes nothing (#3313).
export const workMessageRoutes = new Hono<ApiBindings>().get('/work/messages', (c) => {
  requireOperator(c);
  const { repo, issue, unread } = parseQuery(c, query);
  const log = createWorkEventLog(c.get('deps').db);
  const posted = log.list({ repo, issue }, 'message.posted');
  const fresh = posted.filter(({ detail }) => !log.find({ repo, issue }, 'message.consumed', String(detail.key)));
  if (!unread) for (const { detail } of fresh) log.record({ repo, issue }, 'message.consumed', { key: detail.key });
  const events = unread ? fresh : posted;
  return c.json({
    messages: events.map(({ at, detail }) => ({ key: String(detail.key), at, text: String(detail.text ?? '') })),
  });
});
