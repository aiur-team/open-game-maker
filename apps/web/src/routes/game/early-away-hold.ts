import { useLayoutEffect, useRef } from 'react';

import type { GameFrameController } from '../../features/editor/frame';
import { storageKey, writeAway } from './away-storage';

/** Track a background transition before the asynchronous game frame is mounted. */
export function useEarlyAwayHold(
  active: boolean,
  gameId: string,
  hold: { current: boolean },
  openMenu: () => void,
  playerId?: string,
  /** The frame `useAwayPause` follows; it handles a player who leaves from the game's title or menus. */
  frame?: GameFrameController,
): void {
  const key = storageKey(gameId, playerId);
  const openRef = useRef(openMenu);
  openRef.current = openMenu;
  useLayoutEffect(() => {
    if (!active) return;
    const onVisibility = () => {
      if (document.visibilityState !== 'hidden' || frame?.state().inPlay === false) return;
      hold.current = true;
      openRef.current();
    };
    const onPageHide = () => {
      if (frame?.state().inPlay === false) return;
      hold.current = true;
      openRef.current();
      if (!gameId) return;
      try {
        if (sessionStorage.getItem(key) === null) writeAway(key, { buildId: '' });
      } catch {
        // Storage is optional; the in-memory hold still applies.
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    onVisibility();
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [active, frame, gameId, hold, key]);
}
