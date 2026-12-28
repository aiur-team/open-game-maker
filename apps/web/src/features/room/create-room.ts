import { ApiError, api } from '../../lib/api/client';
import type { CreatedRoom } from './invite-attempt';

type RoomRequest = { minPlayers?: number; [field: string]: unknown };

/** An API that is older than the app refuses a field it does not know, so the room is then asked for without it. */
export async function createRoom(gameId: string, room: RoomRequest, signal?: AbortSignal): Promise<CreatedRoom> {
  const post = (json: RoomRequest) =>
    api<CreatedRoom>(`/games/${encodeURIComponent(gameId)}/rooms`, { method: 'POST', signal, json });
  const { minPlayers, ...known } = room;
  if (minPlayers === undefined) return post(known);
  try {
    return await post(room);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 400) throw error;
    return post(known);
  }
}
