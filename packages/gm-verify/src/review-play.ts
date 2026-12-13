import type { Browser, Frame, Page } from 'playwright';
import { launchWebkit } from './browser.js';
import { pageExceededMemory } from './browser-scope.js';
import {
  ReviewPlayError,
  requireReviewSession,
  watchReviewAccess,
  type ReviewPlayFailure,
} from './review-play-access.js';

/** Evidence is bound to the complete URL, including its scenario. Missing metrics are unavailable, not zero. */
export type ReviewPlayResult = {
  url: string;
  browser: 'webkit';
  viewport: { width: 390; height: 844; deviceScaleFactor: 3; hasTouch: true };
  durationMs: number;
  verdict: 'pass' | 'fail';
  reason?: string;
  failure?: ReviewPlayFailure;
  /** Present only when the app confirmed a signed-in session. */
  sessionVerified?: true;
  /** Present only after the read-only QA role has been verified against the app. */
  sessionRole?: 'qa';
  /** Live generation observed by the app, when the URL selects a mutable live build. */
  generation?: string;
  peakJsHeapBytes: number | null;
  /** Estimate from decoded DOM images; canvas, CSS images and GPU textures are not observable here. */
  peakDecodedImageBytes: number | null;
  /** Set when the URL names a scenario the build cannot confirm: a note for the card, not a fail. */
  scenarioUnchecked?: string;
};

export const REVIEW_PHONE = { width: 390, height: 844, deviceScaleFactor: 3, hasTouch: true } as const;
export const REVIEW_PHONE_USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

async function bounded<T>(operation: Promise<T>, timeout: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('WebKit frame stopped responding')), timeout);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Watch all frames, since the game renderer normally lives in an iframe. */
export function watchReviewCrash(page: Page, browser: Browser): { crashed(): boolean; dispose(): void } {
  let failed = false;
  const navigations = new Map<object, number[]>();
  const crash = () => {
    failed = true;
  };
  const navigate = (frame: Frame) => {
    // Playwright passes a Frame for framenavigated; use its identity to distinguish shell and game.
    const now = Date.now();
    const recent = (navigations.get(frame as object) ?? []).filter((time) => now - time <= 60_000);
    recent.push(now);
    navigations.set(frame as object, recent);
    if (recent.length >= 4) failed = true;
  };
  page.on('crash', crash);
  page.on('close', crash);
  page.on('framenavigated', navigate);
  browser.on('disconnected', crash);
  return {
    crashed: () => failed,
    dispose: () => {
      page.off('crash', crash);
      page.off('close', crash);
      page.off('framenavigated', navigate);
      browser.off('disconnected', crash);
    },
  };
}

export async function sampleReviewMemory(page: Page): Promise<{ heap: number | null; images: number | null }> {
  let heap = 0;
  let images = 0;
  let heapAvailable = false;
  let imageAvailable = false;
  for (const frame of page.frames()) {
    const sample = await bounded(
      frame
        .evaluate(() => {
          const heap = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory?.usedJSHeapSize;
          const images = [...document.images].filter((image) => image.complete && image.naturalWidth > 0);
          return {
            heap: typeof heap === 'number' ? heap : null,
            images: images.reduce((sum, image) => sum + image.naturalWidth * image.naturalHeight * 4, 0),
          };
        })
        .catch(() => null),
      5000,
    );
    if (sample?.heap != null) {
      heap += sample.heap;
      heapAvailable = true;
    }
    if (sample) {
      images += sample.images;
      imageAvailable = true;
    }
  }

  return { heap: heapAvailable ? heap : null, images: imageAvailable ? images : null };
}

type ScenarioState = { declared?: string[]; started: (string | null | undefined)[] };

/**
 * Throws when a scenario link did not start its scenario. The SDK lists the declared scenarios in its ready manifest
 * and publishes the one it started as `window.__gmScenario` in the game frame (null for none). A build that declares
 * none (written before `GameModule.scenarios`) cannot be checked, so that is returned as a note instead.
 */
export function judgeScenario(requested: string, state: ScenarioState): string | undefined {
  const started = state.started.filter((value) => value !== undefined);
  if (!state.declared?.length && !started.some((value) => typeof value === 'string'))
    return 'scenario unchecked: the build declares no scenarios';
  if (!started.includes(requested))
    throw new Error(
      `scenario ${requested} did not start (got ${started.length ? started.map((value) => value ?? 'none').join(', ') : 'unknown'})`,
    );
  return undefined;
}

