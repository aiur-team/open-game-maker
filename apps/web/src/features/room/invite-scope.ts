import type { CreatedRoom, PendingRoomInvite } from './invite-attempt';

type Parts = [string, string, string | null, string | null, string, string, string];

function parseScope(scope: string | undefined): Parts | undefined {
  if (!scope) return undefined;
  try {
    const parts: unknown = JSON.parse(scope);
    if (!Array.isArray(parts) || parts.length !== 7) return undefined;
    if (
      typeof parts[0] !== 'string' ||
      typeof parts[1] !== 'string' ||
      typeof parts[4] !== 'string' ||
      typeof parts[5] !== 'string'
    )
      return undefined;
    if (
      (parts[2] !== null && typeof parts[2] !== 'string') ||
      (parts[3] !== null && typeof parts[3] !== 'string') ||
      typeof parts[6] !== 'string'
    )
      return undefined;
    return parts as Parts;
  } catch {
    return undefined;
  }
}

function destination(parts: Parts): string {
  const [principal, branch, build, room, pathname, search] = parts;
  return JSON.stringify([principal, branch, build, room, pathname, new URLSearchParams(search).toString()]);
}

/** The exact route created by adding this room to the current game URL. */
export function roomInviteDestination(scope: string | undefined, room: CreatedRoom): string | undefined {
  const parts = parseScope(scope);
  if (!parts) return undefined;
  const search = new URLSearchParams(parts[5]);
  search.set('v', room.pin.branchId);
  search.set('room', room.roomId);
  return destination([parts[0], room.pin.branchId, room.pin.buildId, room.roomId, parts[4], search.toString(), '']);
}

export function isRoomInviteHandoff(pending: PendingRoomInvite | undefined, scope: string | undefined): boolean {
  const parts = parseScope(scope);
  return parts !== undefined && pending?.handoff !== undefined && pending.handoff === destination(parts);
}
