import { useEffect } from 'react';

import type { GameFrameController } from '../../features/editor/frame';
import { openModals } from '../../lib/input/focus-dom';

/* No browser says when the focus falls back to the page because the button that had it went away. */
const CHECK_MS = 100;
/** What can lie over a running game: a menu, a sheet, the chat or a name entry, and a room that waits for its players. */
const COVERS = '[role$="dialog"], dialog[open], .room-entry, .room-phase-screen';
/** The app itself puts the focus there when a menu or a window over the game closes, also after Restart. */
const CLOSED_MENU = '[aria-controls="studio-menu-panel"][aria-expanded="false"]';

/**
 * A game that runs in front of the player has the keyboard, so its keys work without a click into it first (#3978). It
 * takes the keyboard from nothing that uses it, and on a touchscreen nothing moves at all.
 */
export function usePlayKeyboard(frame: Pick<GameFrameController, 'focusGame'> | undefined, plays: boolean): void {
  useEffect(() => {
    if (!frame || !plays || globalThis.matchMedia?.('(pointer: coarse)').matches) return;
    let wasCovered = false;
    const give = (starts = false) => {
      const { activeElement: active, body, hidden } = document;
      const free = !active || active === body || ((starts || wasCovered) && active.matches(CLOSED_MENU));
      wasCovered = openModals(COVERS).length > 0;
      if (free && !hidden && !wasCovered) frame.focusGame?.();
    };
    give(true);
    const check = setInterval(give, CHECK_MS);
    return () => clearInterval(check);
  }, [frame, plays]);
}
