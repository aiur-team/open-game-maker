import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

import type { GameFrameState } from '../../features/editor/frame';

/** How long the screen waits before it starts a game again by itself, try by try. */
const WAITS_MS = {
  /** A file of the start did not come. It is told at once, so the connection may still be away for some seconds. */
  lost: [1_000, 2_000, 3_000, 5_000, 8_000],
  /** The start went silent, which took a minute to notice. */
  silent: [0],
};
const SILENT = new Set(['ready-timeout', 'first-frame-stalled', 'load-stalled', 'load-no-progress']);
const kindOf = (code = '') => (code === 'frame-bootstrap' ? 'lost' : SILENT.has(code) ? 'silent' : undefined);

export const initialFrameState: GameFrameState = { bridgeState: 'connecting', dropped: 0 };

/**
 * Starts a game again that did not start, while the device is online. Until the next start the screen sees a game that
 * is still loading, so its picture and music stay. A start that somebody asked for gets all its tries again.
 */
export function useAutoRestart(
  state: GameFrameState,
  gameId: string,
  attempt: number,
  setAttempt: Dispatch<SetStateAction<number>>,
) {
  const start = `${gameId} ${attempt}`;
  const [tries, setTries] = useState({ start, lost: 0, silent: 0, total: 0 });
  const { lost, silent } = tries.start === start ? tries : { lost: 0, silent: 0 };
  const kind = state.bridgeState === 'error' ? kindOf(state.errorCode) : undefined;
  const wait = kind && WAITS_MS[kind][{ lost, silent }[kind]];
  useEffect(() => {
    if (!kind || wait === undefined) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      if (!navigator.onLine) return;
      timer = setTimeout(() => {
        const used = { lost, silent };
        used[kind] += 1;
        setTries(({ total }) => ({ start: `${gameId} ${attempt + 1}`, ...used, total: total + 1 }));
        setAttempt(attempt + 1);
      }, wait);
    };
    arm();
    window.addEventListener('online', arm);
    window.addEventListener('offline', arm);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', arm);
      window.removeEventListener('offline', arm);
    };
  }, [kind, wait, lost, silent, gameId, attempt, setAttempt]);
  return { frameState: wait === undefined ? state : initialFrameState, restarts: tries.total };
}
