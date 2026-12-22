import { Hono } from 'hono';
import { z } from 'zod';
import { loadEnv } from '@ogm/config';
import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { canAccessDraft } from '../artifacts/grants.js';
import { recentlySupersededBuild, servesBuild } from '../artifacts/published.js';
import { authorizedGame } from '../games/authorize.js';
import { signPlayToken } from './token.js';

export const prefix = '/api/v1/games';
const bodySchema = z.object({ buildId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u) }).strict();

/**
 * A short-lived token that lets the games Worker serve one build of one game from the CDN (#3324). Issued only to a
 * user the game-access rules let play the game, for a build they may play: its served release, one a newer release has
 * just replaced (a running game renews its token), or any tested build of a game they may edit.
 */
const routes = new Hono<ApiBindings>().post('/:gameId/play-token', async (c) => {
  const principal = requirePrincipal(c, ['user']);
  const deps = c.get('deps');
  const secret =
    deps.config.playTokenSecret ??
    loadEnv('api', { OGM_PLAY_TOKEN_SECRET: { kind: 'secret', required: false } }).OGM_PLAY_TOKEN_SECRET;
  // The games Worker shares this HMAC key; a short one could be guessed offline from any token.
  if (!secret || Buffer.byteLength(secret) < 32) throw new HttpError(503, 'play_token_unavailable');
  const { buildId } = await parseBody(c, bodySchema);
  const game = authorizedGame(c, 'game.play');
  const build = deps.db
    .select({ id: schema.builds.id })
    .from(schema.builds)
    .where(
      and(
        eq(schema.builds.id, buildId),
        eq(schema.builds.gameId, game.id),
        eq(schema.builds.status, 'tested'),
        eq(schema.builds.artifact, 'present'),
      ),
    )
    .get();
  const playable = () =>
    canAccessDraft(deps, game, principal) ||
    servesBuild(deps, game.id, buildId) ||
    recentlySupersededBuild(deps, game.id, buildId);
  if (!build || !playable()) throw new HttpError(404, 'build_not_found');
  const { token, exp } = signPlayToken(
    secret,
    { gameId: game.id, buildId, userId: principal.userId },
    Math.floor(Date.now() / 1000),
  );
  c.header('Cache-Control', 'no-store');
  return c.json({ token, expiresAt: new Date(exp * 1000).toISOString() });
});

export default routes;
