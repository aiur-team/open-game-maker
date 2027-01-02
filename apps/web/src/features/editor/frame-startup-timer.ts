import type { GameFrameState } from './frame';

/** Runs its callback after a silence. It stays armed when it has fired, so `refresh` starts it again until `clear`. */
export function startupTimer(isPaused: () => boolean) {
  let pending: { callback: () => void; timeout: number } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const refresh = () => {
    stop();
    if (!pending || isPaused()) return;
    const { callback, timeout } = pending;
    timer = setTimeout(callback, timeout);
  };
  return {
    refresh,
    arm(callback: () => void, timeout: number) {
      pending = { callback, timeout };
      refresh();
    },
    clear() {
      pending = undefined;
      stop();
    },
  };
}

/**
 * A frame says that its start failed: no news for a game that has drawn itself, or one that has said why before. Nor is
 * the silence after it.
 */
export const startGoesOn = (code: string, { firstFrame, bridgeState, errorCode }: Omit<GameFrameState, 'dropped'>) =>
  (code === 'frame-bootstrap' && (firstFrame === true || bridgeState === 'error')) ||
  (code === 'ready-timeout' && errorCode === 'frame-bootstrap');
