import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { ChangeNoteSchema } from '@ogm/contracts';
import { HttpError } from '../app/errors.js';
import { hasInternalCredential } from '../app/internal-auth.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { findGameBySlugOrId } from '../games/slug.js';
import { applyChangelogBackfill, changelogCandidates } from '../releases/changelog-backfill.js';
import { ReleaseError } from '../releases/errors.js';

const item = z
  .object({
    kind: z.enum(['fix', 'add', 'change', 'remove']),
    source: ChangeNoteSchema.shape.source,
    revision: ChangeNoteSchema.shape.revision,
    impact: z.enum(['major', 'minor', 'patch']).optional(),
    url: ChangeNoteSchema.shape.url,
    text: z.string().trim().min(1).max(240),
  })
  .strict();
const bodySchema = z
  .object({
    entries: z
      .array(
        z
          .object({
            id: z.string().min(1),
            sha: z.string().regex(/^[a-f0-9]{40}$/u),
            items: z.array(item).min(1).max(500),
          })
          .strict(),
      )
      .max(50),
  })
  .strict();

function gameId(c: Context<ApiBindings>): string {
  if (!hasInternalCredential(c)) throw new HttpError(401, 'unauthenticated');
  const game = findGameBySlugOrId(c.get('deps').db, c.req.param('ref') ?? '');
  if (!game) throw new HttpError(404, 'game_not_found');
  return game.id;
}

export const changelogBackfillRoutes = new Hono<ApiBindings>()
  .get('/games/:ref/release-changelog-backfill', (c) => {
    const id = gameId(c);
    return c.json({ releases: changelogCandidates(c.get('deps'), id) });
  })
  .post('/games/:ref/release-changelog-backfill', bodyLimit({ maxSize: 262144 }), async (c) => {
    const id = gameId(c);
    const body = await parseBody(c, bodySchema);
    try {
      return c.json({ updated: applyChangelogBackfill(c.get('deps'), id, body.entries) });
    } catch (error) {
      if (!(error instanceof ReleaseError)) throw error;
      return c.json({ error: error.code }, error.status);
    }
  });
