import { loadEnv } from '@ogm/config';
import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { bearerToken, sameSecret } from '../app/internal-auth.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { authorizedGame } from '../games/authorize.js';
import { findGame } from '../games/games.js';
import { liveManifest, livePromotion, promotionHistory, promotionResponse, recordPromotion } from './store.js';
import { NotVerified, verifyManifest } from './verify.js';

// Studio -> prod promotion of an approved game version (#3321), and the manifest devices diff against (#3009).
export const prefix = '/';

// Read here rather than in apiEnvSpec: set on prod (and the NUC until cutover); tests set deps.config directly.
export function setup(deps: AppDeps): void {
  const env = loadEnv('api', {
    OGM_PROMOTION_TOKEN: { kind: 'secret', required: false },
    OGM_ASSET_CDN_ROOT: { kind: 'url', required: false },
  });
  deps.config.promotionToken ??= env.OGM_PROMOTION_TOKEN;
  deps.config.assetCdnRoot ??= env.OGM_ASSET_CDN_ROOT;
}

const Sha = z.string().regex(/^[0-9a-f]{64}$/u);
const PromotionBody = z
  .object({
    gameId: z.string().min(1).max(128),
    version: z.string().regex(/^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/u),
    manifestSha: Sha,
    manifestUrl: z.url(),
    notes: z.string().max(4000).default(''),
    idempotencyKey: z.string().min(1).max(256),
  })
  .strict();
const HistoryQuery = z.object({ gameId: z.string().min(1).max(128) }).strict();

// A dedicated bearer, never OGM_INTERNAL_TOKEN, so a leaked studio secret cannot change what prod serves.
function requirePromotionToken(c: Context<ApiBindings>): { cdnRoot: string } {
  const { promotionToken, assetCdnRoot } = c.get('deps').config;
  if (!promotionToken || !assetCdnRoot) throw new HttpError(503, 'promotion_not_configured');
  const given = bearerToken(c);
  if (!given || !sameSecret(given, promotionToken)) throw new HttpError(401, 'unauthenticated');
  return { cdnRoot: assetCdnRoot.endsWith('/') ? assetCdnRoot : `${assetCdnRoot}/` };
}

export default new Hono<ApiBindings>()
  .post('/internal/promotions', async (c) => {
    const { cdnRoot } = requirePromotionToken(c);
    const body = await parseBody(c, PromotionBody);
    const deps = c.get('deps');
    const game = findGame(deps.db, body.gameId);
    // Prod reads only from its own CDN, and only the object the hash names (the store is flat: `<sha256>.<ext>`).
    if (body.manifestUrl !== `${cdnRoot}${body.manifestSha}.json`) throw new HttpError(400, 'manifest_url_invalid');
    const live = livePromotion(deps.db, game.id);
    if (live?.idempotencyKey === body.idempotencyKey) {
      // A retry repeats the same promotion; a reused key naming other content is a caller bug, not a no-op.
      if (live.version !== body.version || live.manifestSha !== body.manifestSha)
        throw new HttpError(409, 'idempotency_key_reused');
      return c.json({ liveVersion: promotionResponse(live), changed: false }, 200);
    }
    let manifest;
    try {
      manifest = await verifyManifest(body.manifestUrl, body.manifestSha);
    } catch (error) {
      if (!(error instanceof NotVerified)) throw error;
      deps.log({ event: 'promotion_refused', gameId: game.id, version: body.version, reason: error.reason });
      throw new HttpError(409, 'manifest_not_verified', error.reason);
    }
    const recorded = recordPromotion(
      deps.db,
      { ...body, gameId: game.id, manifestJson: JSON.stringify(manifest) },
      live?.seq ?? 0,
      new Date(),
    );
    // Another promotion of this game landed while this one was being verified: the caller retries against it.
    if (!recorded) throw new HttpError(409, 'promotion_conflict');
    const { row, created } = recorded;
    deps.log({ event: 'promoted', gameId: game.id, version: row.version, created });
    return c.json({ liveVersion: promotionResponse(row), changed: created }, created ? 201 : 200);
  })
  .get('/internal/promotions', (c) => {
    requirePromotionToken(c);
    const { gameId } = parseQuery(c, HistoryQuery);
    c.header('cache-control', 'no-store');
    const history = promotionHistory(c.get('deps').db, gameId).map(promotionResponse);
    return c.json({ live: history[0] ?? null, history });
  })
  .get('/api/v1/games/:gameId/manifest', (c) => {
    const game = authorizedGame(c, 'game.play');
    const live = liveManifest(c.get('deps').db, game.id);
    if (!live) throw new HttpError(404, 'not_promoted');
    const manifest = JSON.parse(live.manifestJson) as { entries: { path: string; sha256: string; size: number }[] };
    c.header('cache-control', 'no-store');
    return c.json({
      version: live.version,
      manifestSha: live.manifestSha,
      entries: manifest.entries.map(({ path, sha256, size }) => ({ path, sha256, size })),
    });
  });
