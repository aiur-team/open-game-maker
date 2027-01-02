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

/** Whom a room has sent away for good: one grant, an account, or all grants of an account that are older than now. */
export class Revocations {
  private readonly jtis = new Set<string>();
  private readonly users = new Set<string>();
  private readonly invalidatedAtSec = new Map<string, number>();

  revoke({ jti, userId }: { jti?: string; userId?: string }): void {
    if (jti) this.jtis.add(jti);
    if (userId) this.users.add(userId);
  }

  invalidate(userId: string): void {
    this.invalidatedAtSec.set(userId, Math.floor(Date.now() / 1000));
  }

  covers(grant: RoomGrant): boolean {
    return (
      this.jtis.has(grant.jti) ||
      this.users.has(grant.sub) ||
      isDeviceRevoked(grant) ||
      (grant.iat ?? 0) <= (this.invalidatedAtSec.get(grant.sub) ?? -1)
    );
  }
}
