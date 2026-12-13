import { mkdir, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Browser, BrowserContext, Frame, Page } from 'playwright';

import { gameFrame, hostFrameUrl } from '../browser.js';
import { ConsoleCollector } from '../console.js';
import { installFakePad } from '../handheld/pad.js';
import { fill, type SoloJourney } from '../qa/journey.js';
import { errorText, gotoBuild, OPEN_TIMEOUT_MS, watchConsole } from '../qa/open.js';
import { Player, type StepResult } from '../qa/player.js';
import { redactCapabilities } from '../qa/redact.js';
import { serveStatic } from '../server.js';
import { profileBudgetResults } from './budget.js';
import { validateProfileJourney, type ProfileLaunchConfig } from './config.js';
import { installProfileProbe, measureProfile } from './measure.js';

const PRELUDE_URL = '/__ogm-profile-mini.js';
export const PROFILE_REPORT = 'profile-report.json';

type Viewport = { width: number; height: number };
type Network = 'offline' | 'online';

type Geometry = {
  heapBytes: number | null;
  decodedImagesBytes: number;
  decodedAudioBytes: number;
  workingSetBytes: number | null;
  glyphPx: number | null;
};

type ProfileLane = {
  viewport: Viewport;
  network: Network;
  booted: boolean;
  verdict: 'pass' | 'fail';
  steps: StepResult[];
  skipped: number;
  still: string | null;
  console: ReturnType<ConsoleCollector['list']>;
  errors: string[];
  warnings: string[];
  unchecked: string[];
  smallestGlyphPx: number | null;
  peak: Geometry | null;
};

export type ProfileReport = {
  profile: ProfileLaunchConfig['profile'];
  game: string;
  journey: string;
  verdict: 'pass' | 'fail';
  controller: { id: string; profile: string; faceLabels: ProfileLaunchConfig['faceLabels'] };
  cpuRate: number;
  miniPrelude: boolean;
  budgetLimits: { bundle: number | null; peak: number | null; decodedAudio: number | null };
  bundleBytes: number;
  smallestGlyphPx: number | null;
  peakBytes: number | null;
  lanes: ProfileLane[];
  errors: string[];
  warnings: string[];
};

type ProfileOptions = {
  dist: string;
  outDir: string;
  game: string;
  title: string;
  config: ProfileLaunchConfig;
  journey: SoloJourney;
  /** A local browser-ready Mini prelude supplied by the build. */
  miniPrelude?: string;
  standalone?: boolean;
  readyTimeoutMs?: number;
};

async function bundleBytes(root: string): Promise<number> {
  let bytes = 0;
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`profile build contains a symbolic link: ${relative(root, path)}`);
    if (entry.isFile()) bytes += (await stat(path)).size;
  }
  return bytes;
}

/** Only the two loopback artifact origins can provide installed files, even after Chromium goes offline. */
async function mountInstalledBuild(
  context: BrowserContext,
  gameOrigin: string,
  hostOrigin: string,
  blocked: Set<string>,
  miniPrelude: string | undefined,
) {
  await context.routeWebSocket('**/*', async (socket) => {
    blocked.add(new URL(socket.url()).origin);
    await socket.close();
  });
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if ((url.origin !== gameOrigin && url.origin !== hostOrigin) || !['GET', 'HEAD'].includes(request.method())) {
      blocked.add(url.origin);
      await route.abort();
      return;
    }
    if (miniPrelude !== undefined && url.origin === gameOrigin && url.pathname === PRELUDE_URL) {
      await route.fulfill({ contentType: 'text/javascript', body: miniPrelude });
      return;
    }
    try {
      const response = await fetch(url, {
        method: request.method(),
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
      const headers = new Headers(response.headers);
      headers.delete('content-length');
      let body: string | Buffer = Buffer.from(await response.arrayBuffer());
      if (
        miniPrelude !== undefined &&
        url.origin === gameOrigin &&
        headers.get('content-type')?.includes('text/html')
      ) {
        const prelude = `<script src="${PRELUDE_URL}"></script>`;
        const html = body.toString('utf8');
        body = /^\s*<!doctype[^>]*>/iu.test(html)
          ? html.replace(/^\s*<!doctype[^>]*>/iu, (doctype) => `${doctype}${prelude}`)
          : `${prelude}${html}`;
      }
      await route.fulfill({ status: response.status, headers: Object.fromEntries(headers), body });
    } catch {
      await route.abort().catch(() => undefined);
    }
  });
}

