import { FRAME_BUCKET_LIMITS_MS, type FrameStats } from '@ogm/contracts/browser';

/** The bucket a frame of `ms` falls in: the first limit it does not pass, or the last bucket. */
export function frameBucket(ms: number): number {
  let index = 0;
  while (index < FRAME_BUCKET_LIMITS_MS.length && ms > FRAME_BUCKET_LIMITS_MS[index]!) index += 1;
  return index;
}

/** Coarse device kind. iPadOS reports a Mac user agent, so a "Mac" with a touch screen is an iPad. */
export function frameDeviceKind(userAgent: string, maxTouchPoints: number): FrameStats['deviceKind'] {
  if (/iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return 'ipad';
  if (/iPhone|iPod/.test(userAgent)) return 'iphone';
  if (/Android/.test(userAgent)) return 'android';
  return 'computer';
}

export type FrameTimer = {
  /** The frames counted since the last take, then starts over; `undefined` when none were drawn. */
  take(): Pick<FrameStats, 'buckets' | 'worstMs'> | undefined;
  /** Stops timing while the game is paused (or in the menu); `false` starts again. */
  setPaused(paused: boolean): void;
  stop(): void;
};

/**
 * Times the host page's animation frames. The game frame shares the page's display refresh, and on iPadOS and iOS
 * (WebKit keeps iframes on the page's thread) a slow game frame delays the page's frame too.
 * ponytail: with Chromium site isolation a cross-site game runs in its own process, so there this sees only display
 * and GPU stalls, not a slow game script; time frames inside the game frame if those matter there.
 */
export function startFrameTimer(): FrameTimer {
  const counts = new Uint32Array(FRAME_BUCKET_LIMITS_MS.length + 1);
  // [last frame time, worst gap]: a typed array, because a double kept in a closure variable is boxed on every store.
  const times = new Float64Array([-1, 0]);
  let handle = 0;
  let paused = false;
  let stopped = false;
  // The hot path: at most five compares and stores into fixed typed arrays, no allocation.
  const tick = (now: number) => {
    const last = times[0]!;
    if (last >= 0) {
      const ms = now - last;
      counts[frameBucket(ms)]! += 1;
      if (ms > times[1]!) times[1] = ms;
    }
    times[0] = now;
    handle = requestAnimationFrame(tick);
  };
  // No frames are timed while paused or hidden, and the gap until play shows again is not a frame.
  const update = () => {
    cancelAnimationFrame(handle);
    handle = 0;
    times[0] = -1;
    if (!stopped && !paused && document.visibilityState !== 'hidden') handle = requestAnimationFrame(tick);
  };
  document.addEventListener('visibilitychange', update);
  update();
  return {
    setPaused(next) {
      if (next === paused) return;
      paused = next;
      update();
    },
    take() {
      if (counts.every((value) => value === 0)) return undefined;
      const frames = { buckets: Array.from(counts), worstMs: Math.round(times[1]!) };
      counts.fill(0);
      times[1] = 0;
      return frames;
    },
    stop() {
      stopped = true;
      update();
      document.removeEventListener('visibilitychange', update);
    },
  };
}
