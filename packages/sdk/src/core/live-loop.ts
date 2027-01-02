import { MAX_ONLINE_FRAME_MS, stepBudget } from './clock.js';

export const LIVE_LOOP_FAILURE_MS = 1_000;

export interface LiveLoop {
  start(): void;
  stop(): void;
}

export interface LiveLoopTarget {
  isOnline(): boolean;
  pace(): number;
  isPaused(): boolean;
  advance(ms: number, mayContinue?: () => boolean): number;
  /** `elapsedMs`: real time since the last frame, as long as `advance` was given before its pace. */
  render(elapsedMs: number): void;
  onFailed(message: string): void;
}

function failureMessage(error: unknown): string {
  try {
    return String(error).slice(0, 500);
  } catch {
    return 'runtime_failed';
  }
}

export function createLiveLoop(target: LiveLoopTarget, failAfterMs = LIVE_LOOP_FAILURE_MS): LiveLoop {
  let started = false;
  let stopped = false;
  let frameId: number | undefined;
  let lastFrameMs: number | undefined;
  let stepFailedSinceMs: number | undefined;
  let renderFailedSinceMs: number | undefined;

  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    if (frameId !== undefined && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frameId);
    frameId = undefined;
  };

  const recordFailure = (sinceMs: number | undefined, nowMs: number, error: unknown): number => {
    const firstMs = sinceMs === undefined || nowMs < sinceMs ? nowMs : sinceMs;
    if (!stopped && nowMs - firstMs >= failAfterMs) {
      stop();
      try {
        target.onFailed(failureMessage(error));
      } catch {
        // Reporting must not mask the frame error.
      }
    }
    return firstMs;
  };

  const frame = (nowMs: number): void => {
    frameId = undefined;
    if (stopped) return;
    try {
      if (lastFrameMs === undefined) lastFrameMs = nowMs;
      const online = target.isOnline();
      const elapsed = Math.min(online ? MAX_ONLINE_FRAME_MS : 50, Math.max(0, nowMs - lastFrameMs));
      lastFrameMs = nowMs;
      try {
        const steps = target.advance(elapsed * target.pace(), online ? stepBudget(elapsed) : undefined);
        // Zero-step frames happen at high refresh rates; only a real step or pause clears a step streak.
        if (steps > 0 || target.isPaused()) stepFailedSinceMs = undefined;
      } catch (error) {
        stepFailedSinceMs = recordFailure(stepFailedSinceMs, nowMs, error);
        throw error;
      }
      if (stopped) return;
      try {
        target.render(elapsed);
        renderFailedSinceMs = undefined;
      } catch (error) {
        renderFailedSinceMs = recordFailure(renderFailedSinceMs, nowMs, error);
        throw error;
      }
    } finally {
      if (!stopped && typeof requestAnimationFrame === 'function') frameId = requestAnimationFrame(frame);
    }
  };

  return {
    start(): void {
      if (started || stopped || typeof requestAnimationFrame !== 'function') return;
      started = true;
      frameId = requestAnimationFrame(frame);
    },
    stop,
  };
}