async function runLane(
  browser: Browser,
  options: ProfileOptions,
  viewport: Viewport,
  network: Network,
  gameUrl: string,
  shellUrl?: string,
): Promise<ProfileLane> {
  const { config, journey } = options;
  const label = `${viewport.width}x${viewport.height}-${network}`;
  const dir = join(options.outDir, label);
  await mkdir(dir, { recursive: true });
  const context = await browser.newContext({ ...config.context, viewport, serviceWorkers: 'block' });
  const collector = new ConsoleCollector();
  const blocked = new Set<string>();
  const errors: string[] = [];
  const unchecked: string[] = [];
  const steps: StepResult[] = [];
  let still: string | null = null;
  let booted = false;
  let peak: Geometry | null = null;
  let smallestGlyphPx: number | null = null;
  let lastBytes: number | null = null;
  let peakDecodedAudioBytes = 0;
  try {
    const gameOrigin = new URL(gameUrl).origin;
    const hostOrigin = new URL(shellUrl ?? gameUrl).origin;
    await mountInstalledBuild(context, gameOrigin, hostOrigin, blocked, options.miniPrelude);
    await context.addInitScript(installFakePad, config.pad);
    await context.addInitScript(installProfileProbe);
    const page = await context.newPage();
    watchConsole(page, collector);
    if (config.profile === 'mini') {
      const hasWebGl = await page.evaluate(() => document.createElement('canvas').getContext('webgl2') !== null);
      if (hasWebGl) throw new Error('Mini Chromium must start with WebGL disabled');
    }
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: config.cpuRate });
    await cdp.send('Performance.enable');
    const timeoutMs = options.readyTimeoutMs ?? OPEN_TIMEOUT_MS;
    const open = await gotoBuild(page, shellUrl ?? gameUrl, { timeout: timeoutMs });
    if (open) throw new Error(open);
    const mountedGame = async () => {
      await page.waitForFunction(() => Reflect.get(window, '__gmBootReady') === true, null, { timeout: timeoutMs });
      return gameFrame(page, hostOrigin, timeoutMs);
    };
    const target = shellUrl ? await mountedGame() : undefined;
    let game: Page | Frame = target ?? page;
    const player = new Player(page, dir, {
      label: 'profile',
      touch: false,
      padSpec: config.pad,
      target,
      vars: { url: shellUrl ?? gameUrl },
    });
    await player.expect({ do: 'expect', pixels: 'nonblank', timeoutMs });
    booted = true;
    if (network === 'offline') {
      await context.setOffline(true);
      // Keep the renderer's connection state offline across a new document as well as the network context.
      await cdp.send('Network.overrideNetworkState', {
        offline: true,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
        connectionType: 'none',
      });
    }

    const sample = async () => {
      const measured = await measureProfile(cdp, page, game);
      if (measured.glyphPx !== null) smallestGlyphPx = Math.min(smallestGlyphPx ?? Infinity, measured.glyphPx);
      if (measured.workingSetBytes !== null && measured.workingSetBytes > (lastBytes ?? -1)) {
        peak = measured;
        lastBytes = measured.workingSetBytes;
      }
      peakDecodedAudioBytes = Math.max(peakDecodedAudioBytes, measured.decodedAudioBytes);
    };
    await sample();
    for (const [index, step] of journey.steps.entries()) {
      const input = step.do === 'goto' ? { ...step, url: new URL(fill(step.url, player.vars), page.url()).href } : step;
      if (input.do === 'goto' && new URL(input.url).origin !== hostOrigin) {
        throw new Error('profile navigation must stay on the installed host');
      }
      const result = await player.run(input, index);
      steps.push(result);
      if (result.ok && input.do === 'goto' && shellUrl) {
        game = await mountedGame();
        player.retarget(game);
      }
      result.shot = join(label, result.shot ?? (await player.shot(`step-${index + 1}`)));
      await sample();
      if (!result.ok) break;
    }
    still = join(label, await player.shot('viewport'));
  } catch (error) {
    errors.push(errorText(error));
  } finally {
    await context.close();
  }

  const glyphFloor = config.profile === 'deck' ? 9 : 16;
  if (smallestGlyphPx === null) unchecked.push('no measurable DOM or canvas glyphs');
  else if (smallestGlyphPx < glyphFloor)
    errors.push(`smallest glyph is ${smallestGlyphPx}px (minimum ${glyphFloor}px)`);
  if (lastBytes === null) unchecked.push('Chromium heap measurement unavailable');
  const budget = profileBudgetResults(config, {
    peak: lastBytes ?? undefined,
    decodedAudio: peakDecodedAudioBytes,
  });
  errors.push(...budget.errors);
  for (const origin of blocked) errors.push(`blocked request outside the installed build: ${origin}`);
  const consoleEntries = collector.list();
  const passed =
    booted &&
    steps.length === journey.steps.length &&
    steps.every((step) => step.ok) &&
    errors.length === 0 &&
    !consoleEntries.some((entry) => entry.level === 'error');
  return {
    viewport,
    network,
    booted,
    verdict: passed ? 'pass' : 'fail',
    steps,
    skipped: journey.steps.length - steps.length,
    still,
    console: consoleEntries,
    errors,
    warnings: budget.warnings,
    unchecked,
    smallestGlyphPx,
    peak,
  };
}

