import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assetManifestSchema, cachePlanSchema, webTierSchema, type ViewId, type WebTier } from '@ogm/contracts';
import type { Browser, Request } from 'playwright';

import { measureBudgets, type Measured, type TierBudgetOverrides } from './budgets.js';
import { AUTHENTICATED_FRAME, hostFrameUrl, launch, openGame, type AppFrame, type OpenedGame } from './browser.js';
import { pageExceededMemory } from './browser-scope.js';
import {
  FfmpegMissingError,
  record,
  relativeTo,
  SOFTWARE_MAX_FRAMES,
  SOFTWARE_MAX_RECORD_S,
  stills,
  timeline,
  timelineTimes,
  type RecordOptions,
} from './capture.js';
import { ConsoleCollector } from './console.js';
import { playtesting, type ActivityContext } from './events.js';
import { replayInputs, type InputScript } from './inputs.js';
import { checkScenario, probeCsv, traceProbes } from './probe-trace.js';
import {
  ALWAYS_UNCHECKED,
  GM_VERIFY_VERSION,
  unknownBudgets,
  verdictFor,
  viewportsOf,
  writeReport,
  type VerifyReport,
  type ViewportSet,
} from './report.js';
import { acquireSlot, type SemaphoreOptions } from './semaphore.js';
import { serveStatic } from './server.js';

export const RUN_TIMEOUT_MS = 10 * 60_000;

export type RunVerifyOptions = ActivityContext & {
  url: string;
  outDir: string;
  viewport: ViewportSet;
  /**
   * `host` (the default): the game mounted through `@gm/host` with the play screen's menu and Pause;
   * `app`: the signed-in app (`app`), the local build standing in for the hosted one; `bare`: the game page alone.
   */
  frame?: 'host' | 'app' | 'bare';
  app?: { url: string; storageState: string };
  /** Retained for callers that supply a title to the host frame. */
  title?: string;
  tier: WebTier;
  rig?: ViewId;
  frames?: number[];
  timeline?: { from: number; to: number; step: number };
  record?: RecordOptions;
  inputs?: InputScript;
  /** Start the game in this declared scenario (`?scenario=`), with `seed` when given. Host and bare frames only. */
  scenario?: string;
  seed?: number;
  /** Seconds of play to step tick by tick on the primary viewport, writing `probes()` per tick to probe-trace.csv. */
  probeTrace?: number;
  budgets?: TierBudgetOverrides;
  software: boolean;
  runId?: string;
  /** ffmpeg binary (tests point it at a missing one). */
  ffmpeg?: string;
  slots?: SemaphoreOptions;
  timeoutMs?: number;
  readyTimeoutMs?: number;
  warn?: (line: string) => void;
};

export type RunVerifyResult = { report: VerifyReport; reportPath: string; ffmpegMissing: boolean };

/** dist/shell, found from the package root so the tests' src/ build resolves it too. */
const SHELL_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'shell');

/** The game URL with `?scenario=` and `?seed=` set; the host frame passes the query on to the game. */
export function scenarioUrl(url: string, scenario?: string, seed?: number): string {
  if (scenario === undefined && seed === undefined) return url;
  const target = new URL(url);
  if (scenario !== undefined) target.searchParams.set('scenario', scenario);
  if (seed !== undefined) target.searchParams.set('seed', String(seed));
  return target.href;
}

export function newRunId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

