import { useEffect, useLayoutEffect, useRef } from 'react';

import type { GameFrameController } from '../../features/editor/frame';

/**
 * Tells the studio menu whether the pause panel is up. When it closes, the game gets the keyboard: the player goes on
 * without a click, and the next Escape reaches the game (#3774).
 */
export function usePausePanel(
  visible: boolean,
  frame: Pick<GameFrameController, 'focusGame'>,
  setVisible?: (visible: boolean) => void,
): void {
  const wasVisible = useRef(false);
  useLayoutEffect(() => {
    if (wasVisible.current && !visible) frame.focusGame?.();
    wasVisible.current = visible;
    if (!visible) return;
    setVisible?.(true);
    return () => setVisible?.(false);
  }, [frame, setVisible, visible]);
}

const pausedHudOwners = new WeakMap<GameFrameController, symbol>();

/** Holds the game still while `paused`. */
export function usePausedFrame(frame: GameFrameController, paused: boolean): void {
  useEffect(() => {
    if (!paused) return;
    const owner = Symbol();
    pausedHudOwners.set(frame, owner);
    frame.pause();
    return () => {
      // A remount can claim the same paused frame before the outgoing HUD releases it.
      queueMicrotask(() => {
        if (pausedHudOwners.get(frame) !== owner) return;
        pausedHudOwners.delete(frame);
        frame.resume();
        // Only now can the host's own pointer take the keyboard, in a game that has one.
        if (document.activeElement?.localName === 'iframe') frame.focusGame?.();
      });
    };
  }, [frame, paused]);
}
