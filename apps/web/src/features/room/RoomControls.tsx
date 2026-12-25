import type { RefObject } from 'react';
import { api } from '../../lib/api/client';
import type { AuthorityMode } from '@ogm/contracts/browser';
import { pushToast } from '../../lib/notify/slice';
import { InviteButton, type CreatedRoom, type PendingRoomInvite } from './InviteButton';
import { RoomBadge } from './RoomBadge';
import type { RoomSession, RoomSessionSnapshot } from './session';

type RoomControlProps = {
  branchId: string;
  buildId?: string;
  gameId: string;
  mode?: 'edit' | 'play';
  authorityMode?: AuthorityMode;
  minPlayers?: number;
  onRoomCreated?: (room: CreatedRoom) => boolean | void | Promise<boolean | void>;
  pendingRoom?: RefObject<PendingRoomInvite | undefined>;
  identityScope?: string;
  onRoomLeave?: () => void | Promise<void>;
  roomSession?: RoomSession;
  roomSnapshot?: RoomSessionSnapshot;
};

export function InviteRoomControl({
  branchId,
  buildId,
  gameId,
  mode,
  authorityMode,
  minPlayers,
  onRoomCreated,
  pendingRoom,
  identityScope,
  roomSession,
  roomSnapshot,
}: RoomControlProps) {
  if (buildId === undefined) return null;
  const activeRoomId = roomSnapshot?.status === 'connected' ? roomSession?.roomId : undefined;
  if (activeRoomId && roomSnapshot?.role === 'peer') return null;
  return (
    <InviteButton
      branchId={branchId}
      buildId={buildId}
      gameId={gameId}
      authorityMode={authorityMode}
      minPlayers={minPlayers}
      maxPlayers={roomSnapshot?.maxPlayers}
      onRoomCreated={onRoomCreated}
      pendingRoom={pendingRoom}
      identityScope={identityScope}
      roomId={activeRoomId}
      initialPhase={mode === 'edit' ? 'editing' : 'playing'}
    />
  );
}

export function RoomMembersControl({ onRoomLeave, roomSession, roomSnapshot }: RoomControlProps) {
  if (roomSession === undefined || roomSnapshot?.status !== 'connected') return null;
  const owner = roomSnapshot.you !== undefined && roomSnapshot.you.userId === roomSnapshot.ownerId;
  return (
    <RoomBadge
      members={roomSnapshot.members}
      owner={owner}
      onEnd={() => void onRoomLeave?.()}
      onKick={(userId) => {
        roomSession.send({ t: 'kick', userId });
        void api(`/rooms/${encodeURIComponent(roomSession.roomId)}/revoke`, {
          method: 'POST',
          json: { userId },
        }).catch(() => pushToast('Could not remove player'));
      }}
    />
  );
}
