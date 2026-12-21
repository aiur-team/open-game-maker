import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';

import { EXIT, qaAppOrigin, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { printJson } from '../../context.js';
import {
  BLANK_STDDEV,
  expectsHostStick,
  firstTapPath,
  frameStddev,
  hasTapPath,
  installPlayTrace,
  type PlayManifest,
  type PlayTraceEntry,
} from '../../qa-play-check.js';
import {
  apiRestartedDuring,
  HEALTH_DEVICES,
  HEALTH_ROLES,
  drainHealthResponseReadings,
  dragHealthStick,
  expectedHealthHttpError,
  healthCaptureFrame,
  healthChromiumArgs,
  healthFrameReady,
  healthFreshSignInPath,
  healthMenuError,
  healthAssetFailure,
  healthResource,
  healthRequestFailure,
  healthRoleMatches,
  healthFrameBuildMatches,
  recordCaptureInterval,
  capturesStarved,
  redactHealthText,
  USER_AGENTS,
  type CaptureInterval,
} from '../../qa-health-check.js';
import { readEnvFile } from '../publish/index.js';
import {
  observeGameFrameFaults,
  OPTIONAL_BUILD_CACHE_PLAN,
  scopedPlayAssetRequestFile,
  scopedPlayDocument,
  scopedPlayTarget,
} from '../../qa-play-route.js';
import { tapGameStep } from '../../qa-tap-path.js';
import { healthChromiumDns } from '../../qa-health-dns.js';
import { measureBlankFrameRate, measureRenderedFrameRate } from '../../qa-frame-control.js';
import { qaBrowserCache } from '../../qa.js';
import { watchTransfer, type QaTransfer } from '../../qa-transfer.js';
import { samplePlayFrames } from '../../qa-play-frame-rate.js';
import { measureScopedConcurrentFrames, sampleCanvasFrames } from '../../qa-concurrent-frame-control.js';

type Device = keyof typeof USER_AGENTS;

async function bounded<T>(promise: Promise<T>, milliseconds: number, stage: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${stage} timed out`)), milliseconds);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** A fresh phone context; the Android check keeps its HTTP cache per session file when the host asks for it. */
function openHealthContext(
  verify: typeof import('@ogm/gm-verify'),
  browser: Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>,
  device: Device,
  deviceScaleFactor: number,
  ctx: GmContext,
  sessionFile: string,
) {
  const options = {
    viewport: { width: 390, height: 844 },
    // Keep the CSS viewport while avoiding software WebKit's DPR 3 compositing starvation.
    deviceScaleFactor,
    isMobile: true,
    hasTouch: true,
    userAgent: USER_AGENTS[device],
    serviceWorkers: 'block' as const,
  };
  const cache = qaBrowserCache(ctx, basename(sessionFile, '.env'));
  return bounded(verify.openQaContext(browser, options, cache), 60_000, 'browser context');
}

export const command: GmCommand = {
  name: 'qa health-check',
  summary: 'open a published game from its real signed-in tile on a mobile browser',
  usage:
    '<game id> <build id> --role <owner|player|maker|admin> --device <iphone|android> --out <dir> [--expect-build] [--app <origin>]',
  flags: {
    role: { type: 'string', help: 'role session to use' },
    device: { type: 'string', help: 'iphone WebKit or android Chromium' },
    out: { type: 'string', help: 'failure still and diagnostic report directory' },
    'expect-build': { type: 'boolean', help: 'require the selected build to match the supplied build id' },
    app: { type: 'string', help: 'app origin to open instead of the QA origin (the tailnet preview)' },
  },
  async run(ctx, args, flags) {
    const [gameId, buildId] = args;
    const role = flags.role as string;
    const device = flags.device as Device;
    if (
      args.length !== 2 ||
      !gameId ||
      !buildId ||
      ![gameId, buildId].every((id) => /^[A-Za-z0-9_-]+$/u.test(id)) ||
      !HEALTH_ROLES.some((item) => item === role) ||
      !HEALTH_DEVICES.some((item) => item === device) ||
      typeof flags.out !== 'string'
    )
      throw new UsageError('game, build, role, device and output are required', 'gm help qa health-check');
    const out = resolve(ctx.cwd, flags.out);
    mkdirSync(out, { recursive: true });
    const failures: string[] = [];
    const consoleLog: string[] = [];
    const network: string[] = [];
    const httpErrors: string[] = [];
    const httpResponses: {
      url: string;
      method: string;
      status: number;
      errorCode?: string;
      optional?: boolean;
      authenticatedMissing?: boolean;
    }[] = [];
    const responseReadings: Promise<void>[] = [];
    const markResponseOverflow = () => {
      if (!failures.includes('health response collection exceeded limit'))
        failures.push('health response collection exceeded limit');
    };
    const drainResponses = async () => {
      if (!(await drainHealthResponseReadings(responseReadings))) markResponseOverflow();
    };
    let resourceConsoleErrors = 0;
    let trace: PlayTraceEntry[] = [];
    let observedBuild: string | undefined;
    let observedBuildMatches: boolean | undefined;
    const observedReleaseIds = new Set<string>();
    const missingBuildFiles = new Set<string>();
    const gameFrameFaults = new Set<string>();
    let buildDocumentLoaded = false;
    let releaseTransportFailed = false;
    let actualRole: string | undefined;
    let sessionUserHash: string | undefined;
    let missingQaInvite = false;
    let hostInconclusive = false;
    const emulatedDeviceScaleFactor = device === 'iphone' ? 1 : 2.75;
    const frameControl: { blank?: number; rendered?: number; postBlank?: number; postRendered?: number } = {};
    let concurrentFrames: Awaited<ReturnType<typeof measureScopedConcurrentFrames>> | undefined;
    let concurrentProbe: Promise<NonNullable<typeof concurrentFrames>> | undefined;
    let sampleGameFrames: (() => Promise<number>) | undefined;
    let gameTapTimedOut = false;
    let gameFrames: number | undefined;
    let gameFrameSample: 'timeout' | 'other' | undefined;
    const captureIntervals: CaptureInterval[] = [];
    let frameReadiness:
      | {
          iframeVisible: boolean | null;
          canvasCount?: number;
          loadingVisible?: boolean | null;
          spreads?: (number | null)[];
          captureErrors?: ('timeout' | 'other' | null)[];
        }
      | undefined;
    let gamesHostMapping: { hostname: string; address: string } | undefined;
    const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
    const api = readEnvFile(join(envDir, 'api.env'));
    const perGame = join(envDir, `qa-health-${role}-${gameId}.env`);
    const shared = join(envDir, `qa-health-${role}.env`);
    const sessionFile = role === 'owner' && existsSync(shared) ? shared : existsSync(perGame) ? perGame : shared;
    const session = readEnvFile(sessionFile);
    const app = qaAppOrigin({ ...ctx.env, OGM_ENV_DIR: envDir }, typeof flags.app === 'string' ? flags.app : undefined);
    const games = api.OGM_GAMES_ORIGIN?.replace(/\/$/u, '');
    const safeText = (value: string) => {
      const withoutSession = session.OGM_QA_SESSION_COOKIE
        ? value.replaceAll(session.OGM_QA_SESSION_COOKIE, '<redacted>')
        : value;
      return redactHealthText(withoutSession).replace(/https?:\/\/[^\s)]+/gu, (url) => healthResource(url));
    };
    let httpRecorded = false;
    const recordHttpFailures = () => {
      if (httpRecorded) return;
      httpRecorded = true;
      for (const response of httpResponses) {
        if (
          !response.optional &&
          !expectedHealthHttpError(
            role,
            response.method,
            response.url,
            app ?? '',
            response.status,
            gameId,
            api.OGM_ARTIFACT_RELEASE_GATE === 'true' || api.OGM_ARTIFACT_RELEASE_GATE === '1',
            actualRole,
            response.errorCode,
          )
        ) {
          const failure =
            healthAssetFailure(
              response.url,
              response.authenticatedMissing ? (app ?? '') : (games ?? ''),
              response.status,
            ) ?? `HTTP ${response.status} ${healthResource(response.url)}`;
          if (failures.length < 100) failures.push(failure);
        }
      }
    };
    let apiRestartedAtMs: number | undefined;
    let transfer: QaTransfer | undefined;
    const finish = () => {
      recordHttpFailures();
      const safeFailures = failures.map(safeText);
      const inconclusive =
        apiRestartedAtMs !== undefined ||
        (hostInconclusive &&
          failures.every((failure) =>
            /^(?:inconclusive: host frame control failed or fell below 20 fps|inconclusive: host frame starvation \(game \d+ frames in 3 s\)|inconclusive: host capture starvation \(\d+ canvas captures timed out\)|game did not reach a ready first frame|locator\.tap: Timeout \d+ms exceeded\.?|browser (?:context )?did not close)$/u.test(
              failure,
            ),
          ));
      const safeConsole = consoleLog.map(safeText);
      const safeNetwork = network.map(safeText);
      const safeHttpErrors = httpErrors.map(safeText);
      const safeTrace = trace.map((entry) => ({ ...entry, t: safeText(entry.t) }));
      writeFileSync(
        join(out, 'health-check.json'),
        `${JSON.stringify({ gameId, buildId, observedBuild, observedBuildMatches, observedReleaseIds: [...observedReleaseIds], missingBuildFiles: [...missingBuildFiles], gameFrameFaults: [...gameFrameFaults], buildDocumentLoaded, releaseTransportFailed, role, actualRole, sessionUserHash, missingQaInvite, device, emulatedDeviceScaleFactor, gamesHostMapping, frameControl, gameFrames, gameFrameSample, frameReadiness, concurrentFrames, captureIntervals, transfer, failures: safeFailures, console: safeConsole, network: safeNetwork, httpErrors: safeHttpErrors, trace: safeTrace }, null, 2)}\n`,
      );
      if (ctx.json)
        printJson(ctx, {
          verdict: inconclusive ? 'inconclusive-host' : failures.length ? 'fail' : 'pass',
          out,
          gameId,
          buildId,
          observedBuild,
          observedBuildMatches,
          role,
          actualRole,
          missingQaInvite,
          device,
          emulatedDeviceScaleFactor,
          transfer,
          failures: safeFailures,
        });
      else {
        for (const failure of safeFailures) ctx.out(`fail: ${failure}`);
        ctx.out(
          `${inconclusive ? 'inconclusive-host' : failures.length ? 'fail' : 'pass'}: health check ${role}/${device}; evidence in ${out}`,
        );
      }
      return inconclusive ? EXIT.host : failures.length ? EXIT.failed : EXIT.ok;
    };
    if (
      !app ||
      !games ||
      ![app, games].every((origin) => URL.canParse(origin) && /^https?:$/u.test(new URL(origin).protocol))
    ) {
      failures.push('app or games origin is missing');
      return finish();
    }
    try {
      if ((statSync(sessionFile).mode & 0o077) !== 0) {
        failures.push(`${role} session file must have mode 0600`);
        return finish();
      }
    } catch {
      failures.push(`missing ${role} session`);
      return finish();
    }
    if (
      !session.OGM_QA_SESSION_COOKIE_NAME ||
      !session.OGM_QA_SESSION_COOKIE ||
      (session.OGM_QA_SESSION_EXPIRES && !(Date.parse(session.OGM_QA_SESSION_EXPIRES) > Date.now()))
    ) {
      failures.push(`missing or expired ${role} session`);
      return finish();
    }
    const checkStarted = Date.now();
    try {
      const verify = await import('@ogm/gm-verify');
      const slot = await verify.acquireSlot({ runtimeDir: ctx.config.runtimeDir, waitMs: 90_000 });
      let browser: Awaited<ReturnType<typeof verify.launch>> | undefined;
      try {
        let dns: Awaited<ReturnType<typeof healthChromiumDns>> | undefined;
        if (device === 'android' && new URL(app).hostname !== new URL(games).hostname) {
          dns = await bounded(healthChromiumDns(games), 15_000, 'public DNS').catch(() => {
            throw new Error('public games host DNS unavailable');
          });
        }
        gamesHostMapping = dns?.mapping;
        const browserArgs = healthChromiumArgs(ctx.config.verifySoftwareGl, dns?.args);
        const launch =
          device === 'iphone'
            ? verify.launchWebkit()
            : verify.launch(ctx.config.verifySoftwareGl, false, true, browserArgs);
        try {
          browser = await bounded(launch, 30_000, 'browser launch');
        } catch (error) {
          void launch.then((late) => late.close()).catch(() => undefined);
          throw error;
        }
        try {
          const viewport = { width: 390, height: 844 };
          frameControl.blank = await measureBlankFrameRate(browser, viewport);
          frameControl.rendered = await measureRenderedFrameRate(browser, viewport);
          if (![frameControl.blank, frameControl.rendered].every((fps) => Number.isFinite(fps) && fps >= 20))
            throw new Error('host frame starvation');
        } catch {
          hostInconclusive = true;
          throw new Error('inconclusive: host frame control failed or fell below 20 fps');
        }
        const opened = await openHealthContext(verify, browser, device, emulatedDeviceScaleFactor, ctx, sessionFile);
        const { context } = opened;
        const readTransfer = watchTransfer(context, opened.cache);
        await bounded(
          context.addCookies([
            { name: session.OGM_QA_SESSION_COOKIE_NAME, value: session.OGM_QA_SESSION_COOKIE, url: app },
          ]),
          30_000,
          'session setup',
        );
        await bounded(context.addInitScript(installPlayTrace, 0), 30_000, 'trace setup');
        if (role === 'player' && flags['expect-build']) {
          await bounded(
            context.exposeBinding('__ogmQaGameFrameFault', ({ frame, page }, message: unknown) => {
              if (
                typeof message !== 'string' ||
                !message ||
                gameFrameFaults.size >= 16 ||
                frame.parentFrame() !== page.mainFrame() ||
                healthFrameBuildMatches(frame.url(), games, gameId, buildId) !== true
              )
                return;
              observedBuildMatches = true;
              observedBuild = buildId;
              if (!gameFrameFaults.size) failures.push('the game frame reported an uncaught JavaScript error');
              gameFrameFaults.add(
                createHash('sha256')
                  .update(safeText(message.slice(0, 500)))
                  .digest('hex'),
              );
            }),
            30_000,
            'game fault binding setup',
          );
          await bounded(context.addInitScript(observeGameFrameFaults), 30_000, 'game fault observer setup');
        }
        // Real reads and launch authorization reach production; never overwrite a person's save or play lease.
        const isSaveUrl = (url: URL) => {
          if (url.origin !== new URL(app).origin) return false;
          return [`/api/v1/games/${gameId}/saves`, `/api/v1/saves/${gameId}`].some(
            (prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`),
          );
        };
        await opened.blockWrites(isSaveUrl);
        const page = await bounded(context.newPage(), 30_000, 'browser page');
        const deadline = setTimeout(
          () => {
            failures.push('health check exceeded its browser deadline');
            void page
              .screenshot({ path: join(out, 'end.png'), scale: 'css', timeout: 5_000 })
              .catch(() => undefined)
              .finally(() => browser?.close());
          },
          Math.max(1, 400_000 - (Date.now() - checkStarted)),
        );
        const clean = (value: string) => safeText(value).slice(0, 500);
        page.on('pageerror', (error) => {
          const line = `pageerror: ${clean(error.message)}`;
          if (consoleLog.length < 100) consoleLog.push(line);
          if (failures.length < 100) failures.push(line);
        });
        page.on('console', (message) => {
          if (message.type() === 'error') {
            // HTTP failures are attributed by the response handler, which has the URL and status.
            if (
              /^Failed to load resource:.*(?:status of |server responded with a status of )\d{3}/iu.test(message.text())
            ) {
              resourceConsoleErrors++;
              return;
            }
            try {
              if (
                /^Failed to load resource: net::ERR_BLOCKED_BY_CLIENT/u.test(message.text()) &&
                isSaveUrl(new URL(message.location().url))
              )
                return;
            } catch {
              // A console message without a valid source URL is still an error.
            }
            const line = `console error: ${clean(message.text())}`;
            if (consoleLog.length < 100) consoleLog.push(line);
            if (failures.length < 100) failures.push(line);
          }
        });
        const launchOrigins = new Set([new URL(app).origin, new URL(games).origin]);
        const target = scopedPlayTarget(app, games, gameId, buildId, false);
        page.on('response', (response) => {
          const status = response.status();
          const url = new URL(response.url());
          const request = response.request();
          const method = request.method();
          const appFile = scopedPlayAssetRequestFile(target, request, page.mainFrame());
          const legacyFile =
            healthFrameBuildMatches(url.href, games, gameId, buildId) === true &&
            (url.pathname.startsWith('/g/') || url.pathname.startsWith('/d/'))
              ? url.pathname
                  .split('/')
                  .slice(url.pathname.startsWith('/d/') ? 5 : 4)
                  .join('/')
              : undefined;
          const assetFile = appFile ?? legacyFile;
          const attestedMissing = status === 404 && response.headers()['x-ogm-artifact-status'] === 'missing';
          let optional = false;
          if (launchOrigins.has(url.origin) && status >= 500) releaseTransportFailed = true;
          if (
            !response.ok() &&
            method === 'POST' &&
            scopedPlayDocument(target, url) === 'bootstrap' &&
            request.isNavigationRequest()
          )
            releaseTransportFailed = true;
          if (assetFile !== undefined && [401, 403, 404].includes(status)) {
            if (attestedMissing) {
              optional = assetFile === OPTIONAL_BUILD_CACHE_PLAN;
              if (!optional) missingBuildFiles.add(assetFile.replace(/(^|\/)$/u, '$1index.html'));
            } else releaseTransportFailed = true;
          }
          if (
            role === 'player' &&
            flags['expect-build'] &&
            response.ok() &&
            url.origin === app &&
            url.pathname === `/api/v1/games/${gameId}/published` &&
            method === 'GET'
          ) {
            if (responseReadings.length >= 2000) markResponseOverflow();
            else
              responseReadings.push(
                bounded(response.json(), 2_000, 'release identity')
                  .then((body: unknown) => {
                    const publish = body as { releaseId?: unknown; buildId?: unknown } | null;
                    if (
                      publish?.buildId === buildId &&
                      typeof publish.releaseId === 'string' &&
                      /^[A-Za-z0-9_-]{1,200}$/u.test(publish.releaseId)
                    )
                      observedReleaseIds.add(publish.releaseId);
                  })
                  .catch(() => undefined),
              );
          }
          if (
            response.ok() &&
            method === 'GET' &&
            ((appFile === 'index.html' && status === 200) ||
              (legacyFile !== undefined && request.isNavigationRequest() && /\/(?:index\.html)?$/u.test(url.pathname)))
          )
            buildDocumentLoaded = true;
          if (status >= 400) {
            if (httpResponses.length >= 2000) {
              markResponseOverflow();
              return;
            }
            const detail = `HTTP ${status} ${healthResource(response.url())}`;
            httpErrors.push(detail);
            const recorded: (typeof httpResponses)[number] = {
              url: response.url(),
              method,
              status,
              optional,
              authenticatedMissing: appFile !== undefined && attestedMissing,
            };
            httpResponses.push(recorded);
            const deniedUrl = new URL(recorded.url);
            if (
              (role === 'maker' || role === 'admin') &&
              recorded.method === 'GET' &&
              status === 401 &&
              deniedUrl.origin === app &&
              healthFreshSignInPath(deniedUrl.pathname, gameId)
            ) {
              responseReadings.push(
                bounded(response.json(), 2_000, 'denial body')
                  .then((body: unknown) => {
                    const code = (body as { error?: unknown } | null)?.error;
                    if (code === 'fresh_sign_in_required') recorded.errorCode = code;
                  })
                  .catch(() => undefined),
              );
            }
          }
          if (network.length < 2000) network.push(`HTTP ${response.status()} ${healthResource(response.url())}`);
        });
        page.on('requestfailed', (request) => {
          const reason = healthRequestFailure(request.failure()?.errorText);
          const url = new URL(request.url());
          if (
            launchOrigins.has(url.origin) &&
            !isSaveUrl(url) &&
            !['cancelled', 'net::ERR_ABORTED', 'net::ERR_BLOCKED_BY_CLIENT'].includes(reason)
          )
            releaseTransportFailed = true;
          if (network.length < 2000) network.push(`request failed (${reason}) ${healthResource(request.url())}`);
        });
        const tryAgainVisible = () =>
          page
            .getByRole('button', { name: 'Try again' })
            .isVisible()
            .catch(() => false);
        const sampleBridge = async () => {
          const state = await page.evaluate(() => ({
            bridge: (window as unknown as { __ogmHost?: { game?: { bridgeState?: string } } }).__ogmHost?.game
              ?.bridgeState,
            trace: (window as unknown as { __playTrace?: PlayTraceEntry[] }).__playTrace ?? [],
          }));
          trace = state.trace.slice(-300).map((entry) => ({ ...entry, t: String(entry.t).slice(0, 120) }));
          return state.bridge;
        };
        try {
          await page.goto(`${app}/all`, { timeout: 60_000 });
          const identity = await page.evaluate(async (id) => {
            const [me, game] = await Promise.all([
              fetch('/api/v1/me', { credentials: 'same-origin', signal: AbortSignal.timeout(15000) }),
              fetch(`/api/v1/games/${encodeURIComponent(id)}`, {
                credentials: 'same-origin',
                signal: AbortSignal.timeout(15000),
              }),
            ]);
            if (me.ok && (game.status === 403 || game.status === 404)) {
              const account = await me.json();
              const denial = await game.json().catch(() => null);
              return { me: account, denial: denial?.error };
            }
            if (!me.ok || !game.ok) return null;
            return { me: await me.json(), game: await game.json() };
          }, gameId);
          if (
            identity &&
            'denial' in identity &&
            ['game_not_found', 'coming_soon', 'private_game'].includes(identity.denial) &&
            identity.me?.user?.id &&
            identity.me.platformRole === 'none' &&
            ((role === 'player' && identity.me.capability === 'player') ||
              (role === 'maker' && identity.me.capability === 'creator'))
          ) {
            missingQaInvite = true;
            sessionUserHash = createHash('sha256').update(identity.me.user.id).digest('hex');
          }
          if (!identity || !('game' in identity) || !healthRoleMatches(role, identity.me, identity.game))
            throw new Error(`session is not the requested ${role} for this game`);
          actualRole = identity.me.platformRole === 'qa' ? 'qa' : role;
          sessionUserHash = createHash('sha256').update(identity.me.user.id).digest('hex');
          const tile = page.locator('[data-game-id]').filter({ has: page.locator(`button`) });
          const target = tile.and(page.locator(`[data-game-id="${gameId}"]`));
          await target.locator('button').first().tap({ timeout: 60_000 });
          await page.locator('.games-spotlight .games-play').tap({ timeout: 30_000 });
          await page.waitForURL((url) => url.pathname === `/g/${gameId}`, { timeout: 30_000 });
          const deadline = Date.now() + 150_000;
          let ready = false;
          while (Date.now() < deadline) {
            if (await tryAgainVisible()) throw new Error('the shell shows Try again');
            if ((await sampleBridge()) === 'error') throw new Error('bridge error');
            if (trace.some((entry) => entry.dir === 'in' && (entry.t === 'load.done' || entry.t === 'load.frame'))) {
              const iframe = page.locator('.game-frame iframe');
              const iframeVisible = await iframe.isVisible().catch(() => null);
              frameReadiness = { iframeVisible };
              if (iframeVisible) {
                const frame = await (await iframe.elementHandle())?.contentFrame();
                observedBuildMatches = frame ? healthFrameBuildMatches(frame.url(), games, gameId, buildId) : undefined;
                observedBuild = observedBuildMatches ? buildId : undefined;
                if (frame) sampleGameFrames = () => frame.evaluate(samplePlayFrames);
                const canvases = frame ? await frame.locator('canvas:visible').all() : [];
                let painted = false;
                const loadingVisible = await page
                  .locator('.game-loading-layer')
                  .isVisible()
                  .catch(() => null);
                frameReadiness.canvasCount = canvases.length;
                frameReadiness.loadingVisible = loadingVisible;
                frameReadiness.spreads = [];
                frameReadiness.captureErrors = [];
                for (const canvas of canvases.slice(0, 8)) {
                  const startedAtMs = Date.now();
                  const { image, error } = await healthCaptureFrame(() => canvas.screenshot({ timeout: 5_000 }));
                  recordCaptureInterval(captureIntervals, { startedAtMs, endedAtMs: Date.now(), error });
                  frameReadiness.captureErrors.push(error);
                  if (error === 'timeout' && !concurrentProbe) {
                    concurrentProbe = measureScopedConcurrentFrames(
                      verify,
                      {
                        runtimeDir: ctx.config.runtimeDir,
                        device,
                        software: ctx.config.verifySoftwareGl,
                        dnsArgs: browserArgs,
                        singleBrowser: ctx.env?.OGM_QA_SINGLE_BROWSER === '1',
                      },
                      () => canvas.evaluate(sampleCanvasFrames),
                    );
                  }
                  const spread = image ? await frameStddev(image) : null;
                  frameReadiness.spreads.push(spread);
                  if (spread !== null && healthFrameReady(trace, spread, BLANK_STDDEV, loadingVisible !== false)) {
                    painted = true;
                    break;
                  }
                }
                if (!painted) {
                  await page.waitForTimeout(500);
                  continue;
                }
              } else {
                await page.waitForTimeout(500);
                continue;
              }
              ready = true;
              break;
            }
            await page.waitForTimeout(500);
          }
          if (!ready) throw new Error('game did not reach a ready first frame');
          const iframe = page.locator('.game-frame iframe');
          await iframe.waitFor({ state: 'visible', timeout: 30_000 });
          const frame = await (await iframe.elementHandle())?.contentFrame();
          observedBuildMatches = frame ? healthFrameBuildMatches(frame.url(), games, gameId, buildId) : undefined;
          observedBuild = observedBuildMatches ? buildId : undefined;
          if (!frame || observedBuildMatches === undefined)
            throw new Error('game frame did not load a build from the games host');
          if (flags['expect-build'] && !observedBuildMatches)
            throw new Error('the tile opened a different build than the one published');
          sampleGameFrames = () => frame.evaluate(samplePlayFrames);
          const menu = page.getByRole('button', { name: 'Menu', exact: true });
          if (!(await menu.isVisible())) throw new Error('the host menu button is missing');
          try {
            await menu.tap({ trial: true, timeout: 5_000 });
          } catch (error) {
            throw healthMenuError(error, failures.includes('health check exceeded its browser deadline'));
          }
          await page.screenshot({ path: join(out, 'menu.png'), scale: 'css', timeout: 5_000 });
          const manifest = (await frame.evaluate(async () => {
            const response = await fetch(new URL('manifest.json', location.href), {
              signal: AbortSignal.timeout(15000),
            });
            if (!response.ok) throw new Error(`manifest HTTP ${response.status}`);
            return response.json();
          })) as PlayManifest;
          if (!hasTapPath(manifest)) throw new Error('manifest names no play tap path');
          const tapPath = firstTapPath(manifest);
          for (const text of tapPath) {
            await tapGameStep(page, page.frameLocator('.game-frame iframe'), text, 30_000).catch((error: unknown) => {
              gameTapTimedOut = error instanceof Error && error.message.startsWith('locator.tap: Timeout');
              throw error;
            });
            await page.waitForTimeout(1200);
            if (await tryAgainVisible()) throw new Error('the shell shows Try again');
          }
          const stick = page.locator('[data-stick="move"]').first();
          const requiresStick = expectsHostStick(manifest);
          const stickBox =
            requiresStick || (await stick.isVisible()) ? await stick.boundingBox().catch(() => null) : null;
          if (requiresStick && !stickBox) throw new Error('the required mobile move stick is missing');
          const revision = () =>
            frame.evaluate(
              () => (window as unknown as { __ogmHealth?: { inputRevision?: unknown } }).__ogmHealth?.inputRevision,
            );
          const beforeRevision = await revision();
          if (beforeRevision !== undefined && (!Number.isSafeInteger(beforeRevision) || (beforeRevision as number) < 0))
            throw new Error('game exposes an invalid input response');
          const button = page
            .locator('[data-action="hardDrop"], [data-action="attack"], [data-action="rotateCW"]')
            .filter({ visible: true })
            .first();
          const dpad = page.locator('[data-stick="move"][data-dpad] [data-direction="right"]').first();
          if (await button.count()) await button.tap();
          else if (stickBox && (await dpad.isVisible())) await dpad.tap();
          else if (stickBox) {
            await stick.tap({ trial: true, timeout: 5_000 });
            await dragHealthStick(stick, stickBox, (ms) => page.waitForTimeout(ms));
          } else await page.locator('.game-frame').tap();
          await page.waitForTimeout(400);
          const afterRevision = await revision();
          if (
            beforeRevision !== undefined &&
            (!Number.isSafeInteger(afterRevision) || (afterRevision as number) <= (beforeRevision as number))
          )
            throw new Error('game did not acknowledge an input-driven state change');
          await menu.tap({ timeout: 30_000 });
          await page
            .getByRole('dialog', { name: /^(Paused|Game menu|Menu)$/u })
            .waitFor({ state: 'visible', timeout: 15_000 });
          const retryVisible = await tryAgainVisible();
          const finalBridge = await sampleBridge();
          if (finalBridge === 'error') failures.push('bridge error');
          if (retryVisible) failures.push('the shell shows Try again');
        } catch (error) {
          failures.push(clean(error instanceof Error ? error.message.split('\n')[0]! : String(error)));
          // A game can report its error immediately before the shell displays Try again.
          if (actualRole) await bounded(sampleBridge(), 2_000, 'bridge evidence').catch(() => undefined);
          // A broken game may error before the bridge's first frame. Observe the failing frame if it navigated.
          if (
            !observedBuild &&
            actualRole &&
            page.frames().some((frame) => healthFrameBuildMatches(frame.url(), games, gameId, buildId) === true)
          ) {
            observedBuildMatches = true;
            observedBuild = buildId;
          }
        } finally {
          clearTimeout(deadline);
          if (concurrentProbe) concurrentFrames = await concurrentProbe;
          await drainResponses();
          if (resourceConsoleErrors > httpErrors.length)
            failures.push('an HTTP resource error had no attributable response');
          if (
            failures.length > 0 &&
            failures.every((failure) =>
              /^(?:game did not reach a ready first frame|locator\.tap: Timeout \d+ms exceeded\.?)$/u.test(failure),
            ) &&
            httpResponses.every(
              (response) =>
                response.optional ||
                expectedHealthHttpError(
                  role,
                  response.method,
                  response.url,
                  app,
                  response.status,
                  gameId,
                  api.OGM_ARTIFACT_RELEASE_GATE === 'true' || api.OGM_ARTIFACT_RELEASE_GATE === '1',
                  actualRole,
                  response.errorCode,
                ),
            )
          ) {
            try {
              const viewport = { width: 390, height: 844 };
              frameControl.postBlank = await measureBlankFrameRate(browser, viewport);
              frameControl.postRendered = await measureRenderedFrameRate(browser, viewport);
              if (
                ![frameControl.postBlank, frameControl.postRendered].every((fps) => Number.isFinite(fps) && fps >= 20)
              )
                hostInconclusive = true;
            } catch {
              hostInconclusive = true;
            }
            if (hostInconclusive) {
              failures.push('inconclusive: host frame control failed or fell below 20 fps');
            } else if (sampleGameFrames && (gameTapTimedOut || capturesStarved(failures, captureIntervals))) {
              // Game taps wait for animation frames in the game; a starved game frame with healthy controls is the host's.
              gameFrames = await bounded(sampleGameFrames(), 8_000, 'game frame sample').catch((error: unknown) => {
                gameFrameSample = error instanceof Error && error.message.endsWith(' timed out') ? 'timeout' : 'other';
                return undefined;
              });
              if (gameFrames !== undefined && gameFrames < 10) {
                hostInconclusive = true;
                failures.push(`inconclusive: host frame starvation (game ${gameFrames} frames in 3 s)`);
              } else if (gameFrames !== undefined && capturesStarved(failures, captureIntervals)) {
                // Blobs on Android drew 76 game frames in 3 s while all 11 canvas captures timed out (#2260).
                hostInconclusive = true;
                failures.push(
                  `inconclusive: host capture starvation (${captureIntervals.length} canvas captures timed out)`,
                );
              }
            }
          }
          await page.screenshot({ path: join(out, 'end.png'), scale: 'css', timeout: 5_000 }).catch(() => undefined);
          await drainResponses();
          transfer = await readTransfer();
          await bounded(context.close(), 5_000, 'browser context close').catch(() => {
            failures.push('browser context did not close');
          });
        }
      } finally {
        if (browser && (await verify.pageExceededMemory(browser))) failures.push('page exceeded 4 GB');
        if (browser)
          await bounded(browser.close(), 5_000, 'browser close').catch(() => {
            failures.push('browser did not close');
          });
        slot.release();
      }
    } catch (error) {
      failures.push(error instanceof Error ? error.message.split('\n')[0]! : 'health check failed');
    }
    // Responses can arrive while the final screenshot and context shutdown are in progress.
    await drainResponses();
    recordHttpFailures();
    // A deploy restart drops prod for seconds (#2377): a check that failed across one is the host's, so it runs again.
    if (failures.length) {
      apiRestartedAtMs = await apiRestartedDuring(api.OGM_API_PORT, checkStarted);
      if (apiRestartedAtMs !== undefined)
        failures.unshift(
          `inconclusive-host: API restarted during the check (up since ${new Date(apiRestartedAtMs).toISOString()})`,
        );
    }
    return finish();
  },
};
