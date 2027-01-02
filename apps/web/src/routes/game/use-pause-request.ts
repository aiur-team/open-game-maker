import { useCallback, useRef, type RefObject } from 'react';

/**
 * A game asks for the pause menu while it plays. One that asks as its test in the editor ends, or later, gets none: the
 * menu would lie over the editor (#5341).
 */
export function usePauseRequest(
  plays: boolean,
  menuOpen: RefObject<boolean>,
  roomPaused: RefObject<boolean>,
  openMenu: (open: boolean, page?: 'more') => void,
) {
  const playsRef = useRef(plays);
  playsRef.current = plays;
  return useCallback(
    (page?: 'more') => {
      if (!playsRef.current || menuOpen.current || roomPaused.current) return;
      menuOpen.current = true;
      openMenu(true, page);
    },
    [menuOpen, roomPaused, openMenu],
  );
}
