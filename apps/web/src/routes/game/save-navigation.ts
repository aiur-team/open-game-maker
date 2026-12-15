import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import type { CreatedRoom, PendingRoomInvite } from '../../features/room/InviteButton';
import { isRoomInviteHandoff, roomInviteDestination } from '../../features/room/invite-scope';

export function useCloseMenuAfterCheckpoint(
  checkpoint: () => Promise<boolean>,
  suppressMenuStart: RefObject<boolean>,
  menuOpen: RefObject<boolean>,
  setMenuOpen: (open: boolean) => void,
) {
  return useCallback(
    async (isCurrent?: () => boolean) => {
      if (!(await checkpoint()) || (isCurrent && !isCurrent())) return false;
      suppressMenuStart.current = menuOpen.current;
      setMenuOpen(false);
      return true;
    },
    [checkpoint, suppressMenuStart, menuOpen, setMenuOpen],
  );
}

/** Bind invite work to the verified principal and the route that started it. */
export function roomInviteIdentity(
  verified: boolean,
  principal: string,
  branch: string,
  build: string | undefined,
  room: string | undefined,
  location: { pathname: string; search: string; key: string },
  roomGrant?: { pin: { buildId: string } } | null,
): string | undefined {
  return verified
    ? JSON.stringify([
        principal,
        branch,
        roomGrant?.pin.buildId ?? build,
        room,
        location.pathname,
        location.search,
        location.key,
      ])
    : undefined;
}

/** Keep the created room available for another attempt if the checkpoint fails. */
export function useRoomInviteActivation(
  mode: 'play' | 'edit',
  closeMenu: (isCurrent?: () => boolean) => Promise<boolean>,
  activateRoom: (room: CreatedRoom, showLobby: boolean) => void,
  identityScope: string | undefined,
) {
  const pendingRoom = useRef<PendingRoomInvite | undefined>(undefined);
  const currentScope = useRef<object | undefined>(undefined);
  useLayoutEffect(() => {
    const token = identityScope ? {} : undefined;
    currentScope.current = token;
    if (!isRoomInviteHandoff(pendingRoom.current, identityScope)) pendingRoom.current = undefined;
    return () => {
      if (currentScope.current === token) currentScope.current = undefined;
    };
  }, [identityScope]);
  useLayoutEffect(
    () => () => {
      pendingRoom.current = undefined;
    },
    [],
  );
  const onRoomCreated = useCallback(
    async (created: CreatedRoom, inviteIsCurrent?: () => boolean) => {
      const token = currentScope.current;
      if (!token) return false;
      const isCurrent = () => currentScope.current === token && (inviteIsCurrent?.() ?? true);
      if (mode === 'play' && !(await closeMenu(isCurrent))) return false;
      if (!isCurrent()) return false;
      if (pendingRoom.current?.room === created)
        pendingRoom.current.handoff = roomInviteDestination(identityScope, created);
      activateRoom(created, mode === 'play');
      return true;
    },
    [activateRoom, closeMenu, identityScope, mode],
  );
  return { onRoomCreated, pendingRoom };
}
