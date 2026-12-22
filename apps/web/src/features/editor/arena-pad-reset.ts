import { useEffect, type RefObject } from 'react';

import { onFrame } from '../../lib/input/gamepad';

/** While `enabled`, holding Back and Start together for a second calls `reset`. They must have been let go first. */
export function usePadReset(enabled: boolean, reset: RefObject<() => void>) {
  useEffect(() => {
    if (!enabled) return;
    const armed = new Set<number>();
    const heldSince = new Map<number, number>();
    return onFrame(({ index, buttons, t, captured }) => {
      if (captured) {
        armed.delete(index);
        heldSince.delete(index);
        return;
      }
      if (!buttons[8]?.pressed || !buttons[9]?.pressed) {
        armed.add(index);
        heldSince.delete(index);
        return;
      }
      if (!armed.has(index)) return;
      const start = heldSince.get(index);
      if (start === undefined) heldSince.set(index, t);
      else if (t - start >= 1_000) {
        armed.delete(index);
        heldSince.delete(index);
        reset.current();
      }
    });
  }, [enabled, reset]);
}