/**
 * Throws when a snapshot link (#2330) did not land at its moment. The app shell publishes `window.__ogmSnapshot` as
 * `{ id, state: 'restored' }` once the game confirmed the snapshot's payload, or `state: 'failed'` when the build could
 * not open it (a save schema it cannot migrate, a snapshot that is gone).
 */
export function judgeSnapshot(requested: string, opened: unknown): void {
  const state = opened as { id?: unknown; state?: unknown } | undefined;
  if (state?.id === requested && state.state === 'restored') return;
  const got = state?.id === requested && typeof state.state === 'string' ? state.state : 'unknown';
  throw new Error(`snapshot ${requested} did not open (got ${got})`);
}

/** Every frame's started scenario plus the shell's copy of the ready manifest's scenario list. */
async function readScenarioState(page: Page): Promise<ScenarioState> {
  const declared = await bounded(
    page.evaluate(() => (window as unknown as { __reviewScenarios?: string[] }).__reviewScenarios),
    5000,
  );
  const started: (string | null | undefined)[] = [];
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    started.push(
      await bounded(
        frame
          .evaluate(() => (window as unknown as { __gmScenario?: string | null }).__gmScenario)
          .catch(() => undefined),
        5000,
      ),
    );
  }
  return { ...(Array.isArray(declared) ? { declared } : {}), started };
}

