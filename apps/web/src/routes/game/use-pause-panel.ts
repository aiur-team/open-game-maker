import { useLayoutEffect, useRef } from 'react';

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
