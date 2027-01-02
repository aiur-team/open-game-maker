import { resolve } from 'node:path';

import { webTierSchema } from '@ogm/contracts';
import { isLoopbackUrl } from '@ogm/gm-verify/server';

import { gameFolder } from '../../capture-folders.js';
import { EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { printJson } from '../../context.js';
import { loadBudgetOverrides, niceCapture } from '../run/index.js';

const BROWSERS = ['chromium', 'webkit'] as const;

type Verify = typeof import('@ogm/gm-verify');

export const command: GmCommand = {
  name: 'perf',
  summary: 'measure phone-profile load time and resource budgets, or with --frames the frame cadence and hitches',
  usage: '[--url loopback] [--device iphone13] [--cpu 4] | --frames [--scenario name] [--browser webkit]',
  example: 'perf --frames --scenario boss --browser webkit --seconds 30',
  flags: {
    url: { type: 'string', help: 'loopback game URL; otherwise serve ./dist' },
    device: { type: 'string', default: 'iphone13', help: 'Playwright device name or iphone13' },
    cpu: { type: 'number', help: 'CDP CPU throttle rate (Chromium only); default 4, or 1 with --frames' },
    tier: { type: 'string', default: 'mobile', help: 'mobile, desktop or low budget' },
    record: { type: 'string', help: 'directory for the load video and load.log' },
    budgets: { type: 'string', help: 'calibration budget overrides JSON' },
    frames: { type: 'boolean', default: false, help: 'record frame intervals instead of load time' },
    scenario: { type: 'string', help: 'with --frames, the ?scenario= to open' },
    browser: { type: 'string', default: 'chromium', help: 'with --frames, chromium or webkit' },
    seconds: { type: 'number', default: 20, help: 'with --frames, seconds recorded' },
    warmup: { type: 'number', default: 5, help: 'with --frames, seconds before recording starts' },
    budget: { type: 'string', default: '33.3', help: 'with --frames, the p95 frame budget in ms' },
    hitch: { type: 'number', default: 50, help: 'with --frames, a frame longer than this (ms) is a hitch' },
    viewport: { type: 'string', default: '390x844', help: 'with --frames, WxH CSS pixels' },
    'quiet-wait': {
      type: 'number',
      default: 300,
      help: 'with --frames, seconds to wait for host load to fall to 1 per core before measuring',
    },
  },
  async run(ctx, args, flags) {
    if (args.length > 0) throw new UsageError(`unexpected argument ${args[0]}`, 'gm help perf');
    const cpu = flags.cpu as number | undefined;
    if (cpu !== undefined && cpu < 1) throw new UsageError('--cpu must be at least 1', 'gm perf --cpu 4');
    const supplied = typeof flags.url === 'string' ? flags.url : undefined;
    if (supplied && !isLoopbackUrl(supplied))
      throw new UsageError('--url is loopback only', 'gm perf --url http://127.0.0.1:8000/');
    if (flags.frames) return frames(ctx, flags, supplied, cpu ?? 1);
    if (typeof flags.browser === 'string' && flags.browser !== 'chromium')
      throw new UsageError('--browser applies to --frames only', 'gm perf --frames --browser webkit');
    const parsedTier = webTierSchema.safeParse(flags.tier);
    if (!parsedTier.success) throw new UsageError('--tier must be mobile, desktop or low', 'gm perf --tier mobile');
    const tier = parsedTier.data;
    const verify = await import('@ogm/gm-verify');
    const budgetOverrides = loadBudgetOverrides(ctx, flags.budgets, verify.readBudgetOverrides, 'perf');

    niceCapture();
    const server = supplied ? undefined : await serveDist(ctx, verify);
    const url = supplied ?? server!.url;
    let browser: Awaited<ReturnType<typeof verify.launch>> | undefined;
    let slot: Awaited<ReturnType<typeof verify.acquireSlot>> | undefined;
    try {
      slot = await verify.acquireSlot({ runtimeDir: ctx.config.runtimeDir });
      browser = await verify.launch(ctx.config.verifySoftwareGl);
      const perf = await verify.measureLoad(browser, url, {
        device: flags.device as string,
        cpu: cpu ?? 4,
        tier,
        ...(typeof flags.record === 'string' ? { recordDir: resolve(ctx.cwd, flags.record) } : {}),
      });
      const bytes = verify.totalBytes(perf);
      if (await verify.pageExceededMemory(browser)) {
        ctx.err('page exceeded 4 GB');
        return EXIT.failed;
      }
      const budgets = verify.measureBudgets(
        tier,
        {
          downloadBytes: bytes,
          drawCalls: perf.drawCalls,
          triangles: perf.triangles,
          textureBytes: perf.textureBytes,
        },
        budgetOverrides,
      );
      if (ctx.json) printJson(ctx, { tier, ...perf, budgets });
      else {
        ctx.out(
          `load ${perf.firstMs}ms first  ${perf.cachedMs}ms cached  ${perf.fromNetwork} network  ${perf.fromCache} cache`,
        );
        for (const key of ['downloadBytes', 'drawCalls', 'triangles', 'textureBytes'] as const) {
          const [actual, limit, status] = budgets[key];
          ctx.out(`${key} ${actual} / ${limit} ${status}`);
        }
      }
      return Object.values(budgets).some((budget) => budget[2] === 'over') ? EXIT.failed : EXIT.ok;
    } catch (error) {
      const message =
        browser && (await verify.pageExceededMemory(browser))
          ? 'page exceeded 4 GB'
          : error instanceof Error
            ? error.message
            : String(error);
      if (message.startsWith('unknown device')) throw new UsageError(message, 'gm perf --device iphone13');
      ctx.err(message);
      return EXIT.failed;
    } finally {
      await browser?.close();
      slot?.release();
      await server?.close();
    }
  },
};

async function serveDist(ctx: GmContext, verify: Verify) {
  try {
    return await verify.serveStatic(gameFolder(ctx.cwd, 'dist', 'dist'), { game: true });
  } catch {
    throw new UsageError('no built game in ./dist', 'build the game or pass --url http://127.0.0.1:PORT/');
  }
}

/**
 * Steady frame cadence and hitches on one scenario. A quiet runner: it holds a capture slot, waits for the host's load
 * to fall to 1 per core, and reports `unchecked` (exit 3) when the host was busy at either end, because frame times
 * on a loaded host (WebKit's above all) measure the host. Not niced, unlike captures: a lowered priority is itself
 * a frame-time distortion. Headless numbers are relative: compare before and after on one host.
 */
async function frames(
  ctx: GmContext,
  flags: Record<string, unknown>,
  supplied: string | undefined,
  cpu: number,
): Promise<number> {
  const browserName = flags.browser as string;
  if (!BROWSERS.includes(browserName as (typeof BROWSERS)[number]))
    throw new UsageError('--browser must be chromium or webkit', 'gm perf --frames --browser webkit');
  if (cpu > 1 && browserName !== 'chromium')
    throw new UsageError('--cpu throttling needs --browser chromium', 'gm perf --frames --browser chromium --cpu 4');
  const budgetMs = Number(flags.budget);
  if (!(budgetMs > 0))
    throw new UsageError('--budget must be a positive number of ms', 'gm perf --frames --budget 33.3');
  const viewport = flags.viewport as string;
  if (!/^\d+x\d+$/.test(viewport)) throw new UsageError('--viewport is WxH', 'gm perf --frames --viewport 390x844');
  const seconds = flags.seconds as number;
  if (seconds < 1) throw new UsageError('--seconds must be at least 1', 'gm perf --frames --seconds 20');
  const hitchMs = flags.hitch as number;
  if (hitchMs < 1) throw new UsageError('--hitch must be at least 1 ms', 'gm perf --frames --hitch 50');

  const verify = await import('@ogm/gm-verify');
  const server = supplied ? undefined : await serveDist(ctx, verify);
  const target = new URL(supplied ?? server!.url);
  if (typeof flags.scenario === 'string') target.searchParams.set('scenario', flags.scenario);
  let browser: Awaited<ReturnType<typeof verify.launch>> | undefined;
  let slot: Awaited<ReturnType<typeof verify.acquireSlot>> | undefined;
  try {
    slot = await verify.acquireSlot({ runtimeDir: ctx.config.runtimeDir });
    const before = await verify.waitForQuietHost({ waitMs: (flags['quiet-wait'] as number) * 1000 });
    if (!before.quiet && !ctx.json) ctx.err(`host load ${before.loadPerCore} per core: measuring anyway`);
    browser = await (browserName === 'webkit' ? verify.launchWebkit() : verify.launch(ctx.config.verifySoftwareGl));
    const sample = await verify.measureFrames(browser, target.href, {
      seconds,
      warmupSeconds: flags.warmup as number,
      viewport,
      cpu,
    });
    if (await verify.pageExceededMemory(browser)) {
      ctx.err('page exceeded 4 GB');
      return EXIT.failed;
    }
    const stats = verify.summarizeFrames(sample.intervals, { budgetMs, hitchMs });
    const loadPerCore = Math.max(before.loadPerCore, verify.hostLoadPerCore());
    const busy = loadPerCore > 1;
    const verdict = busy ? 'unchecked' : stats.pass ? 'pass' : 'fail';
    const report = {
      url: target.href,
      browser: browserName,
      cpu,
      viewport,
      budgetMs,
      hitchMs,
      ...stats,
      loadPerCore,
      verdict,
      renderInfo: sample.renderInfo,
      consoleErrors: sample.consoleErrors,
    };
    if (ctx.json) printJson(ctx, report);
    else {
      ctx.out(`${browserName}${cpu > 1 ? ` cpu x${cpu}` : ''} ${viewport}: ${stats.frames} frames, ${stats.fps} fps`);
      ctx.out(
        `p50 ${stats.p50} ms  p95 ${stats.p95} ms (budget ${budgetMs})  p99 ${stats.p99} ms  max ${stats.max} ms`,
      );
      ctx.out(
        `over budget ${stats.overBudget}%  hitches >${hitchMs} ms: ${stats.hitches}${stats.hitches ? ` (worst ${stats.worstHitches.join(', ')})` : ''}`,
      );
      if (sample.renderInfo) ctx.out(`renderInfo ${JSON.stringify(sample.renderInfo)}`);
      if (sample.consoleErrors.length)
        ctx.out(`console errors: ${sample.consoleErrors.length} (first: ${sample.consoleErrors[0]})`);
      ctx.out(busy ? `unchecked: host load ${loadPerCore} per core (above 1); rerun when the host is quiet` : verdict);
    }
    return busy ? EXIT.timeout : stats.pass ? EXIT.ok : EXIT.failed;
  } catch (error) {
    ctx.err(
      browser && (await verify.pageExceededMemory(browser))
        ? 'page exceeded 4 GB'
        : error instanceof Error
          ? error.message
          : String(error),
    );
    return EXIT.failed;
  } finally {
    await browser?.close();
    slot?.release();
    await server?.close();
  }
}
