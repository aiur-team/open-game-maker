import { createRequire } from 'node:module';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { env } from 'node:process';
import { forgetAway, reachTitle, titleButton } from '../../packages/gm-cli/src/qa-title.ts';
import { watchTransfer, type QaTransfer } from '../../packages/gm-cli/src/qa-transfer.ts';
import { acquireSlot } from '../../packages/gm-verify/src/semaphore.ts';
import { MUTE_AUDIO_ARGS } from '../../packages/gm-verify/src/mute.ts';
import { configureIsolatedTargets } from './qa-phone-performance-targets.ts';
import { frameP95, type PartialPhonePerformanceMeasurements } from './qa-phone-performance-budget.ts';
import type { launch } from '../../packages/gm-verify/src/browser.js';

// Resolve the browser already installed by gm-verify; this script adds no dependency.
const require = createRequire(join(import.meta.dirname, '../../packages/gm-verify/package.json'));
type Browser = Awaited<ReturnType<typeof launch>>;
type Page = Awaited<ReturnType<Browser['newPage']>>;
const { chromium } = require('playwright') as { chromium: { launch(options: object): Promise<Browser> } };

/** The preview serves the kept build that this cookie names (apps/web/tools/preview-builds.mjs). */
export const BUILD_COOKIE = 'ogm-preview-build';

function safeMessage(error: unknown, secret: string): string {
  const message = (error instanceof Error ? error.message : String(error)).replace(/https?:\/\/[^\s)]+/gu, '[URL]');
  return secret ? message.split(secret).join('[redacted]') : message;
}

/** Record the host's inbound bridge messages before the application creates its ports. */
export function installFrameTrace(): void {
  const host = window as unknown as { __qaFrameAt?: number };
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
                  /* not a bridge message */
                }
              }
              if (data?.t === 'load.frame' && host.__qaFrameAt === undefined) host.__qaFrameAt = performance.now();
              return (handler as (event: MessageEvent) => unknown).call(this, event);
            }
          : handler,
      );
    },
  });
}

async function configure(page: Page, app: string, gameId: string): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  // Chrome's regular 4G profile: 150 ms RTT, 1.6 Mbps down and 750 Kbps up.
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: 1_600_000 / 8,
    uploadThroughput: 750_000 / 8,
    connectionType: 'cellular4g',
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const patterns = [
    { urlPattern: `${app}/api/v1/games/${gameId}/saves*` },
    { urlPattern: `${app}/api/v1/saves/${gameId}*` },
  ];
  // Intercept only save endpoints through CDP; Playwright routing disables the HTTP cache.
  await cdp.send('Fetch.enable', {
    patterns,
  });
  cdp.on('Fetch.requestPaused', (event) => {
    const method = event.request.method;
    void (
      ['GET', 'HEAD'].includes(method)
        ? cdp.send('Fetch.continueRequest', { requestId: event.requestId })
        : cdp.send('Fetch.failRequest', { requestId: event.requestId, errorReason: 'BlockedByClient' })
    ).catch(() => {});
  });
  await configureIsolatedTargets(cdp, page, patterns);
}

/** Time from the game frame's navigation to the host receiving its first playable frame. */
export async function gameShareMs(page: Page): Promise<number> {
  const frame = await (await page.locator('.game-frame iframe').elementHandle())?.contentFrame();
  if (!frame) throw new Error('game iframe missing');
  const navigatedAt = await frame.evaluate(() => performance.timeOrigin);
  const frameAt = await page.evaluate(
    () => performance.timeOrigin + (window as unknown as { __qaFrameAt: number }).__qaFrameAt,
  );
  return frameAt - navigatedAt;
}

async function frameIntervals(page: Page, game: boolean): Promise<number> {
  const frame = game
    ? await (await page.locator('.game-frame iframe').elementHandle())?.contentFrame()
    : page.mainFrame();
  if (!frame) throw new Error('game iframe missing');
  const intervals = await frame.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const values: number[] = [];
        let previous = 0;
        let first = 0;
        // Two seconds at full speed, so that two slow pictures don't make the reading; a slow device stops after ten.
        const tick = (time: number) => {
          if (previous) values.push(time - previous);
          else first = time;
          previous = time;
          if (values.length === 120 || (values.length >= 30 && time - first > 10_000)) resolve(values);
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
  );
  return frameP95(intervals);
}

