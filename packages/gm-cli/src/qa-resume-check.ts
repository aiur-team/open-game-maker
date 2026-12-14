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
