import { boundedResume } from './qa-resume-check.js';

type BlankBrowser = {
  newContext(options: { viewport: { width: number; height: number }; isMobile: boolean; hasTouch: boolean }): Promise<{
    newPage(): Promise<{
      evaluate(fn: () => Promise<number>): Promise<number>;
      goto(url: string, options: { waitUntil: 'load'; timeout: number }): Promise<unknown>;
    }>;
    close(): Promise<void>;
  }>;
};

/** Measure actual animation callbacks in a blank page, with no game or application loaded. */
export async function measureBlankFrameRate(
  browser: BlankBrowser,
  viewport: { width: number; height: number },
): Promise<number> {
  return boundedResume(measureFrameRate(browser, viewport, false), 12_000);
}

export async function measureRenderedFrameRate(
  browser: BlankBrowser,
  viewport: { width: number; height: number },
): Promise<number> {
  return boundedResume(measureFrameRate(browser, viewport, true), 12_000);
}

async function measureFrameRate(
  browser: BlankBrowser,
  viewport: { width: number; height: number },
  rendered: boolean,
): Promise<number> {
  const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage();
    if (rendered)
      await page.goto(
        `data:text/html,${encodeURIComponent('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div>Frame control</div>')}`,
        { waitUntil: 'load', timeout: 8_000 },
      );
    return await boundedResume(
      page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const started = performance.now();
            let count = 0;
            let done = false;
            const frame = () => {
              count += 1;
              if (!done) requestAnimationFrame(frame);
            };
            requestAnimationFrame(frame);
            setTimeout(() => {
              done = true;
              resolve(Math.floor((count * 1000) / (performance.now() - started)));
            }, 3_000);
          }),
      ),
      8_000,
    );
  } finally {
    await context.close();
  }
}
