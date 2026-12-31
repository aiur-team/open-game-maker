import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { requireOperator } from '../app/internal-auth.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { addExecutorMessage, answerWaiting, listWaiting, present } from '../executor-thread/ogm-thread.js';
import { setWorkNote } from '../executor-thread/work-note.js';

// The Executor's side of the owner's thread while aiur is off (#3431), behind `gm executor` (#3955): the messages that
// wait, an answer with `reply_to: <pos>`, and the note on what is being worked on. Internal token only, never a user session.
export const prefix = '/internal/executor-thread';

const ReplyBody = z
  .object({
    text: z.string().trim().min(1).max(16000),
    reply_to: z.number().int().positive().optional(),
  })
  .strict();

const StatusBody = z.object({ text: z.string().trim().min(1).max(2000) }).strict();

function threadOwner(c: Context<ApiBindings>): string {
  requireOperator(c);
  const owner = c.get('deps').config.instanceOwnerId;
  if (!owner) throw new HttpError(503, 'instance_owner_unset');
  return owner;
}

export default new Hono<ApiBindings>()
  .get('/waiting', (c) => {
    const owner = threadOwner(c);
    return c.json({ messages: listWaiting(c.get('deps'), owner) });
  })
  .put('/status', async (c) => {
    requireOperator(c);
    const { text } = await parseBody(c, StatusBody);
    return c.json(setWorkNote(c.get('deps'), text));
  })
  .post('/messages', async (c) => {
    const owner = threadOwner(c);
    const deps = c.get('deps');
    const { text, reply_to } = await parseBody(c, ReplyBody);
    const row =
      reply_to === undefined ? addExecutorMessage(deps, owner, text, null) : answerWaiting(deps, owner, text, reply_to);
    if (!row) throw new HttpError(404, 'not_found');
    return c.json({ message: present(row) }, 201);
  });
