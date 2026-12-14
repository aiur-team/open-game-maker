import { availableParallelism, loadavg } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

import type { Browser } from 'playwright';

import { READY_TIMEOUT_MS } from './browser.js';

export type FrameStats = {
  frames: number;
  fps: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  /** Percent of frames over budget. */
  overBudget: number;
  hitches: number;
  worstHitches: number[];
  pass: boolean;
};

/** Nearest-rank percentile of an ascending list. */
export function percentile(sorted: readonly number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]!;
}

/**
 * Summarises frame intervals (ms). A hitch is one interval above `hitchMs`, and one hitch fails the run even when p95
 * is fine: a single 100 ms stall on the first heavy hit is the jank players notice and averages hide.
 */
export function summarizeFrames(
  intervals: readonly number[],
  { budgetMs, hitchMs }: { budgetMs: number; hitchMs: number },
): FrameStats {
  const sorted = [...intervals].sort((a, b) => a - b);
  const round = (v: number) => Math.round(v * 10) / 10;
  const hitches = intervals.filter((v) => v > hitchMs);
  const p95 = percentile(sorted, 95);
  return {
    frames: intervals.length,
    fps: intervals.length ? round(1000 / (intervals.reduce((a, b) => a + b, 0) / intervals.length)) : 0,
    p50: round(percentile(sorted, 50)),
    p95: round(p95),
    p99: round(percentile(sorted, 99)),
    max: round(sorted.at(-1) ?? 0),
    overBudget: intervals.length ? round((100 * intervals.filter((v) => v > budgetMs).length) / intervals.length) : 0,
    hitches: hitches.length,
    worstHitches: [...hitches]
      .sort((a, b) => b - a)
      .slice(0, 5)
      .map(round),
    pass: intervals.length > 0 && p95 <= budgetMs && hitches.length === 0,
  };
}

/** The host's 1-minute load average per core. Above 1, frame times (WebKit's above all) measure the host, not the game. */
export function hostLoadPerCore(): number {
  return Math.round((loadavg()[0]! / availableParallelism()) * 100) / 100;
}

/** Waits until the host's load per core is at most `maxLoad`; resolves the last reading, quiet or not, at the deadline. */
export async function waitForQuietHost(
  options: { maxLoad?: number; waitMs?: number; pollMs?: number; read?: () => number } = {},
): Promise<{ loadPerCore: number; quiet: boolean }> {
  const { maxLoad = 1, waitMs = 0, pollMs = 5_000, read = hostLoadPerCore } = options;
  const deadline = Date.now() + waitMs;
  for (;;) {
    const loadPerCore = read();
    if (loadPerCore <= maxLoad) return { loadPerCore, quiet: true };
    if (Date.now() + pollMs > deadline) return { loadPerCore, quiet: false };
    await sleep(pollMs);
  }
}

export type FrameOptions = {
  seconds?: number;
  warmupSeconds?: number;
  /** `WxH` CSS pixels. Default 390x844, a phone held upright. */
  viewport?: string;
  /** CDP CPU throttle (Chromium only). */
  cpu?: number;
  mobile?: boolean;
};

export type FrameSample = { intervals: number[]; renderInfo: unknown; consoleErrors: string[] };

/* Installed before the game's scripts: this rAF loop runs on the same vsync as the game's, so its intervals are the
 * frames the player sees. Recording starts only when armed, after the warm-up. */
function probe() {
  const w = window as unknown as { __ft: { armed: boolean; last: number; intervals: number[] } };
  w.__ft = { armed: false, last: 0, intervals: [] };
  const tick = (now: number) => {
    const ft = w.__ft;
    if (ft.armed && ft.last) ft.intervals.push(now - ft.last);
    ft.last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** Opens `url`, waits for load and a warm-up, then records every requestAnimationFrame interval for `seconds`. */
export async function measureFrames(browser: Browser, url: string, options: FrameOptions = {}): Promise<FrameSample> {
  const [width, height] = (options.viewport ?? '390x844').split('x').map(Number) as [number, number];
  const mobile = options.mobile ?? browser.browserType().name() === 'chromium';
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 3,
    hasTouch: true,
    isMobile: mobile,
  });
  const consoleErrors: string[] = [];
  try {
    const page = await context.newPage();
    page.on('pageerror', (error) => consoleErrors.push(error.message));
    page.on('console', (message) => message.type() === 'error' && consoleErrors.push(message.text()));
    await page.addInitScript(probe);
    if ((options.cpu ?? 1) > 1)
      await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: options.cpu! });
    await page.goto(url, { waitUntil: 'load', timeout: READY_TIMEOUT_MS });
    await page.waitForTimeout((options.warmupSeconds ?? 5) * 1000);
    await page.evaluate(() => {
      (window as unknown as { __ft: { armed: boolean } }).__ft.armed = true;
    });
    await page.waitForTimeout((options.seconds ?? 20) * 1000);
    const intervals = await page.evaluate(() => {
      const ft = (window as unknown as { __ft: { armed: boolean; intervals: number[] } }).__ft;
      ft.armed = false;
      return ft.intervals;
    });
    const renderInfo = await page
      .evaluate(() => (window as unknown as { __gm?: { renderInfo?: () => unknown } }).__gm?.renderInfo?.() ?? null)
      .catch(() => null);
    return { intervals, renderInfo, consoleErrors: consoleErrors.slice(0, 10) };
  } finally {
    await context.close();
  }
}
