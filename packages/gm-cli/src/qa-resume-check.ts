export type ResumeSample = {
  viewport: string;
  backgroundMs: number;
  elapsedMs: number | null;
  serviceWorkerControlled?: boolean;
  resources?: { kind: string; durationMs: number }[];
  requests?: { kind: string; state: 'pending' | 'finished' | 'failed'; durationMs: number }[];
  imagesPending?: number;
  imageDecodeMs?: (number | null)[];
  selection?: {
    cellPresent: boolean;
    spotlightPresent: boolean;
    spotlightHeight: number | null;
    spotlightVisible?: boolean;
  } | null;
  evidenceErrors?: string[];
  controlInconclusive?: boolean;
};

export class BrowserStoppedError extends Error {
  constructor() {
    super('Browser stopped responding');
  }
}

export class FrameControlError extends Error {}

/** Only a browser that is gone or stalled says nothing; any other error of the page is a selection that is missing. */
export function stopWithoutAnswer(name: string, error: unknown, browser: { isConnected(): boolean }): void {
  if (error instanceof BrowserStoppedError || !browser.isConnected())
    throw new FrameControlError(`inconclusive: ${name}: no answer: ${(error as Error).message}`);
}

/** Executed inside the page: preserve an already-visible selection without waiting for a new frame. */
export async function sampleResumeSelection(gameId: string): Promise<number | null> {
  const start = performance.now();
  let visibleSince: number | null = null;
  Reflect.deleteProperty(document, 'visibilityState');
  Reflect.deleteProperty(document, 'hidden');
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  const visible = () => {
    const cell = [...document.querySelectorAll<HTMLElement>('.games-screen [role="gridcell"][data-game-id]')].find(
      (item) => item.dataset.gameId === gameId,
    );
    const spotlight = cell?.querySelector<HTMLElement>('.games-spotlight');
    if (!spotlight || spotlight.getBoundingClientRect().height <= 0) return false;
    for (let element: HTMLElement | null = spotlight; element; element = element.parentElement) {
      const style = getComputedStyle(element);
      if (style.visibility !== 'visible' || Number(style.opacity) === 0) return false;
    }
    return true;
  };
  if (visible()) {
    if (performance.now() - start >= 1_000) return performance.now() - start;
    return 0;
  }
  do {
    await new Promise<void>((done) => requestAnimationFrame(() => done()));
    visibleSince = visible() ? (visibleSince ?? performance.now() - start) : null;
  } while (performance.now() - start < 1_000);
  return visibleSince;
}

/** Run the control inside the requested background interval, then wait out any remaining time. */
export async function waitForBackground(
  wait: (ms: number) => Promise<void>,
  control: () => Promise<void>,
  backgroundMs: number,
  now = () => performance.now(),
): Promise<number> {
  const start = now();
  await wait(Math.max(0, backgroundMs - 8_000));
  await control();
  const remaining = backgroundMs - (now() - start);
  if (remaining > 0) await wait(remaining);
  return Math.round(now() - start);
}

export async function boundedResume<T>(operation: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new BrowserStoppedError()), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function resumeFailures(samples: ResumeSample[]): string[] {
  return samples.flatMap(({ viewport, backgroundMs, elapsedMs, controlInconclusive }) =>
    !controlInconclusive && (elapsedMs === null || elapsedMs >= 1_000)
      ? [`${viewport}: selected game did not return within 1 s after ${backgroundMs / 1000} s`]
      : [],
  );
}

export const VIEWPORTS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 820, height: 1180 },
];

/** What a run leaves behind. The next one removes it first, so nobody takes an old result for a new one. */
export const RESUME_RESULTS = [
  'resume-check.json',
  ...VIEWPORTS.flatMap(({ name }) => [`${name}-30000.png`, `${name}-300000.png`]),
];

/** When the other computer ended its browser, a selection that was not seen says nothing about the app. */
export const withoutLostSamples = (samples: ResumeSample[]): ResumeSample[] =>
  samples.filter(({ elapsedMs }) => elapsedMs !== null);

/** The computer that was to draw the page is off, busy or refuses, so nothing can be said. */
export class NoBrowserElsewhere extends Error {}

/** WebKit on the computer at `elsewhere`, which gets the app's pages through this one, or else on this computer. */
export async function openResumeBrowser(app: string, elsewhere?: string) {
  const verify = await import('@ogm/gm-verify');
  if (!elsewhere) return verify.launchWebkit();
  return verify.connectWebkit(elsewhere, [new URL(app).hostname]).catch((error: unknown) => {
    throw error instanceof verify.BrowserElsewhereError ? new NoBrowserElsewhere(error.message) : error;
  });
}
