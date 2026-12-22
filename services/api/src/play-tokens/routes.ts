import { Hono } from 'hono';
import { z } from 'zod';
import { loadEnv } from '@ogm/config';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { findGrantableBuild } from '../artifacts/authorized-grant.js';
import { canAccessDraft } from '../artifacts/grants.js';
import { recentlySupersededBuild, servesBuild } from '../artifacts/published.js';
import { authorizedGame } from '../games/authorize.js';
import { heldPlayToken, signPlayToken } from './token.js';

export const prefix = '/api/v1/games';
const bodySchema = z
  .object({ buildId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u), held: z.string().max(1100).optional() })
  .strict();

/**
 * A short-lived token that lets the games Worker serve one build of one game from the CDN (#3324). Issued only to a
 * user the game-access rules let play the game, for a build they may play: its served release, any tested build of a game
 * they may edit, or one a newer release has just replaced, if they `held` a token for it. As with a frame of the games
 * host, only who already plays that one may go on; its ID alone opens nothing.
 */
const routes = new Hono<ApiBindings>().post('/:gameId/play-token', async (c) => {
  const principal = requirePrincipal(c, ['user']);
  const deps = c.get('deps');
  const secret =
    deps.config.playTokenSecret ??
    loadEnv('api', { OGM_PLAY_TOKEN_SECRET: { kind: 'secret', required: false } }).OGM_PLAY_TOKEN_SECRET;
  // The games Worker shares this HMAC key; a short one could be guessed offline from any token.
  if (!secret || Buffer.byteLength(secret) < 32) throw new HttpError(503, 'play_token_unavailable');
  const { buildId, held } = await parseBody(c, bodySchema);
  const game = authorizedGame(c, 'game.play');
  const player = { gameId: game.id, buildId, userId: principal.userId };
  const playable = () =>
    canAccessDraft(deps, game, principal) ||
    servesBuild(deps, game.id, buildId) ||
    (!!held && heldPlayToken(secret, player, held) && recentlySupersededBuild(deps, game.id, buildId));
  if (!findGrantableBuild(deps, game.id, buildId) || !playable()) throw new HttpError(404, 'build_not_found');
  const { token, exp } = signPlayToken(secret, player, Math.floor(Date.now() / 1000));
  c.header('Cache-Control', 'no-store');
  return c.json({ token, expiresAt: new Date(exp * 1000).toISOString() });
});

export default routes;
