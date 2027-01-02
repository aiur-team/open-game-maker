import { loadEnv } from '@ogm/config';
import { Hono } from 'hono';

import { HttpError } from '../app/errors.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { requireReviewOwner } from '../commands/owner.js';
import { authorizedCreatorReviewGame } from '../games/authorize.js';
import { promotionsWithToken } from '../review-rounds/promotion.js';
import { promotionStatus, readPromotion, retryPromotion } from '../review-rounds/promotion-store.js';
import { getRound } from '../review-rounds/store.js';

// A thumbs-up on a creator-edit round, or on the last step of a change from the editor's chat (#4981), promotes it (#3326), and a new game's finished first build lands by itself
// (#5211) where OGM_LAND_FIRST_BUILDS is on. The studio runs the promotions on its own timer, and the
// review card reads the step here.

export const prefix = '/api/v1';

const PASS_MS = 15_000;
const started = new WeakSet<AppDeps>();

export function setup(deps: AppDeps): void {
  const env = loadEnv('api', {
    OGM_INTAKE_GITHUB_TOKEN: { kind: 'secret', required: false },
    OGM_PUBLISH_COMMAND: { kind: 'path', required: false },
    OGM_PLAY_CHECK_COMMAND: { kind: 'path', required: false },
    OGM_LAND_FIRST_BUILDS: { kind: 'bool', default: 'false' },
  });
  // Without the tracker token there is no merge path to drive (tests, hosts without GitHub).
  if (!env.OGM_INTAKE_GITHUB_TOKEN || started.has(deps)) return;
  started.add(deps);
  const run = promotionsWithToken(deps, env.OGM_INTAKE_GITHUB_TOKEN, {
    gm: env.OGM_PUBLISH_COMMAND || undefined,
    plays: env.OGM_PLAY_CHECK_COMMAND || undefined,
    firstBuilds: env.OGM_LAND_FIRST_BUILDS,
  });
  const pass = () =>
    void run().catch((error: unknown) => deps.log({ event: 'promotion_error', error: (error as Error).name }));
  setInterval(pass, PASS_MS).unref();
}

export default new Hono<ApiBindings>()
  .get('/games/:gameId/review-rounds/:id/promotion', (c) => {
    const game = authorizedCreatorReviewGame(c);
    const deps = c.get('deps');
    const round = getRound(deps.db, game.id, c.req.param('id'));
    if (!round) throw new HttpError(404, 'review_round_not_found');
    const promotion = round.verdict === 'approved' ? readPromotion(deps.db, game.id, round.ticket) : undefined;
    return c.json({ promotion: promotionStatus(promotion) ?? null });
  })
  /** Try again: goes on with the step that failed, so what is merged or released already is not done twice. */
  .post('/games/:gameId/review-rounds/:id/promotion/retry', (c) => {
    const game = requireReviewOwner(c);
    const { db } = c.get('deps');
    const round = getRound(db, game.id, c.req.param('id'));
    const promotion = round && readPromotion(db, game.id, round.ticket);
    if (!round || promotion?.roundId !== round.id) throw new HttpError(404, 'review_round_not_found');
    if (!retryPromotion(db, game.id, round.ticket, new Date().toISOString()))
      throw new HttpError(409, 'promotion_not_failed');
    return c.json({ promotion: promotionStatus(readPromotion(db, game.id, round.ticket)) });
  });
