import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import {
  DeviceIdSchema,
  DevicePublicKeySchema,
  MAX_PAIR_CLAIM_TOKEN_LENGTH,
  PairGameIdsSchema,
  PairTokenRequestSchema,
  type PairClaimRequest,
  type PairClaimResponse,
  type PairJson,
} from '@ogm/contracts/devices';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

import { accountRoleForUser } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { stableId } from '../design/store.js';
import { deviceDisplayName, findDevice, hashDeviceToken } from './store.js';

const DAY_SECONDS = 24 * 60 * 60;
const RETRY_WINDOW_MS = 10 * 60_000;
const ClaimSchema = z.strictObject({
  jti: z.string().regex(/^dpr_[0-7][0-9A-HJKMNP-TV-Z]{25}$/u),
  sub: z.string().min(1).max(200),
  exp: z.number().int().positive(),
  games: PairGameIdsSchema,
});
const BoundDeviceSchema = z.strictObject({ deviceId: DeviceIdSchema, publicKey: DevicePublicKeySchema });
const BoundPairTokenRequestSchema = PairTokenRequestSchema.extend({ gameIds: PairGameIdsSchema });

type Claim = z.infer<typeof ClaimSchema>;
type BoundDevice = z.infer<typeof BoundDeviceSchema>;
type PairingDeps = Pick<AppDeps, 'db' | 'sqlite' | 'config'>;

export function pairSecret(jobTokenSecret: string): string {
  return createHmac('sha256', jobTokenSecret).update('ogm.devices.pair.v1').digest('hex');
}

function claimMac(secret: string, body: string): Buffer {
  return createHmac('sha256', secret).update(body).digest();
}

export function verifyClaimToken(
  token: string,
  secret: string,
  nowMs = Date.now(),
): {
  claims: Claim;
  expired: boolean;
} | null {
  if (token.length > MAX_PAIR_CLAIM_TOKEN_LENGTH) return null;
  const match = /^ogp1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/u.exec(token);
  if (!match) return null;
  const signature = Buffer.from(match[2]!, 'base64url');
  const expected = claimMac(secret, `ogp1.${match[1]}`);
  if (signature.toString('base64url') !== match[2] || !timingSafeEqual(signature, expected)) return null;
  try {
    const parsed = ClaimSchema.safeParse(JSON.parse(Buffer.from(match[1]!, 'base64url').toString('utf8')));
    if (!parsed.success) return null;
    return { claims: parsed.data, expired: parsed.data.exp * 1000 <= nowMs };
  } catch {
    return null;
  }
}

function deviceApiBase(deps: PairingDeps): string {
  return new URL('/api/v1', deps.config.publicOrigin).href;
}

export function mintClaimToken(
  deps: PairingDeps,
  input: { userId: string; gameIds: readonly string[]; exportId?: string; ttlDays?: number; device?: BoundDevice },
  nowMs = Date.now(),
): { claimToken: string; expiresAt: string; pairJson: PairJson } {
  const { userId, device } = input;
  const binding = device ? BoundDeviceSchema.parse(device) : undefined;
  // A file link can pair a specific device without granting a game.
  const request = (binding ? BoundPairTokenRequestSchema : PairTokenRequestSchema).parse({
    gameIds: input.gameIds,
    exportId: input.exportId,
    ttlDays: input.ttlDays,
  });
  const account = deviceDisplayName(deps.db, userId);
  const now = new Date(nowMs);
  const claims = ClaimSchema.parse({
    jti: stableId('dpr', now),
    sub: userId,
    exp: Math.floor(nowMs / 1000) + request.ttlDays * DAY_SECONDS,
    games: [...new Set(request.gameIds)],
  });
  const body = `ogp1.${Buffer.from(JSON.stringify(claims)).toString('base64url')}`;
  const claimToken = `${body}.${claimMac(pairSecret(deps.config.jobTokenSecret), body).toString('base64url')}`;
  const expiresAt = new Date(claims.exp * 1000).toISOString();
  const pairJson = { v: 1, claimToken, expiresAt, apiBase: deviceApiBase(deps), account } satisfies PairJson;
  deps.db
    .insert(schema.devicePairings)
    .values({
      id: claims.jti,
      kind: 'bundle',
      userId,
      gameIdsJson: claims.games,
      exportId: request.exportId,
      deviceId: binding?.deviceId,
      publicKey: binding?.publicKey,
      expiresAt,
      createdAt: now.toISOString(),
    })
    .run();
  return { claimToken, expiresAt, pairJson };
}

