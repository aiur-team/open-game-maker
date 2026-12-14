import type { RoomGrant } from '@ogm/contracts';

/* Keyed by time, not a flat set: a removed device may be paired again and join with a later grant. */
const revokedAtSec = new Map<string, number>();

export function markDeviceRevoked(deviceId: string): void {
  revokedAtSec.set(deviceId, Math.floor(Date.now() / 1000));
}

export function isDeviceRevoked(grant: RoomGrant): boolean {
  return grant.deviceId !== undefined && (grant.iat ?? 0) <= (revokedAtSec.get(grant.deviceId) ?? -1);
}

/** Whether a session belongs to a paired device: the named one, or any when none is named. */
export function heldByDevice(grant: RoomGrant, deviceId?: string): boolean {
  return grant.deviceId !== undefined && (deviceId === undefined || grant.deviceId === deviceId);
}

/** A paired device plays protocol-2 matches only, on exactly the build its grant names (#2690). */
export function deviceRefusal(
  grant: RoomGrant,
  joinBuildId: string,
  room: { buildId: string; matchRoom: boolean },
): 'GRANT_INVALID' | 'BUILD_MISMATCH' | undefined {
  if (grant.deviceId === undefined) return undefined;
  if (!room.matchRoom) return 'GRANT_INVALID';
  if (grant.buildId !== room.buildId || joinBuildId !== grant.buildId) return 'BUILD_MISMATCH';
  return undefined;
}
