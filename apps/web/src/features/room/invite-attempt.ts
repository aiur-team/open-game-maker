import type { RefObject } from 'react';
import { PROTOCOL_VERSION, type AuthorityMode, type RoomPin } from '@ogm/contracts/browser';
import { api } from '../../lib/api/client';
import { createRoom } from './create-room';

export type CreatedRoom = { roomId: string; grant: string; pin: RoomPin; roomsUrl: string };
export type RoomInvite = { url: string; code: string };
export type PendingRoomInvite = { scope: string; room: CreatedRoom; invitation?: RoomInvite; handoff?: string };
export type RoomCreated = (room: CreatedRoom, isCurrent?: () => boolean) => boolean | void | Promise<boolean | void>;

type InviteAttempt = {
  gameId: string;
  branchId: string;
  buildId: string;
  maxPlayers: number;
  minPlayers?: number;
  pauseOnDisconnect?: boolean;
  authorityMode?: AuthorityMode;
  initialPhase: 'editing' | 'playing';
  roomId?: string;
  scope: string;
  pending: RefObject<PendingRoomInvite | undefined>;
  isCurrent: () => boolean;
  onRoomCreated?: RoomCreated;
};

function requestRoom({
  gameId,
  branchId,
  buildId,
  maxPlayers,
  minPlayers,
  pauseOnDisconnect,
  authorityMode,
  initialPhase,
}: InviteAttempt) {
  return createRoom(gameId, {
    branchId,
    buildId,
    maxPlayers,
    minPlayers,
    protocol: PROTOCOL_VERSION,
    initialPhase,
    ...(pauseOnDisconnect === undefined ? {} : { pauseOnDisconnect }),
    ...(authorityMode ? { mode: authorityMode } : {}),
  });
}

/** Discard responses from an old account or route before retaining, activating or exposing them. */
export async function prepareRoomInvite(options: InviteAttempt): Promise<RoomInvite | undefined> {
  const { scope, pending, roomId, isCurrent, onRoomCreated } = options;
  const existing = pending.current?.scope === scope ? pending.current : undefined;
  const created = roomId === undefined ? (existing?.room ?? (await requestRoom(options))) : undefined;
  if (!isCurrent()) return undefined;
  if (created && !existing) pending.current = { scope, room: created };
  const id = created?.roomId ?? roomId!;
  const invitation =
    (created && existing?.invitation) ||
    (await api<RoomInvite>(`/rooms/${encodeURIComponent(id)}/invites?link=short`, { method: 'POST', json: {} }));
  if (!isCurrent()) return undefined;
  if (created && pending.current?.room === created) pending.current.invitation = invitation;
  if (created && (await onRoomCreated?.(created, isCurrent)) === false) return undefined;
  if (!isCurrent()) return undefined;
  if (created && pending.current?.room === created && !pending.current.handoff) pending.current = undefined;
  return invitation;
}
