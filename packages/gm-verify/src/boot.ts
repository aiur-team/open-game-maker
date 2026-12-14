import { mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism, loadavg } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { launch, VIEWPORTS } from './browser.js';
import { pageExceededMemory } from './browser-scope.js';
import { watchCspViolations } from './csp.js';
import { acquireSlot } from './semaphore.js';
import type { GateResult } from './gates/index.js';

/** A frame is near-uniform when more than this share of its pixels sit within one colour. */
const UNIFORM_LIMIT = 0.98;
/** The ready wait on a quiet host; a loaded host stretches it (see `bootReadyMs`). */
const READY_MS = 20_000;
/**
 * The game canvas must cover this share of the viewport before its pixels are judged on their own, so a rescued frame
 * still differs from its dominant colour over at least 0.4% of the viewport (RestoreBound's phone title: 1.2%).
 */
const CANVAS_MIN_SHARE = 0.2;
/**
 * The screenshot may wait this many ready waits for a frame (40 to 80 s): SwiftShader under load 50-90 presented a 3D
 * frame every 10-14 s (Goblin Cellar), so Playwright's 30 s default failed games that were drawing. A hung page still
 * fails at the cap.
 */
const SCREENSHOT_READY_FACTOR = 2;

/**
 * The ready wait for this host: 20 s, stretched by the 1-minute load per core up to 2x. Software WebGL on a host
 * running other captures (load 84 on 16 cores) brought Blobs' ready signal to about 30 s with the title already drawn.
 */
export function bootReadyMs(load = loadavg()[0] ?? 0, cores = availableParallelism()): number {
  return Math.round(READY_MS * Math.max(1, Math.min(2, load / Math.max(1, cores))));
}

/** A region as fractions (0 to 1) of the viewport, so it maps onto the screenshot whatever the page's layout scale. */
interface ViewportRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The largest visible canvas, clipped to the viewport, when it covers enough of it to be the game's frame. */
async function gameCanvasRegion(page: Page): Promise<ViewportRegion | undefined> {
  const region = await page
    .evaluate((minShare) => {
      const viewW = window.innerWidth;
      const viewH = window.innerHeight;
      let best: { x: number; y: number; width: number; height: number } | undefined;
      for (const canvas of document.querySelectorAll('canvas')) {
        const box = canvas.getBoundingClientRect();
        const x = Math.max(0, Math.floor(box.left));
        const y = Math.max(0, Math.floor(box.top));
        const width = Math.min(viewW, Math.ceil(box.right)) - x;
        const height = Math.min(viewH, Math.ceil(box.bottom)) - y;
        if (width <= 0 || height <= 0 || getComputedStyle(canvas).visibility === 'hidden') continue;
        if (!best || width * height > best.width * best.height) best = { x, y, width, height };
      }
      if (!best || best.width * best.height < minShare * viewW * viewH) return undefined;
      return { x: best.x / viewW, y: best.y / viewH, width: best.width / viewW, height: best.height / viewH };
    }, CANVAS_MIN_SHARE)
    .catch(() => undefined);
  return region ?? undefined;
}

/** Measure the screenshot itself, including DOM and canvas pixels, optionally only inside `region`. */
async function uniformFraction(page: Page, png: Buffer, region?: ViewportRegion): Promise<number> {
  return page.evaluate(
    async ({ base64, region }) => {
      const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('cannot decode boot screenshot');
      context.drawImage(img, 0, 0);
      /* Clamp to the decoded image so a stale or forged region can only narrow what is read, never leave the image. */
      const x = Math.min(Math.max(0, Math.floor((region?.x ?? 0) * canvas.width)), canvas.width - 1);
      const y = Math.min(Math.max(0, Math.floor((region?.y ?? 0) * canvas.height)), canvas.height - 1);
      const width = Math.max(1, Math.min(canvas.width - x, Math.ceil((region?.width ?? 1) * canvas.width)));
      const height = Math.max(1, Math.min(canvas.height - y, Math.ceil((region?.height ?? 1) * canvas.height)));
      const data = context.getImageData(x, y, width, height).data;
      const buckets = new Map<number, number>();
      for (let i = 0; i < data.length; i += 4) {
        const key = (data[i]! >> 4) * 256 + (data[i + 1]! >> 4) * 16 + (data[i + 2]! >> 4);
        buckets.set(key, (buckets.get(key) ?? 0) + 1);
      }
      const dominant = [...buckets.entries()].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0];
      const center = [((dominant >> 8) & 15) * 16 + 8, ((dominant >> 4) & 15) * 16 + 8, (dominant & 15) * 16 + 8];
      let close = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (center.every((value, channel) => Math.abs(data[i + channel]! - value) <= 16)) close++;
      }
      return close / (width * height);
    },
    { base64: png.toString('base64'), region },
  );
}

