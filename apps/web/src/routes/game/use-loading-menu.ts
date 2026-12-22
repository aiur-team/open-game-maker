import { useEffect, useLayoutEffect, useState } from 'react';

import { useGameMenu } from '../../app/GameMenu';
import type { GameFrameController } from '../../features/editor/frame';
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
  frame,
}: {
  /** A game to play is on screen. */
  hosts: boolean;
  /** Its own pause menu is there. */
  running: boolean;
  frame?: Pick<GameFrameController, 'focusGame'>;
}) {
  const { open, setOpen, setHostsPlayMenu } = useGameMenu();
  const [page, setPage] = useState<LoadingMenuPage>('pause');
  // A page somebody has opened stays until he goes back, so nothing moves under his finger when the game is ready.
  const shown = hosts && open && (!running || page !== 'pause');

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

  return { shown, page, setPage };
}