async function runSurface(
  browser: Browser,
  app: string,
  gameId: string,
  cookie: { name: string; value: string },
  game: boolean,
  record: (metric: 'coldMs' | 'warmMs' | 'frameP95Ms', value: number) => void,
  screenshotPath: string | undefined,
  onTransfer: (transfer: QaTransfer) => void,
  build: string | undefined,
) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2.75,
    isMobile: true,
    hasTouch: true,
    // Workers can issue writes outside page-target interception. Keep the QA run read-only.
    serviceWorkers: 'block',
    userAgent:
      'Mozilla/5.0 (Linux; Android 12; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
  });
  // Both loads together. This check measures a cold load, so it never keeps a cache between runs (#3033).
  const readTransfer = watchTransfer(context);
  let step = 'create page';
  let page: Page | undefined;
  try {
    await context.addCookies([{ ...cookie, url: app }]);
    if (build) await context.addCookies([{ name: BUILD_COOKIE, value: build, url: app }]);
    await context.addInitScript(installFrameTrace);
    await context.addInitScript(forgetAway);
    page = await context.newPage();
    step = 'configure browser';
    await configure(page, app, gameId);
    const times: number[] = [];
    for (let i = 0; i < 2; i++) {
      step = i === 0 ? 'cold load' : 'warm load';
      const start = performance.now();
      await page.goto(`${app}${game ? `/g/${encodeURIComponent(gameId)}` : '/all'}`, {
        waitUntil: 'domcontentloaded',
        timeout: 120_000,
      });
      if (game) {
        await page.waitForFunction(
          () => typeof (window as unknown as { __qaFrameAt?: number }).__qaFrameAt === 'number',
          null,
          { timeout: 120_000 },
        );
        await page.locator('.game-frame iframe').waitFor({ state: 'visible', timeout: 30_000 });
      } else {
        await page.locator(`[data-game-id="${gameId}"] button`).first().waitFor({ state: 'visible', timeout: 120_000 });
      }
      // The load budgets are the game's own share: the shell's time before the game frame navigates is not the game's.
      times.push(game ? await gameShareMs(page) : performance.now() - start);
      record(i === 0 ? 'coldMs' : 'warmMs', times[i]!);
    }
    if (game) {
      step = 'journey: title';
      if (!(await reachTitle(page, 'Play', 60_000))) throw new Error('the title did not appear');
      for (const label of ['Play', 'Endless', 'Blobs', 'Ready']) {
        step = `journey: tap ${label}`;
        await titleButton(page, label).tap({ timeout: 30_000 });
        await page.waitForTimeout(500);
      }
    }
    step = 'frame sampling';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frameP95Ms = await Promise.race([
      frameIntervals(page, game),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('frame sampling timed out')), 30_000);
      }),
    ]).finally(() => clearTimeout(timer));
    record('frameP95Ms', frameP95Ms);
    return { coldMs: times[0]!, warmMs: times[1]!, frameP95Ms };
  } catch (error) {
    let screenshot: string | null = null;
    if (page && screenshotPath) {
      try {
        await writeFile(screenshotPath, await page.screenshot(), { mode: 0o600 });
        screenshot = screenshotPath;
      } catch {
        /* Preserve the original failure if capture fails. */
      }
    }
    const message = safeMessage(error, cookie.value);
    throw { step, message, screenshot };
  } finally {
    onTransfer(await readTransfer());
    await context.close().catch(() => {});
  }
}

export async function measurePhonePerformance(
  app: string,
  gameId: string,
  cookie: { name: string; value: string },
  onProgress: (measurements: PartialPhonePerformanceMeasurements) => void = () => {},
  screenshotDir?: string,
  build?: string,
): Promise<PartialPhonePerformanceMeasurements> {
  const measurements: PartialPhonePerformanceMeasurements = { shell: {}, blobs: {} };
  let slot: Awaited<ReturnType<typeof acquireSlot>> | undefined;
  let browser: Browser | undefined;
  try {
    slot = await acquireSlot({ runtimeDir: env.XDG_RUNTIME_DIR, waitMs: 300_000 });
    browser = await chromium.launch({
      headless: true,
      args: [
        ...(env.GM_VERIFY_SOFTWARE_GL === '1'
          ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
          : // ANGLE's GL-EGL backend silently falls back to SwiftShader on the host; Vulkan reaches its GPU.
            ['--use-angle=vulkan', '--enable-features=Vulkan', '--enable-gpu', '--ignore-gpu-blocklist']),
        '--disable-features=LocalNetworkAccessChecks',
        '--site-per-process',
        ...MUTE_AUDIO_ARGS,
      ],
    });
    const record = (surface: 'shell' | 'blobs') => (metric: 'coldMs' | 'warmMs' | 'frameP95Ms', value: number) => {
      measurements[surface]![metric] = value;
      onProgress(measurements);
    };
    const errors: string[] = [];
    for (const surface of ['shell', 'blobs'] as const) {
      try {
        await runSurface(
          browser,
          app,
          gameId,
          cookie,
          surface === 'blobs',
          record(surface),
          screenshotDir ? join(screenshotDir, `${surface}-failure.png`) : undefined,
          (transfer) => (measurements[surface]!.transfer = transfer),
          build,
        );
      } catch (error) {
        measurements[surface]!.error =
          error && typeof error === 'object' && 'step' in error
            ? (error as NonNullable<PartialPhonePerformanceMeasurements['shell']>['error'])
            : { step: 'create context', message: safeMessage(error, cookie.value), screenshot: null };
        onProgress(measurements);
        errors.push(`${surface} measurement incomplete`);
      }
    }
    if (errors.length) throw new Error(errors.join('; '));
    return measurements;
  } catch (error) {
    for (const surface of ['shell', 'blobs'] as const) {
      if (!measurements[surface]!.error && !measurements[surface]!.frameP95Ms) {
        measurements[surface]!.error = {
          step: 'browser startup',
          message: safeMessage(error, cookie.value),
          screenshot: null,
        };
      }
    }
    onProgress(measurements);
    throw error;
  } finally {
    try {
      await browser?.close();
    } finally {
      slot?.release();
    }
  }
}
