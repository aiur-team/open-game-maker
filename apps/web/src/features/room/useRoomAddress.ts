import { useCallback } from 'react';
import type { SetURLSearchParams } from 'react-router';

import { clearRoomGrant, storeRoomGrant } from '../../routes/join/grant-store';

/** Puts a room into the page's address, and takes it out again. */
export function useRoomAddress(setSearchParams: SetURLSearchParams) {
  const activateRoom = useCallback(
    (created: Parameters<typeof storeRoomGrant>[0], showLobby = false) => {
      storeRoomGrant(created);
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.set('v', created.pin.branchId);
          next.set('room', created.roomId);
          return next;
        },
        { replace: true, ...(showLobby ? { state: { joinedRoom: created.roomId } } : {}) },
      );
    },
    [setSearchParams],
  );
  const cancelRoom = useCallback(() => {
    clearRoomGrant();
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete('room');
        return next;
      },
      { replace: true },
    );
  }, [setSearchParams]);
  return { activateRoom, cancelRoom };
}