export function newDeviceToken(deviceId: string): { token: string; hash: string } {
  const token = `ogd1.${deviceId}.${randomBytes(32).toString('base64url')}`;
  return { token, hash: hashDeviceToken(token) };
}

export function claimDevice(
  deps: PairingDeps,
  request: Omit<PairClaimRequest, 'publicKey'> & { publicKey: unknown },
  nowMs = Date.now(),
): PairClaimResponse {
  const verified = verifyClaimToken(request.claimToken, pairSecret(deps.config.jobTokenSecret), nowMs);
  if (!verified) throw new HttpError(401, 'claim_token_invalid');
  const { claims, expired } = verified;
  const { deviceId } = request;
  const now = new Date(nowMs).toISOString();

  return deps.sqlite
    .transaction((): PairClaimResponse => {
      const pairing = deps.db
        .select()
        .from(schema.devicePairings)
        .where(eq(schema.devicePairings.id, claims.jti))
        .get();
      if (!pairing || pairing.userId !== claims.sub || pairing.kind !== 'bundle') {
        throw new HttpError(401, 'claim_token_invalid');
      }
      const sameDevice = pairing.deviceId === deviceId && pairing.publicKey === request.publicKey;
      if (pairing.consumedAt && !sameDevice) throw new HttpError(409, 'claim_token_used');
      if (expired || Date.parse(pairing.expiresAt) <= nowMs) throw new HttpError(410, 'claim_token_expired');
      const key = DevicePublicKeySchema.safeParse(request.publicKey);
      if (!key.success) {
        throw new HttpError(422, 'invalid_public_key', undefined, [{ path: ['publicKey'] }]);
      }
      const publicKey = key.data;
      if (pairing.deviceId && !sameDevice) throw new HttpError(409, 'claim_token_bound');
      if (!accountRoleForUser(deps.db, claims.sub)) throw new HttpError(401, 'claim_token_invalid');

      const device = findDevice(deps.db, deviceId);
      const credential = newDeviceToken(deviceId);
      const reply = {
        deviceToken: credential.token,
        deviceId,
        userId: claims.sub,
        displayName: deviceDisplayName(deps.db, claims.sub),
        apiBase: deviceApiBase(deps),
      };

      if (pairing.consumedAt) {
        const elapsed = nowMs - Date.parse(pairing.consumedAt);
        if (
          !(elapsed >= 0 && elapsed < RETRY_WINDOW_MS) ||
          !device ||
          device.revokedAt !== null ||
          device.pairingId !== pairing.id ||
          device.userId !== claims.sub ||
          device.publicKey !== publicKey
        ) {
          throw new HttpError(409, 'claim_token_used');
        }
        deps.db.update(schema.devices).set({ tokenHash: credential.hash }).where(eq(schema.devices.id, deviceId)).run();
        return reply;
      }

      const keyOwner = deps.db
        .select({ id: schema.devices.id })
        .from(schema.devices)
        .where(eq(schema.devices.publicKey, publicKey))
        .get();
      if ((keyOwner && keyOwner.id !== deviceId) || (device && device.publicKey !== publicKey)) {
        throw new HttpError(409, 'device_key_in_use');
      }
      if (device && device.revokedAt === null && device.userId !== claims.sub) {
        throw new HttpError(409, 'device_paired_elsewhere');
      }
      if (device && device.userId !== claims.sub) {
        // A device's profile mappings may only grant access to its current account's saves.
        deps.db
          .update(schema.deviceProfiles)
          .set({ userId: null })
          .where(eq(schema.deviceProfiles.deviceId, deviceId))
          .run();
      }

      const current = {
        userId: claims.sub,
        name:
          pairing.deviceId && device?.pairedVia === 'file' && device.revokedAt === null ? device.name : request.name,
        kind: request.kind,
        runtime: request.runtime,
        pairedVia: pairing.deviceId ? ('file' as const) : ('bundle' as const),
        tokenHash: credential.hash,
        pairingId: pairing.id,
        createdAt: device?.userId === claims.sub ? device.createdAt : now,
        lastSeenAt: now,
        revokedAt: null,
      };
      deps.db
        .insert(schema.devices)
        .values({ id: deviceId, publicKey, ...current })
        .onConflictDoUpdate({ target: schema.devices.id, set: current })
        .run();
      deps.db
        .update(schema.devicePairings)
        .set({ deviceId, publicKey, consumedAt: now })
        .where(eq(schema.devicePairings.id, pairing.id))
        .run();
      return reply;
    })
    .immediate();
}