export async function verifyProfile(browser: Browser, options: ProfileOptions): Promise<ProfileReport> {
  const { config, journey } = options;
  validateProfileJourney(journey, config);
  const dist = await realpath(options.dist);
  const out = relative(dist, resolve(options.outDir));
  if (!out || (!isAbsolute(out) && out !== '..' && !out.startsWith(`..${sep}`)))
    throw new Error('profile output must be outside the build');
  const bytes = await bundleBytes(dist);
  const { errors, warnings } = profileBudgetResults(config, { bundle: bytes });
  const lanes: ProfileLane[] = [];
  const game = await serveStatic(dist, { game: !options.standalone });
  let shell: Awaited<ReturnType<typeof serveStatic>> | undefined;
  try {
    if (!options.standalone) shell = await serveStatic(fileURLToPath(new URL('../../dist/shell/', import.meta.url)));
    const host = shell && hostFrameUrl(shell.url, game.url, config.tier, options.title);
    for (const viewport of config.screens) {
      for (const network of config.networks)
        lanes.push(await runLane(browser, options, viewport, network, game.url, host));
    }
  } finally {
    await shell?.close();
    await game.close();
  }
  const glyphs = lanes.flatMap((lane) => (lane.smallestGlyphPx === null ? [] : [lane.smallestGlyphPx]));
  const peaks = lanes.flatMap((lane) => (lane.peak?.workingSetBytes == null ? [] : [lane.peak.workingSetBytes]));
  const report: ProfileReport = redactCapabilities({
    profile: config.profile,
    game: options.game,
    journey: journey.name,
    verdict: errors.length === 0 && lanes.every((lane) => lane.verdict === 'pass') ? 'pass' : 'fail',
    controller: { id: config.pad.id, profile: config.inputProfile, faceLabels: config.faceLabels },
    cpuRate: config.cpuRate,
    miniPrelude: options.miniPrelude !== undefined,
    budgetLimits: {
      bundle: Number.isFinite(config.limits.bundle) ? config.limits.bundle : null,
      peak: Number.isFinite(config.limits.peak) ? config.limits.peak : null,
      decodedAudio: Number.isFinite(config.limits.decodedAudio) ? config.limits.decodedAudio : null,
    },
    bundleBytes: bytes,
    smallestGlyphPx: glyphs.length ? Math.min(...glyphs) : null,
    peakBytes: peaks.length ? Math.max(...peaks) : null,
    lanes,
    errors,
    warnings,
  });
  await mkdir(options.outDir, { recursive: true });
  await writeFile(join(options.outDir, PROFILE_REPORT), `${JSON.stringify(report, null, 2)}\n`);
  return report;
}