async function lazyBytes(
  game: OpenedGame,
  url: string,
  tier: WebTier,
  requested: Set<string>,
  brokerRoot?: URL,
): Promise<number | undefined> {
  const manifestUrl = new URL('assets/manifest.json', url).href;
  let raw: unknown;
  try {
    const response = await game.page.request.get(manifestUrl, { failOnStatusCode: false });
    raw = response.ok() ? await response.json() : null;
  } catch {
    raw = null;
  }
  const parsed = assetManifestSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const files = new Set<string>();
  for (const asset of Object.values(parsed.data.assets)) {
    const file = asset.file[tier] ?? asset.file['*'];
    if (file) files.add(file);
  }
  // Cache-plan entries include companion files, including those also used by another tier.
  let hasPlan = false;
  try {
    const response = await game.page.request.get(new URL('assets/cache-plan.json', url).href);
    const plan = cachePlanSchema.safeParse(response.ok() ? await response.json() : null);
    if (plan.success) {
      hasPlan = true;
      for (const entry of plan.data.entries) {
        if (entry.tiers.includes('*') || entry.tiers.includes(tier)) files.add(entry.url);
      }
    }
  } catch {
    /* Older builds may not have a cache plan. */
  }
  if (!hasPlan) {
    // Without tier metadata, companion files cannot be assigned to this tier reliably.
    if (Object.keys(parsed.data.files).some((file) => !files.has(file))) return undefined;
  }
  let total = 0;
  const root = new URL('.', game.game.url());
  const assets = new URL('assets/', root);
  for (const file of files) {
    const asset = new URL(file, assets);
    if (requested.has(asset.origin + asset.pathname)) continue;
    if (brokerRoot && asset.origin === root.origin) {
      const path = asset.pathname.startsWith(root.pathname)
        ? asset.pathname.slice(root.pathname.length)
        : /^\/a\/[0-9a-f]{64}\.[a-z0-9]{1,12}$/u.test(asset.pathname)
          ? asset.pathname.slice(1)
          : undefined;
      if (path) {
        try {
          // Match the broker's per-segment encoding of the requested file.
          const encoded = path.split('/').map(decodeURIComponent).map(encodeURIComponent).join('/');
          if (requested.has(brokerRoot.href + encoded)) continue;
        } catch {
          // An invalid escape cannot match a broker request.
        }
      }
    }
    total += parsed.data.files[file]?.bytes ?? 0;
  }
  return total;
}

/**
 * One verify run: opens the game per viewport, writes stills under `<out>/<viewport>/`, the timeline and clip once
 * (on the phone when the set has it, else the last), replays `--inputs`, measures budgets and probes, and always writes
 * `<out>/report.json` — with `verdict: "error"` and `error` when anything failed. Holds one host capture slot.
 */
