import { Hono } from 'hono';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { requireOperator } from '../app/internal-auth.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { addExecutorMessage, present } from '../executor-thread/ogm-thread.js';

// The Executor's replies into the owner's thread while aiur is off (#3431). It reads the inbox line
// `<UTC> chat <pos> <text>` and answers here with `reply_to: <pos>`. Internal token only, never a user session.
export const prefix = '/internal/executor-thread';

const ReplyBody = z
  .object({
    text: z.string().trim().min(1).max(16000),
    reply_to: z.number().int().positive().optional(),
  })
  .strict();

export default new Hono<ApiBindings>().post('/messages', async (c) => {
  requireOperator(c);
  const deps = c.get('deps');
  const owner = deps.config.instanceOwnerId;
  if (!owner) throw new HttpError(503, 'instance_owner_unset');
  const body = await parseBody(c, ReplyBody);
  return c.json({ message: present(addExecutorMessage(deps, owner, body.text, body.reply_to ?? null)) }, 201);
});