async function closeBounded(close: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      close.catch(() => {}),
      new Promise<void>((done) => {
        timer = setTimeout(done, 2_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export type BootViewport = 'phone' | 'tablet-landscape';

export async function runBoot(options: {
  url: string;
  outDir: string;
  viewports: readonly BootViewport[];
  software: boolean;
  runtimeDir?: string;
  signal?: AbortSignal;
  /** How long each viewport may take to signal ready; defaults to `bootReadyMs()` for the current host load. */
  readyMs?: number;
}): Promise<GateResult> {
  const { url, outDir, viewports, signal } = options;
  const started = Date.now();
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  let slot: Awaited<ReturnType<typeof acquireSlot>> | undefined;
  const checks: GateResult['checks'] = [];
  const readyMs = options.readyMs ?? bootReadyMs();
  try {
    slot = await acquireSlot({ runtimeDir: options.runtimeDir, signal });
    const launchSignal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(20_000)]);
    const launching = launch(options.software, true);
    const cancelled = new Promise<never>((_, reject) => {
      const abort = () => reject(new Error('browser launch timed out or was cancelled'));
      if (launchSignal.aborted) abort();
      else launchSignal.addEventListener('abort', abort, { once: true });
    });
    void launching.then(
      (late) => {
        if (launchSignal.aborted) void late.close().catch(() => {});
      },
      () => {},
    );
    browser = await Promise.race([launching, cancelled]);
    const stopBrowser = () => {
      slot?.release();
      void browser?.close().catch(() => {});
    };
    signal?.addEventListener('abort', stopBrowser, { once: true });
    if (signal?.aborted) stopBrowser();
    for (const viewport of viewports) {
      if (signal?.aborted) throw new Error('boot check deadline exceeded');
      const context = await browser.newContext({ ...VIEWPORTS[viewport], deviceScaleFactor: 1 });
      try {
        const violations: string[] = [];
        await watchCspViolations(context, (text) => violations.push(text));
        const page = await context.newPage();
        await page.addInitScript(() => {
          window.addEventListener('gm-frame-ready', () => {
            (window as unknown as { __gmBootReady?: boolean }).__gmBootReady = true;
          });
        });
        const deadline = Date.now() + readyMs;
        await page.goto(url, {
          waitUntil: 'commit',
          timeout: readyMs,
        });
        let readyError: unknown;
        try {
          await page.waitForFunction(
            () => {
              const w = window as unknown as { __gm?: { ready?: boolean }; __ready?: boolean; __gmBootReady?: boolean };
              return w.__gm?.ready === true || w.__ready === true || w.__gmBootReady === true;
            },
            null,
            { timeout: Math.max(1, deadline - Date.now()) },
          );
        } catch (error) {
          readyError = error;
        }
        const dir = outDir;
        mkdirSync(dir, { recursive: true });
        const screenshotMs = SCREENSHOT_READY_FACTOR * readyMs;
        const png = await page.screenshot({ timeout: screenshotMs }).catch((error: unknown) => {
          if (error instanceof Error && error.name === 'TimeoutError')
            throw new Error(`no frame presented within ${Math.round(screenshotMs / 1000)} s (${error.message})`);
          throw error;
        });
        writeFileSync(join(dir, `${viewport}.png`), png);
        if (violations.length) throw new Error(violations[0]);
        if (readyError) {
          if (readyError instanceof Error && readyError.name === 'TimeoutError')
            throw new Error(`no ready signal within ${Math.round(readyMs / 1000)} s (${readyError.message})`);
          throw readyError;
        }
        /*
         * A dark title drawn in a letterboxed canvas can share its colour with the page around it, so the whole
         * viewport reads near-uniform; the canvas itself still carries the drawing. Judge both and pass on either.
         */
        const canvasRegion = await gameCanvasRegion(page);
        // Decode outside the game's realm so its scripts cannot forge pixel data.
        const analysisPage = await context.newPage();
        let fraction: number;
        let canvasFraction: number | undefined;
        try {
          fraction = await uniformFraction(analysisPage, png);
          if (fraction > UNIFORM_LIMIT && canvasRegion)
            canvasFraction = await uniformFraction(analysisPage, png, canvasRegion);
        } finally {
          await closeBounded(analysisPage.close());
        }
        const ok = fraction <= UNIFORM_LIMIT || (canvasFraction !== undefined && canvasFraction <= UNIFORM_LIMIT);
        const inCanvas =
          canvasFraction === undefined ? '' : `, ${(canvasFraction * 100).toFixed(1)}% in the game canvas`;
        checks.push({
          id: 'boot',
          ok,
          detail: ok ? undefined : `${viewport}: near-uniform frame (${(fraction * 100).toFixed(1)}%${inCanvas})`,
        });
      } catch (error) {
        checks.push({
          id: 'boot',
          ok: false,
          detail: `${viewport}: ${error instanceof Error ? error.message : String(error)}`,
        });
      } finally {
        await closeBounded(context.close());
      }
    }
  } catch (error) {
    checks.push({ id: 'boot', ok: false, detail: error instanceof Error ? error.message : String(error) });
  } finally {
    try {
      if (browser && (await pageExceededMemory(browser)))
        checks.push({ id: 'boot', ok: false, detail: 'page exceeded 4 GB' });
      if (browser) await closeBounded(browser.close());
    } finally {
      slot?.release();
    }
  }
  return {
    gate: 'L1',
    ok: checks.length === viewports.length && checks.every((check) => check.ok),
    durationMs: Date.now() - started,
    checks,
  };
}
