import { BuildUploadSchema, UPLOAD_COMMIT_HEADER, type BuildUpload } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, desc, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { createRateLimiter } from '../auth/rate-limit.js';
import { PublishFailure } from '../builds/publish-failure.js';
import { BuildCacheError } from '../builds/cache-plan.js';
import { ARCHIVE_LIMITS, BadArchive } from '../builds/untar.js';
import { authorizedCreatorReviewGame } from '../games/authorize.js';
import { picturesIn, readPicture } from './pictures.js';
import { receiveUpload } from './receive.js';
import { requireUploadSpace } from './space.js';
import { buildRow, isUploadPreview, uploadRecord, type UploadRecord } from './store.js';

export const prefix = '/api/v1';

const UPLOADS_AN_HOUR = 20;
/** Each holds a whole build in memory. */
const MAX_AT_ONCE = 2;
type Limits = { allow: ReturnType<typeof createRateLimiter>; running: number };
const limits = new WeakMap<AppDeps, Limits>();
function limitsOf(deps: AppDeps): Limits {
  const known = limits.get(deps) ?? { allow: createRateLimiter(UPLOADS_AN_HOUR), running: 0 };
  limits.set(deps, known);
  return known;
}

function shown(deps: AppDeps, record: UploadRecord): BuildUpload {
  const { gameId, buildId, commit, state, refusal } = record;
  const release = deps.db
    .select({ version: schema.releases.version })
    .from(schema.releases)
    .where(and(eq(schema.releases.gameId, gameId), eq(schema.releases.buildId, buildId)))
    .orderBy(desc(schema.releases.seq))
    .get();
  const build = buildRow(deps, buildId);
  const opens = build && (build.status === 'tested' || isUploadPreview(deps, build));
  const pictures = refusal ? picturesIn(deps, buildId) : [];
  return BuildUploadSchema.parse({
    ...{ buildId, commit, state: release ? 'released' : state === 'storing' ? 'checking' : state },
    ...(opens
      ? { preview: `/g/${encodeURIComponent(gameId)}/review-play-test?build=${encodeURIComponent(buildId)}` }
      : {}),
    ...(release ? { version: release.version } : {}),
    ...(refusal ? { refusal: { ...refusal, ...(pictures.length ? { pictures } : {}) } } : {}),
  });
}

function recordOf(c: Context<ApiBindings>): UploadRecord {
  const game = authorizedCreatorReviewGame(c);
  const record = uploadRecord(c.get('deps'), c.req.param('buildId') ?? '');
  if (!record || record.gameId !== game.id) throw new HttpError(404, 'upload_not_found');
  c.header('cache-control', 'private, no-store');
  return record;
}

/*
 * A finished build from outside (#4698): only its files come in. Whoever may edit the game uploads; players get it when
 * somebody who may publish the game releases it, by `POST /games/:gameId/publish` as for every other build.
 */
const routes = new Hono<ApiBindings>()
  .post(
    '/games/:gameId/uploads',
    async (c, next) => {
      const game = authorizedCreatorReviewGame(c);
      const { userId } = requirePrincipal(c, ['user']);
      if (!/^[0-9a-f]{40}$/u.test(c.req.header(UPLOAD_COMMIT_HEADER) ?? '')) throw new HttpError(400, 'invalid_commit');
      const limit = limitsOf(c.get('deps'));
      if (limit.running >= MAX_AT_ONCE) throw new HttpError(503, 'uploads_busy');
      if (!limit.allow(`${userId}:${game.id}`)) throw new HttpError(429, 'too_many_uploads');
      limit.running += 1;
      try {
        await requireUploadSpace(c.get('deps'));
        await next();
      } finally {
        limit.running -= 1;
      }
    },
    bodyLimit({
      maxSize: ARCHIVE_LIMITS.compressedBytes,
      onError: (c) => c.json({ error: 'archive_too_large' }, 413),
    }),
    async (c) => {
      const deps = c.get('deps');
      const archive = Buffer.from(await c.req.arrayBuffer());
      /* Rights can end while a large file is on its way. */
      const game = authorizedCreatorReviewGame(c);
      const { userId, agent } = requirePrincipal(c, ['user']);
      const commit = c.req.header(UPLOAD_COMMIT_HEADER)!;
      try {
        const record = await receiveUpload(deps, game, { commit, by: userId, archive });
        const { buildId } = record;
        deps.log({ event: 'upload_received', gameId: game.id, buildId, userId, agentId: agent?.id });
        return c.json(shown(deps, record), 201);
      } catch (error) {
        if (!(error instanceof BadArchive || error instanceof PublishFailure || error instanceof BuildCacheError))
          throw error;
        const [code, ...detail] = error.message.split(': ');
        throw new HttpError(422, code!, detail.join(': ') || undefined);
      }
    },
  )
  .get('/games/:gameId/uploads/:buildId', (c) => c.json(shown(c.get('deps'), recordOf(c))))
  .get('/games/:gameId/uploads/:buildId/pictures/:picture', (c) => {
    const { buildId, refusal } = recordOf(c);
    const picture = refusal && readPicture(c.get('deps'), buildId, c.req.param('picture'));
    if (!picture) throw new HttpError(404, 'picture_not_found');
    return c.body(new Uint8Array(picture), 200, { 'content-type': 'image/png' });
  });

export default routes;