export async function runVerify(options: RunVerifyOptions): Promise<RunVerifyResult> {
  const startedAt = new Date().toISOString();
  const runId = options.runId ?? newRunId();
  const outDir = options.outDir;
  const warn = options.warn ?? (() => {});
  const collector = new ConsoleCollector();
  const unchecked = new Set<string>(ALWAYS_UNCHECKED);
  const frames: VerifyReport['frames'] = [];
  const measured: Measured = {};
  let renderer = 'unknown';
  let software = options.software;
  let timelinePath: string | undefined;
  let clipPath: string | undefined;
  let probeTracePath: string | undefined;
  let probes: VerifyReport['probes'] = {};
  let textState: unknown;
  let error: string | undefined;
  let ffmpegMissing = false;
  let browser: Browser | undefined;
  let timedOut = false;
  let shellServer: Awaited<ReturnType<typeof serveStatic>> | undefined;
  let lazy: number | undefined;
  let incompleteDownloads = false;
  const frame = options.frame ?? 'host';

  playtesting(options, 'start');
  let slot: Awaited<ReturnType<typeof acquireSlot>> | undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    if (!webTierSchema.safeParse(options.tier).success)
      throw new Error('web verification tier must be desktop, mobile, or low');
    slot = await acquireSlot(options.slots);
    timer = setTimeout(() => {
      timedOut = true;
      void browser?.close();
    }, options.timeoutMs ?? RUN_TIMEOUT_MS);
    if (frame === 'app' && (options.scenario !== undefined || options.seed !== undefined))
      throw new Error('a scenario or seed needs the host or bare frame');
    const url = scenarioUrl(options.url, options.scenario, options.seed);
    browser = await launch(options.software);
    let shell: AppFrame | undefined;
    if (frame === 'host') {
      shellServer = await serveStatic(SHELL_DIR);
      shell = { url: hostFrameUrl(shellServer.url, url, options.tier, options.title ?? '') };
    } else if (frame === 'app') {
      if (!options.app) throw new Error('the app frame needs an app URL and a storage state');
      shell = { ...options.app, localUrl: options.url };
    }
    const viewports = viewportsOf(options.viewport);
    const primary = viewports.includes('phone') ? 'phone' : viewports.at(-1);
    for (const viewport of viewports) {
      const last = viewport === primary;
      const requests: Request[] = [];
      const pending = new Set<Request>();
      const failed: Request[] = [];
      const game = await openGame(browser, url, {
        viewport,
        tier: options.tier,
        rig: options.rig,
        console: collector,
        onRequest: (request) => pending.add(request),
        onRequestFinished: (request) => {
          pending.delete(request);
          requests.push(request);
        },
        onRequestFailed: (request) => {
          pending.delete(request);
          failed.push(request);
        },
        readyTimeoutMs: options.readyTimeoutMs,
        ...(shell ? { app: shell } : {}),
      });
      try {
        renderer = game.renderer;
        software = game.software;
        if (!game.hooks.exact) unchecked.add('exact frame times');
        if (!(await checkScenario(game.hooks, options.scenario))) unchecked.add('scenario started');
        const dir = join(outDir, viewport);
        let times = options.frames ?? [];
        let recordOptions = options.record;
        if (software) {
          if (times.length > SOFTWARE_MAX_FRAMES) {
            warn(`software renderer ${renderer}: capping --frames at ${SOFTWARE_MAX_FRAMES}`);
            times = times.slice(0, SOFTWARE_MAX_FRAMES);
          }
          if (recordOptions && recordOptions.seconds > SOFTWARE_MAX_RECORD_S) {
            warn(`software renderer ${renderer}: capping --record at ${SOFTWARE_MAX_RECORD_S} s`);
            recordOptions = { ...recordOptions, seconds: SOFTWARE_MAX_RECORD_S };
          }
        }
        for (const [i, path] of (await stills(game.hooks, times, dir)).entries())
          frames.push({ t: times[i], path: relativeTo(outDir, path), viewport });
        if (last && options.timeline) {
          let tl = timelineTimes(options.timeline);
          if (software && tl.length > SOFTWARE_MAX_FRAMES) {
            warn(`software renderer ${renderer}: capping the timeline at ${SOFTWARE_MAX_FRAMES} frames`);
            tl = tl.slice(0, SOFTWARE_MAX_FRAMES);
          }
          const path = join(dir, 'timeline.png');
          await timeline(game.hooks, tl, path, options.ffmpeg);
          timelinePath = relativeTo(outDir, path);
        }
        if (last && recordOptions) {
          const path = join(dir, 'run.mp4');
          await record(game.hooks, recordOptions, path, options.ffmpeg);
          clipPath = relativeTo(outDir, path);
        }
        const info = await game.hooks.info();
        if (info) {
          measured.drawCalls = Math.max(measured.drawCalls ?? 0, info.calls ?? 0);
          measured.triangles = Math.max(measured.triangles ?? 0, info.triangles ?? 0);
          if (info.textureBytes !== undefined)
            measured.textureBytes = Math.max(measured.textureBytes ?? 0, info.textureBytes);
        }
        const mainFrame = game.page.mainFrame();
        const gameFrame = game.game === game.page ? mainFrame : game.game;
        const scope = frame === 'app' && AUTHENTICATED_FRAME.exec(new URL(game.game.url()).pathname);
        const brokerRoot = scope
          ? new URL(`/api/v1/artifacts/bytes/${scope[1]}/${scope[2]}/`, game.page.url())
          : undefined;
        const belongsToGame = (request: Request): boolean => {
          try {
            let frame = request.frame();
            if (brokerRoot && frame === mainFrame) {
              const target = new URL(request.url());
              if (target.origin === brokerRoot.origin && target.pathname.startsWith(brokerRoot.pathname)) return true;
            }
            while (frame) {
              if (frame === gameFrame) return true;
              const parent = frame.parentFrame();
              if (!parent) break;
              frame = parent;
            }
          } catch {
            /* Requests without a frame cannot be attributed safely. */
            incompleteDownloads = true;
          }
          return false;
        };
        const snapshot = requests.filter(belongsToGame);
        const pendingGame = [...pending].filter(belongsToGame);
        const failedGame = failed.filter(belongsToGame);
        if (pendingGame.length || failedGame.length) incompleteDownloads = true;
        const sizes = await Promise.all(snapshot.map((request) => request.sizes().catch(() => undefined)));
        const bytes = sizes.reduce(
          (sum, size) => sum + Math.max(0, size?.responseBodySize ?? 0) + Math.max(0, size?.responseHeadersSize ?? 0),
          0,
        );
        const largest = bytes >= (measured.downloadBytes ?? 0);
        measured.downloadBytes = Math.max(measured.downloadBytes ?? 0, bytes);
        if (sizes.some((size) => !size || size.responseBodySize < 0 || size.responseHeadersSize < 0))
          incompleteDownloads = true;
        if (largest) {
          lazy = await lazyBytes(
            game,
            options.url,
            options.tier,
            new Set(
              [...snapshot, ...pendingGame, ...failedGame].map((request) => {
                const url = new URL(request.url());
                return url.origin + url.pathname;
              }),
            ),
            brokerRoot,
          );
        }
        if (last) {
          if (options.probeTrace) {
            const rows = await traceProbes(game.hooks, options.probeTrace, options.inputs);
            writeFileSync(join(outDir, 'probe-trace.csv'), probeCsv(rows));
            probeTracePath = 'probe-trace.csv';
          } else if (options.inputs) await replayInputs(game.hooks, options.inputs);
          textState = await game.hooks.text();
          probes = await game.hooks.probes();
        }
      } finally {
        await game.close();
      }
    }
  } catch (caught) {
    if (caught instanceof FfmpegMissingError) ffmpegMissing = true;
    error =
      browser && (await pageExceededMemory(browser))
        ? 'page exceeded 4 GB'
        : timedOut
          ? `timed out after ${options.timeoutMs ?? RUN_TIMEOUT_MS} ms`
          : caught instanceof Error
            ? caught.message
            : String(caught);
  } finally {
    if (timer) clearTimeout(timer);
    if (browser && (await pageExceededMemory(browser))) error = 'page exceeded 4 GB';
    await browser?.close().catch(() => {});
    await shellServer?.close();
    slot?.release();
  }

  // Completed responses are a lower bound even when another request is incomplete.
  // Preserve a definite over-budget result instead of turning it into a pass.
  if (incompleteDownloads && measureBudgets(options.tier, measured, options.budgets).downloadBytes[2] !== 'over')
    delete measured.downloadBytes;
  const budgets = error ? unknownBudgets() : measureBudgets(options.tier, measured, options.budgets);
  if (incompleteDownloads) unchecked.add('incomplete download requests');
  if (budgets.downloadBytes[2] === 'unknown') unchecked.add('download size');
  if (budgets.drawCalls[2] === 'unknown') unchecked.add('draw calls');
  if (budgets.textureBytes[2] === 'unknown') unchecked.add('texture memory');
  const consoleEntries = collector.list();
  const report: VerifyReport = {
    runId,
    ...(options.jobId ? { jobId: options.jobId } : {}),
    ...(options.aiurIssue !== undefined ? { aiurIssue: options.aiurIssue } : {}),
    renderer,
    software,
    viewport: options.viewport,
    frame,
    tier: options.tier,
    ...(options.rig ? { rig: options.rig } : {}),
    frames,
    ...(timelinePath ? { timeline: timelinePath } : {}),
    ...(clipPath ? { clip: clipPath } : {}),
    ...(probeTracePath ? { probeTrace: probeTracePath } : {}),
    console: consoleEntries,
    budgets,
    ...(lazy !== undefined ? { lazyBytes: lazy } : {}),
    probes,
    clients: 1,
    seats: [],
    unchecked: [...unchecked],
    verdict:
      error === 'page exceeded 4 GB'
        ? 'fail'
        : error
          ? 'error'
          : incompleteDownloads
            ? 'fail'
            : verdictFor({ budgets, console: consoleEntries }),
    ...(error ? { error } : {}),
    startedAt,
    endedAt: new Date().toISOString(),
    gmVerifyVersion: GM_VERIFY_VERSION,
  };
  const reportPath = writeReport(outDir, report);
  if (textState !== null && textState !== undefined)
    writeFileSync(join(outDir, 'state.json'), `${JSON.stringify(textState, null, 2)}\n`);
  playtesting(options, 'end');
  return { report, reportPath, ffmpegMissing };
}
