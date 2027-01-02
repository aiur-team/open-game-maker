import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';

import {
  DevicePatchSchema,
  MAX_PAIR_CLAIM_TOKEN_LENGTH,
  PairClaimRequestSchema,
  PairTokenRequestSchema,
} from '@ogm/contracts/devices';
import { authorize, type Actor } from '@ogm/policy';

import { actorFromPrincipal } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { isQaUser } from '../auth/qa-accounts.js';
import { clientIp, createRateLimiter } from '../auth/rate-limit.js';
import { findVisibleGame, getGameAccess, hasGameGrant, ownerFor } from '../games/games.js';
import { invalidateDeviceRoomAccess } from '../rooms/device.js';
import { claimDevice, mintClaimToken } from './pairing.js';
import { deviceDisplayName, deviceResolver, devicesForUser, findDevice, renameDevice, revokeDevice } from './store.js';

export const prefix = '/api/v1';

type Limiter = ReturnType<typeof createRateLimiter>;
const limits = new WeakMap<AppDeps, { claim: Limiter; mint: Limiter }>();
const pairBodyLimit = bodyLimit({ maxSize: MAX_PAIR_CLAIM_TOKEN_LENGTH + 8 * 1024 });
const ClaimBodySchema = PairClaimRequestSchema.extend({ publicKey: z.unknown() });

export function setup(deps: AppDeps): void {
  limits.set(deps, { claim: createRateLimiter(10), mint: createRateLimiter(30) });
  deps.registry.principalResolvers.push(deviceResolver(deps));
}

function requirePlayableGame(deps: AppDeps, actor: Actor, gameId: string): void {
  const forbidden = new HttpError(403, 'forbidden', undefined, { gameId });
  try {
    const game = findVisibleGame(deps.db, gameId, actor);
    const permission = authorize(actor, 'game.play', {
      ownerId: ownerFor(deps.db, game, actor.userId),
      visibility: game.visibility,
      releaseState: game.releaseState,
      granted: hasGameGrant(deps.db, game.id, actor.userId),
      gameAccess: getGameAccess(deps.db, game.id, actor.userId),
    });
    if (!permission.ok) throw forbidden;
  } catch (error) {
    if (error instanceof HttpError && (error.status === 403 || error.status === 404)) throw forbidden;
    throw error;
  }
}

export default new Hono<ApiBindings>()
  .post('/devices/pair-tokens', pairBodyLimit, async (c) => {
    c.header('cache-control', 'no-store');
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    if (!limits.get(deps)!.mint(principal.userId)) throw new HttpError(429, 'rate_limited');
    // A paired device outlives a session, so a QA account never gets one (#2953).
    if (isQaUser(deps.db, principal.userId)) throw new HttpError(403, 'forbidden');
    const request = await parseBody(c, PairTokenRequestSchema);
    const actor = actorFromPrincipal(principal);
    for (const gameId of new Set(request.gameIds)) requirePlayableGame(deps, actor, gameId);
    const { claimToken, expiresAt } = mintClaimToken(deps, { userId: principal.userId, ...request });
    return c.json({ claimToken, expiresAt });
  })
  .post('/devices/pair/claim', pairBodyLimit, async (c) => {
    c.header('cache-control', 'no-store');
    const deps = c.get('deps');
    if (!limits.get(deps)!.claim(clientIp(c.req.raw.headers))) throw new HttpError(429, 'rate_limited');
    return c.json(claimDevice(deps, await parseBody(c, ClaimBodySchema)));
  })
  .get('/me/devices', (c) => {
    c.header('cache-control', 'no-store');
    const principal = requirePrincipal(c, ['user']);
    return c.json({ devices: devicesForUser(c.get('deps').db, principal.userId) });
  })
  .patch('/me/devices/:deviceId', bodyLimit({ maxSize: 1024 }), async (c) => {
    c.header('cache-control', 'no-store');
    const principal = requirePrincipal(c, ['user']);
    const body = await parseBody(c, DevicePatchSchema);
    const device = renameDevice(c.get('deps').db, principal.userId, c.req.param('deviceId'), body.name);
    if (!device) throw new HttpError(404, 'device_not_found');
    return c.json(device);
  })
  .delete('/me/devices/:deviceId', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const deviceId = c.req.param('deviceId');
    if (!revokeDevice(deps.db, principal.userId, deviceId)) {
      /* Repeating the removal retries the rooms eviction that an outage interrupted. */
      const device = findDevice(deps.db, deviceId);
      if (device?.userId !== principal.userId || device.revokedAt === null) {
        throw new HttpError(404, 'device_not_found');
      }
    }
    await invalidateDeviceRoomAccess(deps, principal.userId, deviceId);
    return c.body(null, 204);
  })
  .get('/devices/me', (c) => {
    c.header('cache-control', 'no-store');
    const principal = requirePrincipal(c, ['device']);
    const { db } = c.get('deps');
    const device = findDevice(db, principal.deviceId);
    if (!device || device.userId !== principal.userId || device.revokedAt !== null) {
      throw new HttpError(401, 'unauthenticated');
    }
    return c.json({
      deviceId: device.id,
      name: device.name,
      userId: device.userId,
      displayName: deviceDisplayName(db, device.userId),
    });
  });
