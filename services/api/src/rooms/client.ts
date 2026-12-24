import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';

type CreateRelayRoom = {
  gameId: string;
  branchId: string;
  buildId: string;
  ownerId: string;
  maxPlayers: number;
  minPlayers?: number;
  initialPhase?: 'playing' | 'editing';
  protocol?: 1 | 2;
  teams?: 'none' | 'alternate';
  spectators?: 'off' | 'on';
  pauseOnDisconnect?: boolean;
  rulesetHash?: string;
  mode?: string;
};

type RevokeRelayRoom = { jti?: string; userId?: string };

/* The relay answers a lookup of a room it no longer has only after about 2 s (its remote room call timeout), so a
   2 s budget turned that 404 into an abort (core #2370). The app's proxy allows 26 s. */
export const ROOMS_REQUEST_TIMEOUT_MS = 10_000;

async function request(
  deps: AppDeps,
  path: string,
  body: CreateRelayRoom | RevokeRelayRoom,
  fetchImpl: typeof fetch,
): Promise<Response> {
  try {
    return await fetchImpl(`${deps.config.roomsInternalUrl.replace(/\/$/, '')}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${deps.config.roomsInternalSecret}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ROOMS_REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new HttpError(503, 'rooms_unavailable');
  }
}

export async function createRelayRoom(
  deps: AppDeps,
  body: CreateRelayRoom,
  fetchImpl: typeof fetch,
): Promise<{ roomId: string }> {
  let response = await request(deps, '/internal/rooms', body, fetchImpl);
  if (response.status === 400 && body.minPlayers !== undefined) {
    // A rooms server that is older than the API refuses a field it does not know.
    response = await request(deps, '/internal/rooms', { ...body, minPlayers: undefined }, fetchImpl);
  }
  if (!response.ok) throw new HttpError(503, 'rooms_unavailable');
  const result = (await response.json().catch(() => null)) as { roomId?: unknown } | null;
  if (typeof result?.roomId !== 'string' || result.roomId.length === 0) {
    throw new HttpError(502, 'rooms_invalid_response');
  }
  return { roomId: result.roomId };
}

/** The relay's options for a live room, or null when the relay no longer has it (disposed, or lost in a restart). */
export async function relayRoomOptions(
  deps: AppDeps,
  roomId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{
  protocol: number;
  mode: string;
  teams: string;
  spectators: string;
  pauseOnDisconnect: boolean;
  rulesetHash: string;
  ownerCanRejoin: boolean;
} | null> {
  let response: Response;
  try {
    response = await fetchImpl(
      `${deps.config.roomsInternalUrl.replace(/\/$/, '')}/internal/rooms/${encodeURIComponent(roomId)}/options`,
      {
        headers: { authorization: `Bearer ${deps.config.roomsInternalSecret}` },
        signal: AbortSignal.timeout(ROOMS_REQUEST_TIMEOUT_MS),
      },
    );
  } catch {
    throw new HttpError(503, 'rooms_unavailable');
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new HttpError(503, 'rooms_unavailable');
  const value = (await response.json().catch(() => null)) as {
    protocol?: unknown;
    mode?: unknown;
    teams?: unknown;
    spectators?: unknown;
    pauseOnDisconnect?: unknown;
    rulesetHash?: unknown;
    ownerCanRejoin?: unknown;
  } | null;
  if (
    !value ||
    typeof value.protocol !== 'number' ||
    typeof value.mode !== 'string' ||
    typeof value.teams !== 'string' ||
    typeof value.spectators !== 'string' ||
    typeof value.pauseOnDisconnect !== 'boolean' ||
    typeof value.rulesetHash !== 'string' ||
    (value.ownerCanRejoin !== undefined && typeof value.ownerCanRejoin !== 'boolean')
  )
    throw new HttpError(502, 'rooms_invalid_response');
  return {
    protocol: value.protocol,
    mode: value.mode,
    teams: value.teams,
    spectators: value.spectators,
    pauseOnDisconnect: value.pauseOnDisconnect,
    rulesetHash: value.rulesetHash,
    ownerCanRejoin: value.ownerCanRejoin ?? true,
  };
}

export async function revokeRelayRoom(
  deps: AppDeps,
  roomId: string,
  body: RevokeRelayRoom,
  fetchImpl: typeof fetch,
): Promise<void> {
  const response = await request(deps, `/internal/rooms/${encodeURIComponent(roomId)}/revoke`, body, fetchImpl);
  if (response.status === 404) throw new HttpError(404, 'room_not_found');
  if (!response.ok) throw new HttpError(503, 'rooms_unavailable');
}

export async function invalidateRelayRoomUser(
  deps: AppDeps,
  roomId: string,
  userId: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  const response = await request(
    deps,
    `/internal/rooms/${encodeURIComponent(roomId)}/invalidate-user`,
    { userId },
    fetchImpl,
  );
  if (!response.ok) throw new HttpError(503, 'rooms_unavailable');
}

export async function revokeRelayDevice(deps: AppDeps, deviceId: string, fetchImpl: typeof fetch): Promise<void> {
  const response = await request(deps, `/internal/devices/${encodeURIComponent(deviceId)}/revoke`, {}, fetchImpl);
  if (!response.ok) throw new HttpError(503, 'rooms_unavailable');
}
