import { isIP } from 'node:net';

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
import { createRateLimiter } from '../auth/rate-limit.js';
import { findVisibleGame, getGameAccess, hasGameGrant } from '../games/games.js';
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
      ownerId: game.ownerId,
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
    const request = await parseBody(c, PairTokenRequestSchema);
    const actor = actorFromPrincipal(principal);
    for (const gameId of new Set(request.gameIds)) requirePlayableGame(deps, actor, gameId);
    const { claimToken, expiresAt } = mintClaimToken(deps, { userId: principal.userId, ...request });
    return c.json({ claimToken, expiresAt });
  })
  .post('/devices/pair/claim', pairBodyLimit, async (c) => {
    c.header('cache-control', 'no-store');
    const deps = c.get('deps');
    // Tailscale replaces this header with the connection's source address at ingress.
    const forwardedAddress = c.req.header('x-forwarded-for') ?? '';
    const clientAddress = isIP(forwardedAddress) ? forwardedAddress : 'local';
    if (!limits.get(deps)!.claim(clientAddress)) throw new HttpError(429, 'rate_limited');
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
  .delete('/me/devices/:deviceId', (c) => {
    const principal = requirePrincipal(c, ['user']);
    const revoked = revokeDevice(c.get('deps').db, principal.userId, c.req.param('deviceId'));
    if (!revoked) throw new HttpError(404, 'device_not_found');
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
