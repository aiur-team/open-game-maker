import type { RoomGrant } from '@ogm/contracts';

/* Keyed by time, not a flat set: a removed device may be paired again and join with a later grant. An ended agent's id
   (`agt_`) is kept here too (#4691); it never collides with a device's (`dev_`). */
const revokedAtSec = new Map<string, number>();

export function markDeviceRevoked(deviceId: string): void {
  revokedAtSec.set(deviceId, Math.floor(Date.now() / 1000));
}

export function isDeviceRevoked(grant: RoomGrant): boolean {
  return [grant.deviceId, grant.agentId].some(
    (id) => id !== undefined && (grant.iat ?? 0) <= (revokedAtSec.get(id) ?? -1),
  );
}

/** Whether a session belongs to the named device or agent, or to any paired device when none is named. */
export function heldByDevice(grant: RoomGrant, id?: string): boolean {
  if (id === undefined) return grant.deviceId !== undefined;
  return grant.deviceId === id || grant.agentId === id;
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
