import { isIP } from 'node:net';

import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';

import {
  DevicePatchSchema,
  MAX_PAIR_CLAIM_TOKEN_LENGTH,
  PairClaimRequestSchema,
  PairTokenRequestSchema,
} from '@ogm/contracts/devices';
import { playerVersionSchema } from '@ogm/contracts/handheld';
import { exportTargetSchema } from '@ogm/contracts/input-profile';

import { actorFromPrincipal } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { createRateLimiter } from '../auth/rate-limit.js';
import { installedPlayer } from '../exports/store.js';
import { fileResponse, libraryCacheControl, matchesIfNoneMatch } from './download.js';
import { postImport, postLink } from './imports.js';
import { buildLibrary, libraryETag, libraryPak, targetForKind } from './library.js';
import { claimDevice, mintClaimToken } from './pairing.js';
import {
  deviceDisplayName,
  deviceResolver,
  devicesForUser,
  findDevice,
  findPlayableGame,
  renameDevice,
  reportDeviceRuntime,
  revokeDevice,
} from './store.js';
import { getState, patchProfile, postSync, setupSync } from './sync.js';

export const prefix = '/api/v1';

type Limiter = ReturnType<typeof createRateLimiter>;
const limits = new WeakMap<AppDeps, { claim: Limiter; mint: Limiter }>();
const pairBodyLimit = bodyLimit({
  maxSize: MAX_PAIR_CLAIM_TOKEN_LENGTH + 8 * 1024,
});
const syncBodyLimit = bodyLimit({
  maxSize: 2 * 1024 * 1024,
  onError: (c) => c.json({ error: 'payload_too_large' }, 413),
});
const profileBodyLimit = bodyLimit({ maxSize: 1024, onError: (c) => c.json({ error: 'payload_too_large' }, 413) });
const importBodyLimit = bodyLimit({
  maxSize: 8 * 1024 * 1024,
  onError: (c) => c.json({ error: 'payload_too_large' }, 413),
});
const ClaimBodySchema = PairClaimRequestSchema.extend({
  publicKey: z.unknown(),
});
const libraryQuery = z.strictObject({
  target: exportTargetSchema.optional(),
  runtime: PairClaimRequestSchema.shape.runtime.optional(),
});

export function setup(deps: AppDeps): void {
  limits.set(deps, {
    claim: createRateLimiter(10),
    mint: createRateLimiter(30),
  });
  setupSync(deps);
  deps.registry.principalResolvers.push(deviceResolver(deps));
}

function currentDevice(c: Context<ApiBindings>) {
  const principal = requirePrincipal(c, ['device']);
  const deps = c.get('deps');
  const device = findDevice(deps.db, principal.deviceId);
  if (!device || device.userId !== principal.userId || device.revokedAt !== null) {
    throw new HttpError(401, 'unauthenticated');
  }
  return { deps, device };
}

export default new Hono<ApiBindings>()
  .post('/devices/pair-tokens', pairBodyLimit, async (c) => {
    c.header('cache-control', 'no-store');
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    if (!limits.get(deps)!.mint(principal.userId)) throw new HttpError(429, 'rate_limited');
    const request = await parseBody(c, PairTokenRequestSchema);
    const actor = actorFromPrincipal(principal);
    for (const gameId of new Set(request.gameIds)) {
      if (!findPlayableGame(deps.db, actor, gameId)) throw new HttpError(403, 'forbidden', undefined, { gameId });
    }
    const { claimToken, expiresAt } = mintClaimToken(deps, {
      userId: principal.userId,
      ...request,
    });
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
    return c.json({
      devices: devicesForUser(c.get('deps').db, principal.userId),
    });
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
    const { deps, device } = currentDevice(c);
    return c.json({
      deviceId: device.id,
      name: device.name,
      userId: device.userId,
      displayName: deviceDisplayName(deps.db, device.userId),
    });
  })
  .post('/devices/me/sync', syncBodyLimit, (c) => {
    c.header('cache-control', 'no-store');
    return postSync(c, currentDevice(c).device);
  })
  .post('/me/device-imports', importBodyLimit, postImport)
  .post('/me/device-imports/link', profileBodyLimit, postLink)
  .get('/devices/me/state', (c) => {
    c.header('cache-control', 'no-store');
    return getState(c, currentDevice(c).device);
  })
  .patch('/me/devices/:deviceId/profiles/:profileId', profileBodyLimit, (c) => {
    c.header('cache-control', 'no-store');
    return patchProfile(c);
  })
  .get('/devices/me/library', async (c) => {
    const { deps, device } = currentDevice(c);
    const { target, runtime } = parseQuery(c, libraryQuery);
    if (target !== undefined && target !== targetForKind(device.kind)) throw new HttpError(422, 'target_mismatch');
    if (runtime !== undefined) reportDeviceRuntime(deps.db, device, runtime);
    const library = await buildLibrary(deps, device);
    const etag = libraryETag(library);
    c.header('Cache-Control', libraryCacheControl);
    c.header('ETag', etag);
    if (matchesIfNoneMatch(c.req.raw, etag)) return c.body(null, 304);
    return c.json(library);
  })
  .get('/devices/me/files/games/:gameId/:buildId', async (c) => {
    const { deps, device } = currentDevice(c);
    const pak = await libraryPak(deps, device, c.req.param('gameId'), c.req.param('buildId'));
    if (!pak) throw new HttpError(404, 'not_in_library');
    return fileResponse(c.req.raw, pak);
  })
  .get('/devices/me/files/runtime/:version', async (c) => {
    const { deps, device } = currentDevice(c);
    const version = playerVersionSchema.safeParse(c.req.param('version'));
    if (targetForKind(device.kind) !== 'miyoo-mini' || !version.success) throw new HttpError(404, 'not_in_library');
    const player = await installedPlayer(deps.config.gamesRoot, version.data);
    if (!player) throw new HttpError(404, 'not_in_library');
    return fileResponse(c.req.raw, {
      path: player.archive,
      bytes: player.release.sizeBytes,
      sha256: player.release.sha256,
    });
  });
