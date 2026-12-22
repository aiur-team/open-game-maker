import { useEffect } from 'react';

import type { RoomRuntime } from './useRoomRuntime';

/**
 * Whether this page waits for a match to end (#3875). There is no match that its player could pause meanwhile, and the
 * pause menu, in which he may have left his own match, would cover what he waits for.
 */
export function useMatchWait(snapshot: RoomRuntime['snapshot'], setMenuOpen: (open: boolean) => void): boolean {
  const waits = snapshot?.status === 'waiting';
  useEffect(() => {
    if (waits) setMenuOpen(false);
  }, [setMenuOpen, waits]);
  return waits;
}
