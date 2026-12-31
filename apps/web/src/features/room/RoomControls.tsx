import type { RefObject } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api/client';
import type { AuthorityMode } from '@ogm/contracts/browser';
import { pushToast } from '../../lib/notify/slice';
import { MENU_LOOKS, MenuRow } from '../game-menu/family/MenuRow';
import { InviteButton, type CreatedRoom, type PendingRoomInvite } from './InviteButton';
import { RoomBadge } from './RoomBadge';
import type { RoomSession, RoomSessionSnapshot } from './session';

type RoomControlProps = {
  branchId: string;
  buildId?: string;
  buildPending?: boolean;
  gameId: string;
  mode?: 'edit' | 'play';
  authorityMode?: AuthorityMode;
  minPlayers?: number;
  pauseOnDisconnect?: boolean;
  onRoomCreated?: (room: CreatedRoom) => boolean | void | Promise<boolean | void>;
  pendingRoom?: RefObject<PendingRoomInvite | undefined>;
  identityScope?: string;
  onNavigate?: () => boolean | void | Promise<boolean | void>;
  onRoomLeave?: () => void | Promise<void>;
  roomSession?: RoomSession;
  roomSnapshot?: RoomSessionSnapshot;
};

/** Opens the page for a room's code. Somebody in a room, or in the editor, has nothing to join. */
export function JoinRoomControl({ mode, onNavigate }: RoomControlProps) {
  const navigate = useNavigate();
  const [search] = useSearchParams();
  if (mode !== 'play' || search.get('room')?.trim()) return null;
  const join = async () => {
    if ((await onNavigate?.()) !== false) void navigate('/join');
  };
  return <MenuRow {...MENU_LOOKS.join} className="room-join" label="Join" onClick={() => void join()} />;
}

export function InviteRoomControl({
  branchId,
  buildId,
  buildPending,
  gameId,
  mode,
  authorityMode,
  minPlayers,
  pauseOnDisconnect,
  onRoomCreated,
  pendingRoom,
  identityScope,
  roomSession,
  roomSnapshot,
}: RoomControlProps) {
  // Its row keeps its place, so nothing below it moves when the build arrives.
  if (buildId === undefined)
    return buildPending ? (
      <span className="room-invite-control">
        <MenuRow {...MENU_LOOKS.invite} label="Invite" disabled />
      </span>
    ) : null;
  const activeRoomId = roomSnapshot?.status === 'connected' ? roomSession?.roomId : undefined;
  if (activeRoomId && roomSnapshot?.role === 'peer') return null;
  return (
    <InviteButton
      branchId={branchId}
      buildId={buildId}
      gameId={gameId}
      authorityMode={authorityMode}
      minPlayers={minPlayers}
      pauseOnDisconnect={pauseOnDisconnect}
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
