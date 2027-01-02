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
 * takes the keyboard from nothing that uses it. On a touchscreen nothing moves until a key is pressed on the page: that
 * key shows there is a keyboard, and already counts in the game (#5315).
 */
export function usePlayKeyboard(
  frame: Pick<GameFrameController, 'focusGame' | 'passKey'> | undefined,
  plays: boolean,
): void {
  useEffect(() => {
    if (!frame || !plays) return;
    if (globalThis.matchMedia?.('(pointer: coarse)').matches) return passFirstKey(frame);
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

/** Escape opens the page's own menu, Tab goes through the page, and F5 and its like are the browser's. */
const PAGE_KEYS = /^(Escape|Tab|F\d+)$/u;

function passFirstKey(frame: Pick<GameFrameController, 'passKey'>): () => void {
  let passed: KeyboardEvent | undefined;
  const onKey = (event: KeyboardEvent) => {
    if (!event.isTrusted) return;
    if (event.type === 'keyup') {
      if (event.code !== passed?.code) return;
      passed = undefined;
    } else {
      const { activeElement: active, body } = document;
      if (active && active !== body) return;
      if (event.repeat || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
      if (PAGE_KEYS.test(event.code) || openModals(COVERS).length > 0) return;
      passed = event;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    frame.passKey?.(event);
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  return () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    /* The play screen ends with the key still down. */
    if (passed) frame.passKey?.(new KeyboardEvent('keyup', passed));
  };
}
