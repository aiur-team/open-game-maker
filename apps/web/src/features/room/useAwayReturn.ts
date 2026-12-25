import { useCallback, useEffect, useRef } from 'react';

import type { RoomRuntime } from './useRoomRuntime';

/**
 * A player who looks at his page again is back in the match without a Resume. The room says whom it counts as missing, so
 * this also works after a lost connection. His page only says that he is back: whether the match goes on is up to the room,
 * because somebody may have paused it. A menu that he had opened before he left stays open.
 */
export function useAwayReturn({
  room,
  isMenuOpen,
  isGone,
  onBack,
}: {
  room: Pick<RoomRuntime, 'snapshot'>;
  isMenuOpen(): boolean;
  isGone(): boolean;
  onBack(menuStays: boolean): void;
}): { leaving(): void } {
  const hadMenuOpen = useRef(false);
  const { matchAway, status, you } = room.snapshot ?? {};
  const missing = status === 'connected' && matchAway?.away.some(({ userId }) => userId === you?.userId) === true;
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    if (!missing) return;
    const look = () => {
      if (document.visibilityState === 'visible') back.current(hadMenuOpen.current);
    };
    look();
    document.addEventListener('visibilitychange', look);
    window.addEventListener('pageshow', look);
    return () => {
      document.removeEventListener('visibilitychange', look);
      window.removeEventListener('pageshow', look);
    };
  }, [missing]);
  const calls = useRef({ isMenuOpen, isGone });
  calls.current = { isMenuOpen, isGone };
  /** The page is being left. Leaving opens the menu too, and that one does not count. */
  const leaving = useCallback(() => {
    if (!calls.current.isGone()) hadMenuOpen.current = calls.current.isMenuOpen();
  }, []);
  return { leaving };
}
