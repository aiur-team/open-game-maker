import { useCallback, useEffect, useRef, type RefObject } from 'react';

/**
 * A game asks for the pause menu while it plays. One that asks as its test in the editor ends, or later, gets none: the
 * menu would lie over the editor (#5341). Such a game may stand still until the menu closes, so the next play tells it
 * to go on.
 */
export function usePauseRequest({
  plays,
  menuOpen,
  roomPaused,
  openMenu,
  resume,
}: {
  plays: boolean;
  menuOpen: RefObject<boolean>;
  roomPaused: RefObject<boolean>;
  openMenu: (open: boolean, page?: 'more') => void;
  resume: () => void;
}) {
  const playsRef = useRef(plays);
  playsRef.current = plays;
  const waits = useRef(false);
  const resumeRef = useRef(resume);
  resumeRef.current = resume;
  useEffect(() => {
    if (!plays || !waits.current) return;
    waits.current = false;
    resumeRef.current();
  }, [plays]);
  return useCallback(
    (page?: 'more') => {
      if (menuOpen.current || roomPaused.current) return;
      if (!playsRef.current) {
        waits.current = true;
        return;
      }
      menuOpen.current = true;
      openMenu(true, page);
    },
    [menuOpen, roomPaused, openMenu],
  );
}