/** Run on the actual URL, with optional signed-in Playwright storage state. */
export async function checkReviewPlay(
  url: string,
  storageState?: string,
  cookieHeader?: string,
  options?: { requireQa?: boolean; requireSession?: boolean },
): Promise<ReviewPlayResult> {
  const result: ReviewPlayResult = {
    url,
    browser: 'webkit',
    viewport: REVIEW_PHONE,
    durationMs: 0,
    verdict: 'fail',
    peakJsHeapBytes: null,
    peakDecodedImageBytes: null,
  };
  const started = Date.now();
  let browser: Browser | undefined;
  try {
    const requireSession =
      options?.requireQa === true || options?.requireSession === true || Boolean(storageState || cookieHeader);
    if (requireSession && !storageState && !cookieHeader) throw new ReviewPlayError('session_missing');
    browser = await launchWebkit();
    let context;
    try {
      context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
        userAgent: REVIEW_PHONE_USER_AGENT,
        ...(storageState ? { storageState } : {}),
      });
    } catch (error) {
      if (storageState && error instanceof Error && /ENOENT/u.test(error.message))
        throw new ReviewPlayError('session_missing');
      if (requireSession && storageState && error instanceof Error && /storage state/iu.test(error.message))
        throw new ReviewPlayError('session_unavailable');
      throw error;
    }
    if (cookieHeader) {
      const origin = new URL(url).origin;
      const cookies = cookieHeader.split(';').flatMap((part) => {
        const index = part.indexOf('=');
        const name = part.slice(0, index).trim();
        const value = part.slice(index + 1).trim();
        return index > 0 && name ? [{ name, value, url: origin, httpOnly: true }] : [];
      });
      try {
        await context.addCookies(cookies);
      } catch {
        throw new Error('could not apply review session');
      }
    }
    const sessionUser = requireSession
      ? await requireReviewSession(context, url, options?.requireQa === true)
      : undefined;
    if (sessionUser) result.sessionVerified = true;
    if (sessionUser && options?.requireQa) result.sessionRole = 'qa';
    await context.addInitScript(() => {
      const markFrame = () => {
        const state = window as unknown as { __reviewFirstFrame?: boolean; __reviewFrame?: HTMLIFrameElement | null };
        state.__reviewFirstFrame = true;
        state.__reviewFrame = document.querySelector('iframe');
      };
      window.addEventListener('message', (event) => {
        if (event.data?.type !== 'ogm.frame.ready.v2') return;
        const frame = [...document.querySelectorAll('iframe')].find((item) => item.contentWindow === event.source);
        if (!frame || (event.origin !== 'null' && event.origin !== new URL(frame.src).origin)) return;
        markFrame();
      });
      const descriptor = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'onmessage')!;
      Object.defineProperty(MessagePort.prototype, 'onmessage', {
        configurable: true,
        get() {
          return descriptor.get!.call(this);
        },
        set(handler: unknown) {
          descriptor.set!.call(
            this,
            typeof handler === 'function'
              ? function (this: MessagePort, event: MessageEvent) {
                  let data = event.data;
                  if (typeof data === 'string') {
                    try {
                      data = JSON.parse(data);
                    } catch {
                      data = null;
                    }
                  }
                  if (data?.t === 'load.frame') markFrame();
                  if (data?.t === 'ready') {
                    const scenarios = data.payload?.manifest?.scenarios;
                    (window as unknown as { __reviewScenarios?: string[] }).__reviewScenarios = Array.isArray(scenarios)
                      ? scenarios.filter((name: unknown): name is string => typeof name === 'string')
                      : [];
                  }
                  return (handler as (event: MessageEvent) => unknown).call(this, event);
                }
              : handler,
          );
        },
      });
    });
    const page = await context.newPage();
    const watch = watchReviewCrash(page, browser);
    const access = watchReviewAccess(page, url, Boolean(storageState || cookieHeader));
    const startupFailure = async (fallback: ReviewPlayFailure) => {
      if (sessionUser && (await requireReviewSession(context, url, options?.requireQa === true)) !== sessionUser)
        throw new ReviewPlayError('session_unavailable');
      return (await bounded(access.failure(), 5000)) ?? new ReviewPlayError(fallback);
    };
    let liveAccess: { url: string; version: string } | undefined;
    let liveChanged = false;
    const pendingResponses: Promise<void>[] = [];
    if (new URL(url).pathname.startsWith('/live/')) {
      page.on('response', (response) => {
        const target = new URL(response.url());
        if (
          target.origin !== new URL(url).origin ||
          !/^\/api\/v1\/games\/[^/]+\/live\/[1-9]\d*$/u.test(target.pathname) ||
          !response.ok()
        )
          return;
        pendingResponses.push(
          response
            .json()
            .then((body: { version?: unknown }) => {
              if (typeof body.version === 'string' && body.version) {
                if (liveAccess && liveAccess.version !== body.version) liveChanged = true;
                else if (!liveAccess) liveAccess = { url: target.href, version: body.version };
              }
            })
            .catch(() => {}),
        );
      });
    }
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      if (!response?.ok()) {
        if (response?.status() === 401)
          throw new ReviewPlayError(storageState || cookieHeader ? 'session_expired' : 'session_missing');
        if (response?.status() === 403) {
          const body: unknown = await bounded(
            response.json().catch(() => null),
            5000,
          );
          throw new ReviewPlayError(
            body && typeof body === 'object' && 'error' in body && body.error === 'coming_soon'
              ? 'coming_soon'
              : 'access_denied',
          );
        }
        throw new Error(`navigation failed (${response?.status() ?? 'no response'})`);
      }
      // Slice links wait for a player gesture before mounting the game.
      if (/^\/g\/[^/]+\/(?:play|review-play-test)\/?$/u.test(new URL(url).pathname)) {
        const play = page.getByRole('button', { name: 'Play', exact: true });
        try {
          await play.waitFor({ state: 'visible', timeout: 30_000 });
        } catch (error) {
          if (!(error instanceof Error) || !/timeout/iu.test(error.message)) throw error;
          throw await startupFailure('play_missing');
        }
        try {
          await play.tap({ timeout: 30_000 });
        } catch (error) {
          if (!(error instanceof Error) || !/timeout/iu.test(error.message)) throw error;
          throw await startupFailure('play_unavailable');
        }
      }
      const frameState = () =>
        bounded(
          page.evaluate(() => {
            const state = window as unknown as {
              __reviewFirstFrame?: boolean;
              __reviewFrame?: HTMLIFrameElement | null;
            };
            return { seen: state.__reviewFirstFrame === true, connected: !!state.__reviewFrame?.isConnected };
          }),
          5000,
        );
      const startupDeadline = Date.now() + 30_000;
      let ready = false;
      while (Date.now() < startupDeadline && !watch.crashed()) {
        const frame = await frameState();
        if (frame.seen && !frame.connected) throw new Error('WebKit tab crash');
        if (frame.seen && frame.connected) {
          ready = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      if (watch.crashed()) throw new Error('WebKit tab crash');
      if (!ready) {
        const count = await bounded(page.locator('iframe').count(), 5000);
        throw await startupFailure(count ? 'first_frame_missing' : 'frame_missing');
      }
      const until = Date.now() + 60_000;
      while (Date.now() < until && !watch.crashed()) {
        const sample = await sampleReviewMemory(page);
        if (sample.heap !== null) result.peakJsHeapBytes = Math.max(result.peakJsHeapBytes ?? 0, sample.heap);
        if (sample.images !== null)
          result.peakDecodedImageBytes = Math.max(result.peakDecodedImageBytes ?? 0, sample.images);
        await new Promise((resolve) => setTimeout(resolve, Math.min(1000, Math.max(0, until - Date.now()))));
      }
      if (watch.crashed()) throw new Error('WebKit tab crash');
      // Read after the minute, so the ready manifest has certainly arrived; the started scenario never changes.
      const scenario = new URL(url).searchParams.get('scenario');
      if (scenario) {
        const note = judgeScenario(scenario, await readScenarioState(page));
        if (note) result.scenarioUnchecked = note;
      }
      const snapshot = new URL(url).searchParams.get('snapshot');
      if (snapshot) {
        judgeSnapshot(
          snapshot,
          await bounded(
            page
              .evaluate(() => (window as unknown as { __ogmSnapshot?: unknown }).__ogmSnapshot)
              .catch(() => undefined),
            5000,
          ),
        );
      }
      if (new URL(url).pathname.startsWith('/live/')) {
        await bounded(Promise.all(pendingResponses), 5000);
        if (liveChanged) throw new Error('live generation changed during the check');
        if (!liveAccess) throw new Error('live generation was not observed');
        const latest = await context.request.get(liveAccess.url, { timeout: 10_000 });
        if (latest.status() === 401)
          throw new ReviewPlayError(storageState || cookieHeader ? 'session_expired' : 'session_missing');
        if (latest.status() === 403) {
          const body: unknown = await latest.json().catch(() => null);
          throw new ReviewPlayError(
            body && typeof body === 'object' && 'error' in body && body.error === 'coming_soon'
              ? 'coming_soon'
              : 'access_denied',
          );
        }
        if (latest.status() === 404) throw new ReviewPlayError('game_unavailable');
        if (latest.status() === 409) throw new ReviewPlayError('generation_changed');
        if (!latest.ok()) throw new Error('could not verify the live generation');
        if (((await latest.json()) as { version?: unknown }).version !== liveAccess.version)
          throw new ReviewPlayError('generation_changed');
        result.generation = liveAccess.version;
      }
      const finalFrame = await frameState();
      if (finalFrame.seen && !finalFrame.connected) throw new Error('WebKit tab crash');
      if (!finalFrame.seen) throw new Error('game did not report its first frame');
      if (watch.crashed()) throw new Error('WebKit tab crash');
      if (await pageExceededMemory(browser)) throw new Error('page exceeded 4 GB');
      if (sessionUser && (await requireReviewSession(context, url, options?.requireQa === true)) !== sessionUser)
        throw new ReviewPlayError('session_unavailable');
      result.verdict = 'pass';
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      result.reason = (await pageExceededMemory(browser))
        ? 'page exceeded 4 GB'
        : watch.crashed() || /(?:page|target|browser).*crash|browser.*closed/i.test(message)
          ? 'WebKit tab crash'
          : message;
      if (error instanceof ReviewPlayError && result.reason === message) result.failure = error.failure;
    } finally {
      watch.dispose();
      access.dispose();
      await bounded(context.close(), 5000).catch(() => {});
    }
  } catch (error) {
    result.reason =
      browser && (await pageExceededMemory(browser))
        ? 'page exceeded 4 GB'
        : error instanceof Error
          ? error.message
          : String(error);
    if (error instanceof ReviewPlayError && result.reason === error.message) result.failure = error.failure;
  } finally {
    result.durationMs = Date.now() - started;
    if (browser) await bounded(browser.close(), 5000).catch(() => {});
  }
  return result;
}
