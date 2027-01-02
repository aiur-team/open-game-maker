import { useEffect, useMemo, useRef } from 'react';

import type { GameFrameController } from '../../features/editor/frame';
import { comeBackOf } from './come-back';

/** This soon after play goes on, a game's own request for the pause menu means the return the player just ended. */
const ASKED_LATE_MS = 1_000;

type Options = {
  frame: GameFrameController | undefined;
  shown: boolean;
  menuOpen?: boolean;
  releaseHold?(): void;
  mayResume?(): boolean;
};

/**
 * The pause menu that a reload opens over a run (#5229). A game that names its run may ask for that menu itself when it
 * gets the run back. `shown`: the game runs and the player sees it; a Resume before that counts from then on.
 */
export function useReturnMenu(options: Options) {
  const { shown } = options;
  const game = useRef(options);
  game.current = options;
  const state = useRef<'open' | number | undefined>(undefined);
  useEffect(() => {
    if (!shown) return;
    if (typeof state.current === 'number') state.current = performance.now();
    // The game left the screen: the next one, or the same one opened anew, asks for itself.
    return () => {
      if (typeof state.current === 'number') state.current = undefined;
    };
  }, [shown]);
  return useMemo(
    () => ({
      opened() {
        state.current = 'open';
      },
      /** Any pause menu closed. Before the game shows, nothing else lets go of the pause that this one began. */
      closed() {
        const ours = state.current === 'open';
        state.current = ours ? performance.now() : undefined;
        game.current.releaseHold?.();
        if (ours && !game.current.shown && game.current.mayResume?.() !== false) game.current.frame?.resume();
      },
      /** Whether a game's request repeats the menu the player just closed. The game then goes on at once. */
      repeats() {
        const { frame: asking, shown: running, menuOpen } = game.current;
        const manifest = asking?.state().manifest;
        if (!asking || menuOpen || typeof state.current !== 'number' || (manifest && !comeBackOf(manifest)))
          return false;
        if (running && performance.now() - state.current > ASKED_LATE_MS) return false;
        state.current = undefined; // Only once: the next request is a new pause.
        asking.menuResume?.();
        return true;
      },
    }),
    [],
  );
}
