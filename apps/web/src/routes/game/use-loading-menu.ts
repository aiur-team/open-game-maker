import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { useGameMenu } from '../../app/GameMenu';
import type { GameFrameController } from '../../features/editor/frame';
import type { RoomSessionSnapshot } from '../../features/room/session';
import { isTyping, openModals } from '../../lib/input/focus-dom';

export type LoadingMenuPage = 'pause' | 'more' | 'a11y' | 'bug';

/**
 * Over a game, the Menu button and Escape open the pause menu from the first moment (Kevin, 2026-12-22: "this is the menu
 * i expect on esc or menu button click"). `PlatformHud` is the running game's menu; until it is there, `LoadingMenu`
 * shows.
 */
export function useLoadingMenu({
  hosts,
  running,
  room,
  frame,
}: {
  /** A game to play is on screen. */
  hosts: boolean;
  /** Its own pause menu is there. */
  running: boolean;
  room?: Pick<RoomSessionSnapshot, 'matchPause' | 'matchAway'>;
  frame?: Pick<GameFrameController, 'focusGame'>;
}) {
  const { open, askedPage, setOpen, setHostsPlayMenu } = useGameMenu();
  const [page, setPage] = useState<LoadingMenuPage>('pause');
  // A menu that was open before the game ran stays, so nothing moves under a finger when the game is ready. Its next
  // root or More page is the running game's own, which has all the rows.
  const [kept, setKept] = useState(false);
  const [runningPage, setRunningPage] = useState<'more'>();
  // While the match waits for somebody, only the running game's menu counts down and asks for a vote.
  const handsOver = page === 'pause' && (room?.matchPause !== undefined || room?.matchAway !== undefined);
  const shown = hosts && open && (!running || (kept && !handsOver));
  useEffect(() => {
    if (!open || (running && handsOver)) setKept(false);
    else if (!running) setKept(true);
    if (!open) setRunningPage(undefined);
  }, [open, running, handsOver]);
  useLayoutEffect(() => {
    if (open) setRunningPage(askedPage);
  }, [open, askedPage]);
  const turnTo = (next: LoadingMenuPage) => {
    if (!running || (next !== 'pause' && next !== 'more')) return setPage(next);
    setRunningPage(next === 'more' ? next : undefined);
    setKept(false);
  };

  // As `usePausePanel` does for the running game's own menu: who closes it goes on with the keys.
  const wasShown = useRef(false);
  useLayoutEffect(() => {
    if (wasShown.current && !open && running) frame?.focusGame?.();
    wasShown.current = shown;
  }, [frame, open, running, shown]);

  useLayoutEffect(() => {
    setHostsPlayMenu(hosts);
    return () => setHostsPlayMenu(false);
  }, [hosts, setHostsPlayMenu]);

  useEffect(() => {
    if (!shown) setPage('pause');
  }, [shown]);

  const escapeOpens = hosts && !running && !open;
  useEffect(() => {
    if (!escapeOpens) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat || event.defaultPrevented) return;
      // B on a controller is an Escape too, and opens nothing over a game.
      if ('ogmGamepad' in event) return;
      if (isTyping(event) || openModals().length > 0) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [escapeOpens, setOpen]);

  // A closed menu leaves the keyboard on the Menu button, where Space would open it again instead of reaching the game.
  const plays = hosts && running && !open;
  useEffect(() => {
    if (plays && document.activeElement?.closest('.studio-menu-control')) frame?.focusGame?.();
  }, [plays, frame]);

  return { shown, page, setPage: turnTo, runningPage };
}
