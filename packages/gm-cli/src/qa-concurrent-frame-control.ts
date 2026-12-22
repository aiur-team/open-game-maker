export type FrameSample = {
  frames: number;
  elapsedMs: number;
  startedAtMs: number;
  endedAtMs: number;
  visibilityStart: string;
  visibilityEnd: string;
};

export type CanvasFrameSample = FrameSample & { geometryChanges: number | null };
export type FrameObservation<T> = { state: 'complete'; sample: T } | { state: 'timeout' | 'error' };

function safeFrameSample(sample: FrameSample): FrameSample {
  const number = (value: unknown): number => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('invalid frame sample');
    return value;
  };
  const visibility = (value: unknown): string => (value === 'visible' || value === 'hidden' ? value : 'unknown');
  return {
    frames: number(sample.frames),
    elapsedMs: number(sample.elapsedMs),
    startedAtMs: number(sample.startedAtMs),
    endedAtMs: number(sample.endedAtMs),
    visibilityStart: visibility(sample.visibilityStart),
    visibilityEnd: visibility(sample.visibilityEnd),
  };
}

/** These functions execute in the respective browser frames, not in Node. */
export function sampleNeutralFrames(): Promise<FrameSample> {
  return new Promise((resolve) => {
    const start = performance.now();
    const startedAtMs = Date.now();
    const visibilityStart = document.visibilityState;
    let frames = 0;
    let active = true;
    const tick = () => {
      frames++;
      if (active) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    setTimeout(() => {
      active = false;
      resolve({
        frames,
        elapsedMs: performance.now() - start,
        startedAtMs,
        endedAtMs: Date.now(),
        visibilityStart,
        visibilityEnd: document.visibilityState,
      });
    }, 3000);
  });
}

export function sampleCanvasFrames(node: SVGElement | HTMLElement): Promise<CanvasFrameSample> {
  return new Promise((resolve) => {
    const start = performance.now();
    const startedAtMs = Date.now();
    const visibilityStart = document.visibilityState;
    let frames = 0;
    let changes = 0;
    let previous = '';
    let active = true;
    const tick = () => {
      const r = node.getBoundingClientRect();
      const rect = [r.x, r.y, r.width, r.height].join(',');
      if (frames && rect !== previous) changes++;
      previous = rect;
      frames++;
      if (active) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    setTimeout(() => {
      active = false;
      resolve({
        frames,
        elapsedMs: performance.now() - start,
        startedAtMs,
        endedAtMs: Date.now(),
        geometryChanges: frames >= 2 ? changes : null,
        visibilityStart,
        visibilityEnd: document.visibilityState,
      });
    }, 3000);
  });
}

/** Observe independently so a stalled game frame does not discard the neutral result. */
export async function measureConcurrentFrames(
  neutral: () => Promise<FrameSample>,
  game: () => Promise<CanvasFrameSample>,
  timeoutMs = 10_000,
): Promise<{ neutral: FrameObservation<FrameSample>; game: FrameObservation<CanvasFrameSample> }> {
  const observe = async <T>(measure: () => Promise<T>): Promise<FrameObservation<T>> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        Promise.resolve()
          .then(measure)
          .then((sample): FrameObservation<T> => ({ state: 'complete', sample }))
          .catch((): FrameObservation<T> => ({ state: 'error' })),
        new Promise<FrameObservation<T>>((resolve) => {
          timer = setTimeout(() => resolve({ state: 'timeout' }), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  const [neutralResult, gameResult] = await Promise.all([
    observe(async () => safeFrameSample(await neutral())),
    observe(async () => {
      const sample = await game();
      const geometryChanges = sample.geometryChanges;
      if (
        geometryChanges !== null &&
        (typeof geometryChanges !== 'number' || !Number.isFinite(geometryChanges) || geometryChanges < 0)
      )
        throw new Error('invalid frame sample');
      return { ...safeFrameSample(sample), geometryChanges };
    }),
  ]);
  return { neutral: neutralResult, game: gameResult };
}
import { boundedResume } from './qa-resume-check.js';

/** Use a separate capture slot and browser scope so the control cannot charge the game's memory limit. */
export async function measureScopedConcurrentFrames(
  verify: Pick<typeof import('@ogm/gm-verify'), 'acquireSlot' | 'launch' | 'launchWebkit'>,
  options: {
    runtimeDir?: string;
    device: 'iphone' | 'android';
    software: boolean;
    dnsArgs?: string[];
    singleBrowser?: boolean;
  },
  game: () => Promise<CanvasFrameSample>,
): Promise<Awaited<ReturnType<typeof measureConcurrentFrames>> | { state: 'setup-unavailable' }> {
  if (options.singleBrowser) return { state: 'setup-unavailable' };
  try {
    const slot = await verify.acquireSlot({ runtimeDir: options.runtimeDir, waitMs: 5_000 });
    let releaseOnExit = true;
    try {
      const launching =
        options.device === 'iphone'
          ? verify.launchWebkit()
          : verify.launch(options.software, false, true, options.dnsArgs);
      let browser: Awaited<typeof launching>;
      try {
        browser = await boundedResume(launching, 30_000);
      } catch (error) {
        releaseOnExit = false;
        void launching.then(
          (late) =>
            late
              .close()
              .then(() => slot.release())
              .catch(() => undefined),
          () => slot.release(),
        );
        throw error;
      }
      try {
        const opening = browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
        let context: Awaited<typeof opening>;
        try {
          context = await boundedResume(opening, 5_000);
        } catch (error) {
          void opening.then((late) => late.close()).catch(() => undefined);
          throw error;
        }
        try {
          const page = await boundedResume(context.newPage(), 5_000);
          await boundedResume(
            page.goto('data:text/html,%3C!doctype%20html%3E%3Cdiv%3EFrame%20control%3C%2Fdiv%3E', {
              waitUntil: 'load',
              timeout: 5_000,
            }),
            5_000,
          );
          return await measureConcurrentFrames(() => page.evaluate(sampleNeutralFrames), game);
        } finally {
          await boundedResume(context.close(), 5_000).catch(() => undefined);
        }
      } finally {
        releaseOnExit = false;
        const closing = browser.close();
        void closing.then(() => slot.release()).catch(() => undefined);
        await boundedResume(closing, 5_000).catch(() => undefined);
      }
    } finally {
      if (releaseOnExit) slot.release();
    }
  } catch {
    return { state: 'setup-unavailable' };
  }
}
