import { loadEnv } from '@ogm/config';
import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { bearerToken, sameSecret } from '../app/internal-auth.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { authorizedGame } from '../games/authorize.js';
import { dropOwnRow, leaveRooms, setFurtherOwner } from '../games/further-owners.js';
import { gameRow } from '../games/games.js';
import { mayOwnGames } from '../games/owner.js';
import { playTokenSecret } from '../play-tokens/token.js';
import { applyBundle, bundleCleared, bundleFits, PromotionBundle } from './bundle.js';
import { applyListing, ListingBody } from './listing.js';
import {
  earlierPromotion,
  liveManifest,
  livePromotion,
  promotionHistory,
  promotionResponse,
  recordPromotion,
  servedBuild,
} from './store.js';
import { checkedManifest, NotVerified, verifyOnWorker } from './verify.js';

// Studio -> prod promotion of an approved game version (#3321), and the manifest devices diff against (#3009).
export const prefix = '/';

// Read here rather than in apiEnvSpec: set on prod (and the NUC until cutover); tests set deps.config directly.
export function setup(deps: AppDeps): void {
  const env = loadEnv('api', {
    OGM_PROMOTION_TOKEN: { kind: 'secret', required: false },
    OGM_INPUT_CHECK_PUBLIC_KEY: { kind: 'string', required: false },
  });
  deps.config.promotionToken ??= env.OGM_PROMOTION_TOKEN;
  deps.config.inputCheckPublicKey ??= env.OGM_INPUT_CHECK_PUBLIC_KEY;
}

const PromotionBody = z
  .object({
    gameId: z.string().min(1).max(128),
    version: z.string().regex(/^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/u),
    manifestSha: z.string().regex(/^[0-9a-f]{64}$/u),
    notes: z.string().max(4000).default(''),
    idempotencyKey: z.string().min(1).max(256),
    // Left out to go back to a version that prod served before: prod kept what came with it.
    bundle: PromotionBundle.optional(),
  })
  .strict();
const OwnerBody = z.object({ gameId: z.string().min(1).max(128), ownerId: z.string().min(1).max(128) }).strict();
const FurtherOwnerBody = OwnerBody.omit({ ownerId: true }).extend({
  userId: z.string().min(1).max(128),
  owns: z.boolean(),
});
const HistoryQuery = z.object({ gameId: z.string().min(1).max(128) }).strict();

// A dedicated bearer, never OGM_INTERNAL_TOKEN, so a leaked studio secret cannot change what prod serves.
function requirePromotionToken(c: Context<ApiBindings>): void {
  const { promotionToken } = c.get('deps').config;
  if (!promotionToken) throw new HttpError(503, 'promotion_not_configured');
  const given = bearerToken(c);
  if (!given || !sameSecret(given, promotionToken)) throw new HttpError(401, 'unauthenticated');
}

export default new Hono<ApiBindings>()
  .post('/internal/promotions', async (c) => {
    requirePromotionToken(c);
    const { bundle: sent, ...body } = await parseBody(c, PromotionBody);
    const deps = c.get('deps');
    const live = livePromotion(deps.db, body.gameId);
    if (live?.idempotencyKey === body.idempotencyKey) {
      // A retry repeats the same promotion; a reused key naming other content is a caller bug, not a no-op.
      if (live.version !== body.version || live.manifestSha !== body.manifestSha)
        throw new HttpError(409, 'idempotency_key_reused');
      return c.json({ liveVersion: promotionResponse(live), changed: false }, 200);
    }
    const bundle = sent ?? earlierPromotion(deps.db, body);
    if (!bundle) throw new HttpError(409, 'version_never_served');
    if (!bundleFits(bundle, body.gameId, body.version)) throw new HttpError(400, 'bundle_invalid');
    const secret = playTokenSecret(deps);
    if (!secret) throw new HttpError(503, 'promotion_not_configured');
    try {
      checkedManifest(bundle.manifest, body.manifestSha);
      await verifyOnWorker(deps.config.gamesOrigin, secret, { gameId: body.gameId, buildId: bundle.build.id });
    } catch (error) {
      if (!(error instanceof NotVerified)) throw error;
      deps.log({ event: 'promotion_refused', gameId: body.gameId, version: body.version, reason: error.reason });
      throw new HttpError(409, 'build_not_verified', error.reason);
    }
    // A build that players had before goes in again, as an earlier version or with a new design. Any other brings the
    // studio's proof that people can play it.
    if (sent) {
      const { inputCheckPublicKey } = deps.config;
      const had = servedBuild(deps.db, sent);
      if (!had && !inputCheckPublicKey) throw new HttpError(503, 'input_check_not_configured');
      if (!had && !bundleCleared(inputCheckPublicKey!, sent)) throw new HttpError(409, 'input_check_required');
    }
    const now = new Date();
    const recorded = recordPromotion(deps.db, { ...body, bundle }, live?.seq ?? 0, now, (tx) =>
      applyBundle(tx, bundle, now),
    );
    // Another promotion of this game landed while this one was being verified: the caller retries against it.
    if (!recorded) throw new HttpError(409, 'promotion_conflict');
    const { row, created } = recorded;
    deps.log({ event: 'promoted', gameId: body.gameId, version: row.version, created });
    return c.json({ liveVersion: promotionResponse(row), changed: created }, created ? 201 : 200);
  })
  // Its owner and nothing else (#4676). Null: this server does not have the game.
  .put('/internal/promotions/owner', async (c) => {
    requirePromotionToken(c);
    const { gameId, ownerId } = await parseBody(c, OwnerBody);
    const { db, log } = c.get('deps');
    if (!mayOwnGames(db, ownerId)) throw new HttpError(409, 'owner_not_maker');
    const { changes } = db.transaction((tx) => {
      dropOwnRow(tx, gameId, ownerId);
      return tx.update(schema.games).set({ ownerId }).where(eq(schema.games.id, gameId)).run();
    });
    log({ event: 'game_owner', gameId, ownerId, found: changes > 0 });
    return c.json({ ownerId: changes > 0 ? ownerId : null });
  })
  // One further owner (#5063). Null: this server does not have the game.
  .put('/internal/promotions/further-owner', async (c) => {
    requirePromotionToken(c);
    const { gameId, userId, owns } = await parseBody(c, FurtherOwnerBody);
    const deps = c.get('deps');
    const found = gameRow(deps.db, gameId) !== undefined;
    if (found) setFurtherOwner(deps.db, gameId, userId, owns, 'operator');
    if (found && !owns) await leaveRooms(deps, gameId, userId);
    deps.log({ event: 'further_owner', gameId, userId, owns, found });
    return c.json({ owns: found ? owns : null });
  })
  .put('/internal/sync/games', async (c) => {
    requirePromotionToken(c);
    const listing = await parseBody(c, ListingBody);
    c.get('deps').db.transaction((tx) => applyListing(tx as unknown as Db, listing));
    return c.json({ games: listing.games.length });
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
    const manifest = JSON.parse(live.manifest) as { entries: { path: string; sha256: string; size: number }[] };
    c.header('cache-control', 'no-store');
    return c.json({
      version: live.version,
      manifestSha: live.manifestSha,
      entries: manifest.entries.map(({ path, sha256, size }) => ({ path, sha256, size })),
    });
  });
