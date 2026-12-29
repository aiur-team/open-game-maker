import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { requireOperator } from '../app/internal-auth.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { authorizedGameById } from '../games/authorize.js';
import { findGameBySlugOrId } from '../games/slug.js';
import { releaseRuntimeFor } from '../releases/routes.js';
import { inputExceptions } from './before.js';
import { storeProof } from './gate.js';
import { isInstanceOwner } from './owner.js';
import { buildFilesHash, inputCheckPublicKey } from './record.js';
import { askInputCheck, inputCheckStatus } from './run.js';
import { settleWaitingRelease } from './waiting.js';

// Asking for a check, reading what it found, and the owner's override (#4531). Nothing here takes a result.
export const prefix = '/';

const OverrideBody = z.object({ reason: z.string().trim().min(10).max(300) }).strict();

function operatorBuild(c: Context<ApiBindings>) {
  requireOperator(c);
  const { db } = c.get('deps');
  const game = findGameBySlugOrId(db, c.req.param('ref') ?? '');
  const { builds } = schema;
  const build =
    game &&
    db
      .select()
      .from(builds)
      .where(and(eq(builds.id, c.req.param('buildId') ?? ''), eq(builds.gameId, game.id)))
      .get();
  if (!build) throw new HttpError(404, 'build_not_found');
  return build;
}

function answer(c: Context<ApiBindings>, build: { id: string }) {
  const deps = c.get('deps');
  const { publishChecks } = schema;
  const publishes = deps.db.select().from(publishChecks).where(eq(publishChecks.buildId, build.id)).all();
  c.header('cache-control', 'no-store');
  return c.json({
    buildId: build.id,
    ...inputCheckStatus(deps, build.id),
    publishResult: publishes.at(-1)?.publishResult ?? null,
  });
}

export default new Hono<ApiBindings>()
  .get('/internal/operator/input-checks', (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    c.header('cache-control', 'no-store');
    return c.json({ publicKey: inputCheckPublicKey(deps) ?? null, exceptions: inputExceptions(deps) });
  })
  .get('/internal/operator/games/:ref/builds/:buildId/input-check', (c) => answer(c, operatorBuild(c)))
  .post('/internal/operator/games/:ref/builds/:buildId/input-check', (c) => {
    const build = operatorBuild(c);
    askInputCheck(c.get('deps'), build.id);
    return answer(c, build);
  })
  .post('/api/v1/games/:gameId/builds/:buildId/input-override', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const game = authorizedGameById(c, 'game.publish', c.req.param('gameId'));
    if (!isInstanceOwner(c)) throw new HttpError(403, 'not_allowed');
    const { reason } = await parseBody(c, OverrideBody);
    const buildId = c.req.param('buildId');
    const build = deps.db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get();
    if (!build || build.gameId !== game.id || build.status !== 'tested') throw new HttpError(404, 'build_not_found');
    const name = principal.displayName;
    storeProof(deps, {
      ...{ kind: 'override', gameId: game.id, buildId, files: buildFilesHash(deps, game.id, buildId), passed: true },
      ...{ at: new Date().toISOString(), by: principal.userId, name: name.slice(0, 120), reason },
    });
    deps.log({ event: 'input_check_overridden', gameId: game.id, buildId, by: principal.userId, reason });
    const released = await settleWaitingRelease(deps, releaseRuntimeFor(deps), game.id, buildId);
    return c.json({ buildId, by: name, released }, 201);
  });
