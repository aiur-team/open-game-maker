import { createElement, type ComponentType, type RefObject } from 'react';
import type { AuthorityMode } from '@ogm/contracts/browser';

import { InviteRoomControl, JoinRoomControl, RoomMembersControl } from '../../features/room/RoomControls';
import type { CreatedRoom, PendingRoomInvite } from '../../features/room/InviteButton';
import type { RoomSession, RoomSessionSnapshot } from '../../features/room/session';
import { VersionControls } from './versions/VersionControls';

export type GameExtraProps = {
  gameId: string;
  branchId: string;
  buildId?: string;
  /** The game still loads, so its build is to come. */
  buildPending?: boolean;
  mode: 'play' | 'edit';
  canEdit?: boolean;
  canViewVersions?: boolean;
  authorityMode?: AuthorityMode;
  minPlayers?: number;
  pauseOnDisconnect?: boolean;
  onNavigate?: () => boolean | void | Promise<boolean | void>;
  onRoomCreated?: (room: CreatedRoom) => boolean | void | Promise<boolean | void>;
  pendingRoom?: RefObject<PendingRoomInvite | undefined>;
  identityScope?: string;
  onRoomLeave?: () => void | Promise<void>;
  roomSession?: RoomSession;
  roomSnapshot?: RoomSessionSnapshot;
};

export { frameRoomFacts, playsOn } from '../../features/room/game-room-request';

export type GameExtra = {
  id: string;
  placement: 'topbar' | 'hud' | 'overlay';
  Component: ComponentType<GameExtraProps>;
};

/** Additive seam owned by OGM-077 and OGM-078. */
export const gameExtras: GameExtra[] = [
  { id: 'room-join', placement: 'topbar', Component: JoinRoomControl },
  { id: 'room-invite', placement: 'topbar', Component: InviteRoomControl },
  { id: 'room-members', placement: 'topbar', Component: RoomMembersControl },
  { id: 'versions-nav', placement: 'topbar', Component: VersionControls },
];

export function GameExtras({ placement, ...props }: GameExtraProps & { placement: 'topbar' | 'hud' | 'overlay' }) {
  return gameExtraElements(placement, props);
}

export function gameExtraElements(placement: 'topbar' | 'hud' | 'overlay', props: GameExtraProps) {
  return gameExtras
    .filter((extra) => extra.placement === placement)
    .map(({ id, Component }) => createElement(Component, { key: id, ...props }));
}
