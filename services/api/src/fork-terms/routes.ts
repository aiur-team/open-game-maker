import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { requireOperator } from '../app/internal-auth.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { findGameBySlugOrId } from '../games/slug.js';

export const prefix = '/internal/operator';

// What `gm games terms` (#4714) records: whether the author of a game made elsewhere allows copies, and why we say so.
const TermsBody = z
  .object({ copies: z.enum(['allowed', 'forbidden']), reason: z.string().trim().min(1).max(300) })
  .strict();

export default new Hono<ApiBindings>().put('/games/:ref/terms', async (c) => {
  requireOperator(c);
  const { db } = c.get('deps');
  const game = findGameBySlugOrId(db, c.req.param('ref'));
  if (!game) throw new HttpError(404, 'game_not_found');
  const copyTerms = await parseBody(c, TermsBody);
  db.update(schema.games).set({ copyTerms }).where(eq(schema.games.id, game.id)).run();
  return c.json({ gameId: game.id, ...copyTerms, before: game.copyTerms });
});
