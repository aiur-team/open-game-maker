import type { Principal } from '@ogm/contracts';
import { AGENT_CREDENTIAL_INVALID } from '@ogm/contracts/agents';
import { schema } from '@ogm/db';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import type { Context } from 'hono';

import { liveAgent } from '../agents/store.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { actorForDevice, deviceDisplayName, findDevice } from '../devices/store.js';
import { revokeRelayDevice } from './client.js';

/** Who may play in a room: a signed-in user, or a paired device acting for its account (#2690). */
export type RoomPrincipal = Extract<Principal, { kind: 'user' }> & { deviceId?: string };

export function roomPrincipal(c: Context<ApiBindings>): RoomPrincipal {
  const principal = requirePrincipal(c, ['user', 'device']);
  if (principal.kind === 'user') return principal;
  const { db } = c.get('deps');
  return {
    ...actorForDevice(db, principal),
    kind: 'user',
    displayName: deviceDisplayName(db, principal.userId),
    deviceId: principal.deviceId,
  };
}

/** A device hosts protocol-2 online matches only, never an editor room. */
export function deviceMatchRequest<T extends { initialPhase?: string; protocol?: number; requireMatch?: boolean }>(
  principal: RoomPrincipal,
  body: T,
): T {
  if (!principal.deviceId) return body;
  if (body.initialPhase !== 'playing' || body.protocol !== 2) throw new HttpError(403, 'forbidden');
  /* Never hand a device an older room with other options. */
  return { ...body, requireMatch: true };
}

export function requireDeviceMatch(principal: RoomPrincipal, initialPhase: string): void {
  if (principal.deviceId && initialPhase !== 'playing') throw new HttpError(403, 'forbidden');
}

/** Rechecked just before signing: the device or agent may have been removed while the request was waiting. */
export function requireDevicePaired(deps: AppDeps, principal: RoomPrincipal): void {
  if (principal.agent && !liveAgent(deps.db, principal.agent.id)) throw new HttpError(401, AGENT_CREDENTIAL_INVALID);
  if (!principal.deviceId) return;
  const device = findDevice(deps.db, principal.deviceId);
  if (!device || device.userId !== principal.userId || device.revokedAt !== null) {
    throw new HttpError(401, 'unauthenticated');
  }
}

/* A removed device's session outlives a failed eviction, so keep trying for about as long as a grant lasts. */
const EVICTION_RETRY_MS = [2_000, 10_000, 60_000, 300_000];

async function evictDevice(deps: AppDeps, deviceId: string, fetchImpl: typeof fetch, retryMs: number[]) {
  try {
    await revokeRelayDevice(deps, deviceId, fetchImpl);
  } catch (error) {
    const [delay, ...later] = retryMs;
    if (delay !== undefined) {
      setTimeout(() => void evictDevice(deps, deviceId, fetchImpl, later).catch(() => {}), delay).unref();
    }
    throw error;
  }
}

/**
 * Ends the connections of a removed device, or of an ended agent by its id (#4691). Either can only be in an open room
 * its account hosts or joined, so without one rooms need not be reachable.
 */
export async function invalidateDeviceRoomAccess(
  deps: AppDeps,
  userId: string,
  deviceId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const openRoom = deps.db
    .select({ id: schema.rooms.id })
    .from(schema.rooms)
    .where(
      and(
        isNull(schema.rooms.endedAt),
        or(
          eq(schema.rooms.ownerId, userId),
          sql`EXISTS (SELECT 1 FROM ${schema.roomMembers} WHERE ${schema.roomMembers.roomId} = ${schema.rooms.id} AND ${schema.roomMembers.userId} = ${userId})`,
        ),
      ),
    )
    .get();
  if (openRoom) await evictDevice(deps, deviceId, fetchImpl, EVICTION_RETRY_MS);
}
