import sharp from 'sharp';
import {
  annotateParts,
  designParts,
  failedImages,
  failedFonts,
  freezeAnimations,
  unsupportedFonts,
} from './parity-design.js';
import { unsupportedGoogleFonts } from './parity-fonts.js';
import { inlineCssImages } from './parity-inline-images.js';
import { answerFixture } from './parity-app-answer.js';
import { appMocks, arriveAt, fixtureFrame, fixtureHead, fixtureLocale, openTab } from './parity-app-fixtures.js';
export { serveApp } from './parity-app-serve.js';
import type { Rect } from './score.js';

type Browser = Awaited<ReturnType<typeof import('@ogm/gm-verify').launchWebkit>>;
type Page = Awaited<ReturnType<Browser['newPage']>>;
export const FONT_STYLESHEET = '/apps/web/design-parity/fonts/fonts.css';

/** A cancelled GET is harmless only when that exact request later completes successfully. */
export function trackAppRequests(page: Page, errors: Set<string>, frame?: string): () => void {
  const cancelled = new Map<string, { path: string; order: number }>();
  const completed = new Map<string, number>();
  const order = new WeakMap<object, number>();
  const okResponses = new WeakSet<object>();
  let nextOrder = 0;
  const key = (method: string, url: string) => `${method} ${url}`;
  page.on('request', (request) => {
    order.set(request, ++nextOrder);
  });
  page.on('requestfailed', (request) => {
    const path = new URL(request.url()).pathname;
    // The app may drop the stand-in game's frame and make a new one.
    if (frame && path.startsWith('/frame-bootstrap/')) return;
    if (
      path.startsWith('/api/') &&
      request.method() === 'GET' &&
      request.failure()?.errorText.includes('ERR_ABORTED')
    ) {
      const identity = key(request.method(), request.url());
      const started = order.get(request) ?? 0;
      if ((completed.get(identity) ?? 0) < started && (cancelled.get(identity)?.order ?? 0) < started)
        cancelled.set(identity, { path, order: started });
    } else errors.add(`app request failed: ${path}`);
  });
  page.on('response', (response) => {
    if (response.ok()) okResponses.add(response.request());
  });
  page.on('requestfinished', (request) => {
    if (!okResponses.has(request)) return;
    const identity = key(request.method(), request.url());
    const started = order.get(request) ?? 0;
    completed.set(identity, Math.max(completed.get(identity) ?? 0, started));
    if ((cancelled.get(identity)?.order ?? Infinity) < started) cancelled.delete(identity);
  });
  return () => {
    for (const { path } of cancelled.values()) errors.add(`app request failed: ${path}`);
  };
}

const CONTEXT = { deviceScaleFactor: 1, serviceWorkers: 'block' } as const;

/** A closed fixture: no real auth, account, API, external network or game frame is needed. */
export async function captureApp(
  browser: Browser,
  url: string,
  width: number,
  height: number,
  fixture: string,
  parts: Record<string, string>,
  time: number,
  requiredFonts: string[],
): Promise<{ image: Buffer; parts: Record<string, Rect>; errors: string[] }> {
  const mocks = appMocks(fixture);
  const context = await browser.newContext({ ...CONTEXT, viewport: { width, height }, locale: fixtureLocale(fixture) });
  try {
    const errors = new Set<string>();
    const missingFonts = new Set<string>();
    await context.route('**/*', async (route) => {
      const target = new URL(route.request().url());
      if (target.origin === 'https://fonts.googleapis.com' && target.pathname === '/css2') {
        for (const family of unsupportedGoogleFonts(target)) missingFonts.add(family);
        await route.fulfill({ status: 302, headers: { location: new URL(FONT_STYLESHEET, url).href } });
        return;
      }
      const own = target.origin === new URL(url).origin;
      if (await answerFixture(route, target, own, fixture, mocks, errors)) return;
      if (!own) {
        errors.add('external app resource blocked');
        await route.abort();
        return;
      }
      // Menu music is host-local and not in the app build; silence it rather than fail the capture.
      if (target.pathname.startsWith('/art/music/')) await route.fulfill({ status: 204 });
      else await route.continue();
    });
    await context.routeWebSocket('**/*', (socket) => {
      errors.add('app websocket blocked');
      socket.close();
    });
    const page = await openTab(context, fixture);
    const pending: Promise<void>[] = [];
    const finishRequests = trackAppRequests(page, errors, fixtureFrame(fixture));
    page.on('pageerror', (error) => errors.add(`app error: ${error.message}`));
    page.on('response', (response) => {
      if (response.status() >= 400)
        errors.add(`app resource returned HTTP ${response.status()}: ${new URL(response.url()).pathname}`);
      if (response.ok() && response.request().resourceType() === 'image') {
        const pathname = new URL(response.url()).pathname;
        pending.push(
          response
            .body()
            .then(async (body) => {
              try {
                await sharp(body, { limitInputPixels: 16_777_216 }).raw().toBuffer();
              } catch {
                errors.add(`app image failed to decode: ${pathname}`);
              }
            })
            .catch(() => {
              errors.add(`could not read app image: ${pathname}`);
            }),
        );
      }
    });
    await context.clock.setFixedTime(time); // Keep timers and animation frames running for React's scheduler.
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      if (!response?.ok()) throw new Error(`app navigation failed (${response?.status() ?? 'no response'})`);
      await page.locator(fixtureHead(fixture)).waitFor({ state: 'visible', timeout: 30_000 });
      if (new URL(page.url()).pathname !== new URL(url).pathname)
        throw new Error('app navigated away from the requested route');
      await arriveAt(fixture, page);
      for (const name of fixture === 'new-game' ? ['Adventure', 'RPG'] : []) {
        const button = page.getByRole('button', { name, exact: true });
        await button.waitFor({ state: 'visible', timeout: 10_000 });
        await button.evaluate((element) => (element as HTMLElement).click());
        await page.waitForFunction(
          (label) =>
            Array.from(document.querySelectorAll('button')).some(
              (element) => element.textContent?.trim() === label && element.getAttribute('aria-pressed') === 'true',
            ),
          name,
          { timeout: 10_000 },
        );
      }
      await page.waitForLoadState('networkidle', { timeout: 10_000 });
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      for (const error of await page.evaluate(failedFonts, requiredFonts)) errors.add(`app ${error}`);
      for (const error of await page.evaluate(unsupportedFonts, [...missingFonts])) errors.add(`app ${error}`);
      for (const error of await page.evaluate(failedImages)) errors.add(`app ${error}`);
      for (const error of await page.evaluate(inlineCssImages)) errors.add(`app ${error}`);
      await page.evaluate(freezeAnimations, 0);
      await page.evaluate(annotateParts, parts);
      const measured = await page.evaluate(designParts, Object.keys(parts)); // the app marks more than its design has
      const image = await page.screenshot();
      await Promise.all(pending);
      finishRequests();
      return { image, parts: measured, errors: [...errors] };
    } catch (error) {
      finishRequests();
      throw new Error(
        `${error instanceof Error ? error.message : String(error)}${errors.size ? `; ${[...errors].join('; ')}` : ''}`,
        { cause: error },
      );
    }
  } finally {
    await context.close();
  }
}
