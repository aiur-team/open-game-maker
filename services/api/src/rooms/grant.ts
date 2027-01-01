import type { RoomPin } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { signGrant } from '@ogm/room-protocol';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { isCurrentGameEditor } from '../games/authorize.js';
import { findGame } from '../games/games.js';
import { requireDevicePaired, type RoomPrincipal } from './device.js';

type RoomRow = typeof schema.rooms.$inferSelect;
export type RoomGrantResponse = {
  roomId: string;
  grant: string;
  pin: RoomPin;
  roomsUrl: string;
  initialPhase: RoomRow['initialPhase'];
};

function requireName(name: string): string {
  const normalized = name.trim();
  if (!normalized || normalized.length > 40) throw new HttpError(503, 'display_name_unavailable');
  return normalized;
}

function roomsUrl(deps: AppDeps): string {
  return deps.config.roomsPublicUrl?.replace(/\/$/, '') ?? `${deps.config.publicOrigin.replace(/\/$/, '')}/ws/rooms`;
}

export async function grantResponse(
  deps: AppDeps,
  room: RoomRow,
  principal: RoomPrincipal,
  role: 'owner' | 'player',
  nowMs: number,
): Promise<RoomGrantResponse> {
  if (room.endedAt) throw new HttpError(410, 'room_ended');
  requireDevicePaired(deps, principal);
  const { userId, deviceId, displayName, agent } = principal;
  const edits = deviceId === undefined && isCurrentGameEditor(deps, findGame(deps.db, room.gameId), principal);
  return {
    roomId: room.id,
    grant: await signGrant(
      {
        sub: userId,
        roomId: room.id,
        gameId: room.gameId,
        role,
        name: requireName(displayName),
        ...(deviceId === undefined ? {} : { deviceId, buildId: room.buildId }),
        ...(agent ? { agentId: agent.id } : {}),
        ...(edits ? { edits } : {}),
      },
      deps.config.roomGrantSecret,
      nowMs,
    ),
    pin: { gameId: room.gameId, branchId: room.branchId, buildId: room.buildId },
    roomsUrl: roomsUrl(deps),
    initialPhase: room.initialPhase,
  };
}
