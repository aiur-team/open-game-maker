/*
 * How long a game frame may report no load progress before the app gives up on it, before and after `load.done`. A
 * frame's main thread can be blocked for a long time compiling wasm or unpacking (a large imported game: 10.3 s on an
 * iPad, 39.7 s on a slow line at 6x CPU), and with site isolation the app's timers keep running meanwhile, so these
 * leave room.
 */
export const LOAD_SILENCE_MS = 60_000;
export const FIRST_FRAME_SILENCE_MS = 120_000;

/**
 * Calls `onStall` when a game's loading reports no progress for its limit while the page is shown and online; it stops
 * there unless `onStall` returns false, which asks to look again after another window. Only `progress()` counts: room
 * traffic and other signs of life do not, so a load stuck behind them is still caught. `limit()` gives the current
 * window, or `undefined` once loading is over (the watchdog then stops for good). The game frame returns false while a
 * stall guessed from silence, a text prompt or a startup save restore (each with its own limit) has the screen.
 * ponytail: hidden or offline time restarts the full window on return rather than resuming it, so it never fires early.
 */
export function loadWatchdog(onStall: () => boolean, limit: () => number | undefined) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const restart = () => {
    clearTimeout(timer);
    timer = undefined;
    const ms = limit();
    if (ms === undefined) return stop();
    if (stopped || document.visibilityState !== 'visible' || !navigator.onLine) return;
    timer = setTimeout(() => (onStall() ? stop() : restart()), ms);
  };
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', restart);
    window.removeEventListener('online', restart);
    window.removeEventListener('offline', restart);
  };
  document.addEventListener('visibilitychange', restart);
  window.addEventListener('online', restart);
  window.addEventListener('offline', restart);
  restart();
  return { progress: restart, stop };
}
