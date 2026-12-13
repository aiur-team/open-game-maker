import { createHash } from 'node:crypto';

import type { Principal } from '@ogm/contracts';
import type { DeviceSummary } from '@ogm/contracts/devices';
import { schema, type Db, type Sqlite } from '@ogm/db';
import { authorize, type Actor } from '@ogm/policy';
import { and, asc, desc, eq, gt, isNull, sql } from 'drizzle-orm';

import { accountRoleForUser } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import type { Resolver } from '../app/registry.js';
import type { AppDeps } from '../app/types.js';
import { sessionDisplayName } from '../auth/principal.js';
import { findVisibleGame, getGameAccess, hasGameGrant } from '../games/games.js';

type DevicePrincipal = Extract<Principal, { kind: 'device' }>;
export type DeviceRow = typeof schema.devices.$inferSelect;
const LAST_SEEN_INTERVAL_MS = 5 * 60_000;

export function findDevice(db: Db, deviceId: string): DeviceRow | undefined {
  return db.select().from(schema.devices).where(eq(schema.devices.id, deviceId)).get();
}

export function reportDeviceRuntime(db: Db, device: DeviceRow, runtime: string): void {
  if (device.runtime === runtime) return;
  db.update(schema.devices)
    .set({ runtime })
    .where(
      and(eq(schema.devices.id, device.id), eq(schema.devices.userId, device.userId), isNull(schema.devices.revokedAt)),
    )
    .run();
}

/** Pairing and library membership are both subject to the account's current play access. */
export function findPlayableGame(db: Db, actor: Actor, gameId: string) {
  try {
    const game = findVisibleGame(db, gameId, actor);
    const permission = authorize(actor, 'game.play', {
      ownerId: game.ownerId,
      visibility: game.visibility,
      releaseState: game.releaseState,
      granted: hasGameGrant(db, game.id, actor.userId),
      gameAccess: getGameAccess(db, game.id, actor.userId),
    });
    return permission.ok ? game : undefined;
  } catch (error) {
    if (error instanceof HttpError && (error.status === 403 || error.status === 404)) return undefined;
    throw error;
  }
}

export function deviceDisplayName(db: Db, userId: string): string {
  const account = db
    .select({ name: schema.user.name, email: schema.user.email })
    .from(schema.user)
    .where(eq(schema.user.id, userId))
    .get();
  if (!account) throw new HttpError(401, 'unauthenticated');
  // The session name's length cap can split a surrogate pair before the handheld serializes it.
  return sessionDisplayName(account.name, account.email).replace(/[\uD800-\uDBFF]$/u, '');
}

const deviceSummaryFields = {
  deviceId: schema.devices.id,
  name: schema.devices.name,
  kind: schema.devices.kind,
  runtime: schema.devices.runtime,
  pairedVia: schema.devices.pairedVia,
  createdAt: schema.devices.createdAt,
  lastSeenAt: schema.devices.lastSeenAt,
};

export function devicesForUser(db: Db, userId: string): DeviceSummary[] {
  return db
    .select(deviceSummaryFields)
    .from(schema.devices)
    .where(and(eq(schema.devices.userId, userId), isNull(schema.devices.revokedAt)))
    .orderBy(desc(schema.devices.lastSeenAt), desc(schema.devices.createdAt), asc(schema.devices.id))
    .all();
}

export function renameDevice(db: Db, userId: string, deviceId: string, name: string): DeviceSummary | undefined {
  return db
    .update(schema.devices)
    .set({ name })
    .where(and(eq(schema.devices.id, deviceId), eq(schema.devices.userId, userId), isNull(schema.devices.revokedAt)))
    .returning(deviceSummaryFields)
    .get();
}

export function revokeDevice(db: Db, userId: string, deviceId: string, nowMs = Date.now()): boolean {
  const now = new Date(nowMs).toISOString();
  return db.transaction((tx) => {
    const revoked = tx
      .update(schema.devices)
      .set({
        revokedAt: sql`coalesce(${schema.devices.revokedAt}, ${now})`,
        tokenHash: null,
        pairingId: null,
      })
      .where(and(eq(schema.devices.id, deviceId), eq(schema.devices.userId, userId)))
      .run();
    if (revoked.changes === 0) return false;

    const pairings = schema.devicePairings;
    tx.update(pairings)
      .set({ expiresAt: now })
      .where(
        and(
          eq(pairings.userId, userId),
          eq(pairings.deviceId, deviceId),
          isNull(pairings.consumedAt),
          gt(pairings.expiresAt, now),
        ),
      )
      .run();
    return true;
  });
}

export function gameIdsForUser(db: Db, userId: string): string[] {
  return db
    .all<{ gameId: string }>(
      sql`
      SELECT DISTINCT entry.value AS gameId
      FROM device_pairings AS pairing, json_each(pairing.game_ids_json) AS entry
      WHERE pairing.user_id = ${userId} AND pairing.kind = 'bundle' AND entry.type = 'text'
      ORDER BY entry.value
    `,
    )
    .map(({ gameId }) => gameId);
}

export function hashDeviceToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

type DeviceCredential = { deviceId: string; userId: string; lastSeenAt: string | null };

export function deviceForToken(sqlite: Sqlite, token: string): DeviceCredential | undefined {
  const match = /^ogd1\.(dev_[0-7][0-9A-HJKMNP-TV-Z]{25})\.[A-Za-z0-9_-]{43}$/u.exec(token);
  if (!match) return undefined;
  return sqlite
    .prepare<[string, string], DeviceCredential>(
      'SELECT id AS deviceId, user_id AS userId, last_seen_at AS lastSeenAt FROM devices WHERE token_hash = ? AND id = ? AND revoked_at IS NULL',
    )
    .get(hashDeviceToken(token), match[1]!);
}

export function touchLastSeen(sqlite: Sqlite, deviceId: string, nowMs: number): void {
  sqlite
    .prepare(
      'UPDATE devices SET last_seen_at = ? WHERE id = ? AND revoked_at IS NULL AND (last_seen_at IS NULL OR last_seen_at <= ?)',
    )
    .run(new Date(nowMs).toISOString(), deviceId, new Date(nowMs - LAST_SEEN_INTERVAL_MS).toISOString());
}

export function actorForDevice(db: Db, principal: DevicePrincipal): Actor {
  const role = accountRoleForUser(db, principal.userId);
  if (!role) throw new HttpError(401, 'unauthenticated');
  return {
    userId: principal.userId,
    platformRole: role === 'admin' ? 'admin' : 'none',
    capability: role === 'player' ? 'player' : 'creator',
  };
}

export function deviceResolver(deps: AppDeps): Resolver {
  return async (c) => {
    const token = /^Bearer\s+(\S+)$/iu.exec(c.req.header('authorization') ?? '')?.[1];
    if (!token?.startsWith('ogd1.')) return null;
    const device = deviceForToken(deps.sqlite, token);
    if (!device || !accountRoleForUser(deps.db, device.userId)) return null;
    const now = Date.now();
    if (device.lastSeenAt === null || now - Date.parse(device.lastSeenAt) >= LAST_SEEN_INTERVAL_MS) {
      touchLastSeen(deps.sqlite, device.deviceId, now);
    }
    return { kind: 'device', deviceId: device.deviceId, userId: device.userId };
  };
}
