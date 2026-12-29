import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism, homedir, loadavg } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';

import { EXIT, qaAppOriginOrEmpty, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { parseReplay, type ReplayRunnerResult } from '@gm/host';
import {
  bootDeadlineFailure,
  expectsHostStick,
  firstTapPath,
  frameStddev,
  hasTapPath,
  installPlayTrace,
  judgePlay,
  moveKey,
  requiredReplayFailure,
  sawFirstFrame,
  startsInPlay,
  updatePlayState,
  type PlayInput,
  type PlayManifest,
  type PlayObservation,
  type PlayTraceEntry,
  tapErrorTail,
} from '../../qa-play-check.js';
import { ownControls } from '../../qa-play-controls.js';
import { burst, measureInput, settledBaseline } from '../../qa-play-motion.js';
import { captureEarlierSave, firstSteps, viewportLine, type ViewportState } from '../../qa-play-return.js';
import { pressOnBeforeVerdict } from '../../qa-play-prompt.js';
import { stateInputChange, type StateSample } from '../../qa-play-state.js';
import { loadFactor, type BuildJsonResult } from '../../qa-play-fetch.js';
import { niceCapture } from '../run/index.js';
import { playContext } from '../../qa-phone-context.js';
import { watchTransfer, type QaTransfer } from '../../qa-transfer.js';
import { readEnvFile } from '../publish/index.js';
import { ACCESS_RETRY_MS, AccessUnavailableError, operatorArtifactRead } from '../../qa-artifact-access.js';
import { tapGameStep } from '@ogm/gm-verify';
import { forgetAway, menuHasLeaveGame, reloadFaults, walkBackScreens } from '../../qa-play-screens.js';
import { backScreens } from '@ogm/contracts/game';
import { boundedResume, BrowserStoppedError } from '../../qa-resume-check.js';
import {
  disableBackdropFilter,
  FRAME_BUDGET_MS,
  rendererStarvedLine,
  samplePlayFrames,
  waitForFrameBudget,
  webglRenderer,
} from '../../qa-play-frame-rate.js';
import {
  BROWSER_SETUP_STOP,
  BUILD_FETCH_STOP,
  classifyPlay,
  combinedVerdict,
  definitivePlayFailure,
  playRecord,
  type PlayCheckVerdict,
  type PlayRecord,
} from '../../qa-play-record.js';
import { recordPlayCheck } from '../../qa-play-report.js';
import {
  installPlayRoutes,
  observeGameFrameFaults,
  openScopedPlay,
  releasePlayDesign,
  scopedPlayDocument,
  scopedPlayTarget,
  watchScopedPlayNetwork,
  type PlayPage,
} from '../../qa-play-route.js';

/* Blobs reports its first frame about 50 s in on the host under load; leave room before calling a boot failed. */
const BOOT_MS = 110_000;
/* Idle state sampling before the frame baseline: long enough for the game's own periodic changes, a piece landing. */
const IDLE_STATE_MS = 6_000;
/* Each Back screen reloads the game; the walk's extra time is capped to stay inside the hook's 1100 s. */
const SCREEN_MS = 45_000;
const SCREENS_MAX_MS = 200_000;

export const command: GmCommand = {
  name: 'qa play-check',
  summary: 'play a build in the preview app shell on phone portrait and landscape',
  usage:
    '<game id> <build id> --out <dir> [--release-check --release-rev <rev>] [--mode <id>] [--require-replay] [--web-dist <dir>] [--stall <seconds>] [--timeout 170]',
  example: 'qa play-check g_123 build_456 --out assets-local/review/app/play-check/blobs',
  flags: {
    out: { type: 'string', help: 'stills and play-check.json' },
    'release-check': { type: 'boolean', help: 'verify the exact scoped build for promotion in the deployed shell' },
    'release-rev': { type: 'number', help: 'exact main design revision to verify for promotion' },
    mode: { type: 'string', help: 'play the named manifest mode (repeat the check once per mode)' },
    'require-replay': { type: 'boolean', help: 'fail unless the captured replay verifies at least one keyframe' },
    'web-dist': { type: 'string', help: "serve the shell from this web build instead of production's (replays)" },
    stall: { type: 'number', default: 0, help: "hold the game's load reports this long, as a busy phone (replays)" },
    timeout: {
      type: 'number',
      default: 170,
      help: 'base wall-time budget in seconds, adjusted for load (maximum 340 seconds)',
    },
  },
  async run(ctx, args, flags) {
    validateArgs(ctx, args, flags);
    const out = resolve(ctx.cwd, flags.out as string);
    rmSync(join(out, 'play-check.json'), { force: true });
    const results = [];
    const cleanup: ViewportState = {
      stalled: false,
      priorGameFailure: false,
    };
    for (const viewport of [
      { name: 'phone', width: 390, height: 844 },
      { name: 'phone-landscape', width: 844, height: 390 },
    ]) {
      const dir = join(out, viewport.name);
      const path = join(dir, 'play-check.json');
      rmSync(path, { force: true });
      const diagnostics: string[] = [];
      const result = await runViewport(
        {
          ...ctx,
          json: false,
          out: ctx.json ? () => {} : ctx.out,
          err: (line) => {
            diagnostics.push(line);
            ctx.err(line);
          },
        },
        args,
        { ...flags, out: dir },
        viewport,
        cleanup,
      );
      results.push({
        viewport: viewport.name,
        result,
        ...(existsSync(path)
          ? JSON.parse(readFileSync(path, 'utf8'))
          : {
              verdict: result === EXIT.host ? 'inconclusive-host' : 'fail',
              failures: [diagnostics.at(-1) ?? `check exited ${result} without a report`],
              unchecked: [],
            }),
      });
      // Scoped access is the same for both viewports: do not wait out its retries twice.
      if (result === EXIT.failed) cleanup.priorGameFailure = true;
      if (result === EXIT.host || cleanup.stalled) break;
    }
    mkdirSync(out, { recursive: true });
    const failures = results.flatMap((item) => (item.failures ?? []).map((line: string) => viewportLine(item, line)));
    const unchecked = results.flatMap((item) =>
      (item.unchecked ?? []).map((line: string) => `${item.viewport}: ${line}`),
    );
    const verdict = combinedVerdict(results.map((item) => item.verdict as PlayCheckVerdict));
    const checks: PlayRecord[] = results.flatMap((item) => (item.device ? [item as PlayRecord] : []));
    const record = {
      verdict,
      build: checks[0]?.build ?? { gameId: args[0]!, buildId: args[1]!, corePin: null },
      checks: checks.map(({ verdict, device, path, host, game }) => ({ verdict, device, path, host, game })),
    };
    /* A pass the API never heard of leaves the round held with nothing to post it: not done, and not the game's fault. */
    const unrecorded = checks.length && !flags['release-check'] ? await recordPlayCheck(ctx, record) : undefined;
    if (unrecorded && verdict === 'pass') failures.push(`check/host problem: ${unrecorded}`);
    const finalVerdict = unrecorded && verdict === 'pass' ? 'inconclusive-host' : verdict;
    writeFileSync(
      join(out, 'play-check.json'),
      `${JSON.stringify({ gameId: args[0], buildId: args[1], ...(flags['release-check'] ? { releaseCheck: true, designRev: flags['release-rev'] } : {}), ...record, verdict: finalVerdict, failures, unchecked, observation: results.find((item) => item.failures?.length)?.observation ?? results[0]?.observation, viewports: results }, null, 2)}\n`,
    );
    if (cleanup.backstop !== undefined) ctx.onTestTimeout?.(cleanup.backstop);
    if (ctx.json)
      printJson(ctx, {
        verdict: finalVerdict,
        out: relative(ctx.cwd, out) || '.',
        failures,
        unchecked,
        viewports: results,
      });
    // A game failure in one viewport outranks a host problem in the other.
    if (results.some((result) => result.result === EXIT.failed)) return EXIT.failed;
    if (unrecorded && verdict === 'pass') return EXIT.host;
    return results.find((result) => result.result !== EXIT.ok)?.result ?? EXIT.ok;
  },
};

function validateArgs(ctx: Parameters<GmCommand['run']>[0], args: string[], flags: Record<string, unknown>): void {
  if (args.length !== 2) throw new UsageError('a game id and a build id are required', 'gm help qa play-check');
  const [gameId, buildId] = args as [string, string];
  if (![gameId, buildId].every((id) => /^[A-Za-z0-9_-]+$/u.test(id)))
    throw new UsageError('invalid game or build id', 'gm help qa play-check');
  if (typeof flags.out !== 'string') throw new UsageError('--out is required', 'gm help qa play-check');
  if (typeof flags.mode === 'string' && !/^[a-z][a-z0-9_-]{0,63}$/u.test(flags.mode))
    throw new UsageError('--mode must be a manifest mode id', 'gm help qa play-check');
  const timeout = flags.timeout as number;
  if (!Number.isFinite(timeout) || timeout <= 0) throw new UsageError('invalid timeout', 'gm help qa play-check');
  const stall = flags.stall as number;
  if (!Number.isFinite(stall) || stall < 0 || stall > 60)
    throw new UsageError('--stall must be between 0 and 60 seconds', 'gm help qa play-check');
  const webDist = typeof flags['web-dist'] === 'string' ? resolve(ctx.cwd, flags['web-dist']) : undefined;
  const releaseRev = flags['release-rev'];
  if (
    flags['release-check']
      ? typeof releaseRev !== 'number' || !Number.isSafeInteger(releaseRev) || releaseRev < 0
      : releaseRev !== undefined
  )
    throw new UsageError('--release-check requires a nonnegative --release-rev', 'gm help qa play-check');
  if (flags['release-check'] && (webDist || flags.mode || flags['require-replay'] || stall))
    throw new UsageError(
      '--release-check must run the deployed shell with the default play path',
      'gm help qa play-check',
    );
  if (webDist && !existsSync(join(webDist, 'index.html')))
    throw new UsageError('--web-dist has no index.html', 'gm help qa play-check');
}

async function runViewport(
  ctx: Parameters<GmCommand['run']>[0],
  args: string[],
  flags: Record<string, unknown>,
  viewport: { name: string; width: number; height: number },
  cleanup: ViewportState,
): Promise<number> {
  const [gameId, buildId] = args as [string, string];
  const releaseCheck = flags['release-check'] === true;
  const designRev = flags['release-rev'] as number | undefined;
  const timeout = flags.timeout as number;
  const stall = flags.stall as number;
  const webDist = typeof flags['web-dist'] === 'string' ? resolve(ctx.cwd, flags['web-dist']) : undefined;
  const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
  const api = readEnvFile(join(envDir, 'api.env'));
  const app = qaAppOriginOrEmpty({ ...ctx.env, OGM_ENV_DIR: envDir }, (m) => ctx.err(`qa play-check: ${m}`));
  const games = api.OGM_GAMES_ORIGIN?.replace(/\/$/u, '');
  if (!app || !games || !URL.canParse(app) || !URL.canParse(games)) {
    ctx.err(`qa play-check: OGM_APP_ORIGIN and OGM_GAMES_ORIGIN must be set in ${envDir}/api.env`);
    return EXIT.host;
  }
  const qa = readEnvFile(join(envDir, 'qa.env'));
  if (!(qa.OGM_QA_SESSION_COOKIE_NAME && qa.OGM_QA_SESSION_COOKIE)) {
    ctx.err(`qa play-check: missing the QA session in ${envDir}/qa.env; run ops/bin/ogm-qa-session`);
    return EXIT.host;
  }
  if (qa.OGM_QA_SESSION_EXPIRES && Date.parse(qa.OGM_QA_SESSION_EXPIRES) <= Date.now()) {
    ctx.err('qa play-check: the QA session expired; run ops/bin/ogm-qa-session');
    return EXIT.host;
  }
  if (!api.OGM_INTERNAL_TOKEN || !api.OGM_API_PORT) {
    ctx.err('qa play-check: operator artifact access is not configured');
    return EXIT.host;
  }
  const readBuildJson = async (file: string): Promise<BuildJsonResult> => {
    try {
      const response = await operatorArtifactRead({
        apiPort: api.OGM_API_PORT,
        token: api.OGM_INTERNAL_TOKEN,
        game: gameId,
        build: buildId,
        file,
        retryNotFound: true,
        acceptMissing: releaseCheck,
      });
      if (response.status === 404 && response.headers.get('x-ogm-artifact-status') === 'missing') {
        void response.body?.cancel().catch(() => undefined);
        return { error: `${file}: HTTP 404`, failure: 'artifact' };
      }
      if (!response.ok) return { error: `${file}: HTTP ${response.status}`, failure: 'host' };
      try {
        return { value: await response.json() };
      } catch (error) {
        return {
          error: `${file}: ${error instanceof SyntaxError ? 'invalid JSON' : 'could not read response'}`,
          failure: error instanceof SyntaxError ? 'artifact' : 'host',
        };
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'operator artifact access unavailable';
      const diagnostic =
        error instanceof AccessUnavailableError
          ? `check/host problem: scoped build access unavailable after ${ACCESS_RETRY_MS.length + 1} tries (${message})`
          : `scoped build access refused (${message})`;
      ctx.err(`qa play-check: ${diagnostic}`);
      return { error: `${file}: ${diagnostic}`, failure: 'host' };
    }
  };
  // Read both files so a malformed artifact still wins over a simultaneous host failure.
  const fetched = await Promise.all([
    readBuildJson('manifest.json'),
    designRev === undefined
      ? readBuildJson('design/design.json')
      : releasePlayDesign({ port: api.OGM_API_PORT, token: api.OGM_INTERNAL_TOKEN, gameId, buildId, designRev }),
  ]);
  const candidate = releaseCheck
    ? scopedPlayTarget(app, games, gameId, buildId, ['1', 'true'].includes(api.OGM_ENFORCE_FRAME_ASSET_AUTH ?? ''))
    : undefined;
  const [manifestResult, docResult] = fetched;
  const manifest = manifestResult?.value as PlayManifest | undefined;
  const doc = docResult?.value;
  const out = resolve(ctx.cwd, flags.out as string);
  mkdirSync(out, { recursive: true });
  let replayPath: string | undefined;
  let replayVerification: ReplayRunnerResult | { skipped: string } | undefined;
  let renderer: string | null = null;
  let transfer: QaTransfer | undefined;
  let readTransfer: (() => Promise<QaTransfer>) | undefined;
  let observedHostProblem: string | undefined;
  let missingArtifact: string | undefined;
  const report = (observation: PlayObservation, errors: string[], frameCount?: number, frameCheckFailed = false) => {
    const redact = (value: string) =>
      value.replace(/(\/(?:d\/[^/\s"?]+\/[^/\s"?]+|p\/[^/\s"?]+)\/)[^/\s"?]+/gu, '$1<redacted>');
    const safeObservation = JSON.parse(redact(JSON.stringify(observation))) as PlayObservation;
    const safeErrors = errors.map(redact);
    const {
      verdict: judged,
      failures,
      unchecked,
    } = classifyPlay(safeObservation, safeErrors, frameCount, {
      frameCheckFailed,
      requireInputEvidence: releaseCheck,
    });
    const hostStop =
      releaseCheck &&
      /^(?:check\/host problem:|inconclusive:)/u.test(safeObservation.stopped ?? '') &&
      !definitivePlayFailure(safeObservation, safeErrors)
        ? safeObservation.stopped
        : undefined;
    const hostProblem = observedHostProblem ?? hostStop;
    const outcome = missingArtifact ? 'fail' : hostProblem ? 'inconclusive-host' : judged;
    const verdict = {
      failures: missingArtifact
        ? [`game/shell problem: ${missingArtifact}`]
        : hostProblem && outcome === 'inconclusive-host'
          ? [hostProblem]
          : failures,
      unchecked,
    };
    const hostFailure = outcome === 'inconclusive-host';
    const label = hostFailure ? 'inconclusive' : 'fail';
    const record = playRecord({
      verdict: outcome,
      failures: verdict.failures,
      build: { gameId, buildId, corePin: typeof manifest?.sdk === 'string' ? manifest.sdk.slice(0, 80) : null },
      device: {
        profile: viewport.name,
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: 1,
        browser: 'webkit',
        isMobile: true,
        hasTouch: true,
      },
      observation: safeObservation,
      host: {
        loadAverage: loadavg()[0] ?? 0,
        cpus: availableParallelism(),
        ...(frameCount === undefined ? {} : { frameCount }),
        renderer,
      },
      stills: ['play.png', 'ingame.png', 'input.png', 'end.png'].filter((name) => existsSync(join(out, name))),
    });
    writeFileSync(
      join(out, 'play-check.json'),
      `${JSON.stringify(
        {
          gameId,
          buildId,
          browser: 'webkit',
          deviceScaleFactor: 1,
          backdropFilter: 'off',
          ...(frameCount === undefined ? {} : { frameCount }),
          hasTouch: true,
          ...(typeof flags.mode === 'string' ? { mode: flags.mode } : {}),
          viewport: viewport.name,
          ...(replayPath ? { replay: relative(out, replayPath) } : {}),
          ...(replayVerification ? { replayVerification } : {}),
          transfer,
          ...record,
          ...verdict,
          observation: safeObservation,
          errors: safeErrors,
        },
        null,
        2,
      )}\n`,
    );
    const shown = relative(ctx.cwd, out) || '.';
    if (ctx.json)
      printJson(ctx, {
        verdict: outcome,
        out: shown,
        ...(typeof flags.mode === 'string' ? { mode: flags.mode } : {}),
        ...(replayPath ? { replay: relative(out, replayPath) } : {}),
        ...(replayVerification ? { replayVerification } : {}),
        ...verdict,
      });
    else {
      for (const line of verdict.failures) ctx.out(`${label}: ${line}`);
      for (const line of verdict.unchecked) ctx.out(`unchecked: ${line}`);
      if (replayVerification && 'matched' in replayVerification)
        ctx.out(`replay fingerprints: ${replayVerification.matched}/${replayVerification.checked} matched`);
      else if (replayVerification) ctx.out(`replay unchecked: ${replayVerification.skipped}`);
      ctx.out(
        `${verdict.failures.length ? label : 'pass'}: stills, trace${replayPath ? ', and replay' : ''} in ${shown}`,
      );
    }
    return hostFailure ? EXIT.host : verdict.failures.length ? EXIT.failed : EXIT.ok;
  };
  const observation: PlayObservation = {
    bridgeState: undefined,
    trace: [],
    bootMs: null,
    tryAgain: false,
    tapPath: manifest ? firstTapPath(manifest, flags.mode as string | undefined) : [],
    steps: firstSteps(cleanup.earlier),
    tapPathDeclared: manifest
      ? typeof flags.mode === 'string'
        ? manifest.modes?.some((mode) => mode.id === flags.mode) === true
        : releaseCheck
          ? hasTapPath(manifest)
          : startsInPlay(manifest)
      : false,
    frameStddev: null,
    idleChange: null,
    inputChange: null,
    input: null,
    expectsStick: manifest ? expectsHostStick(manifest) : false,
    target: `game ${gameId}, build ${buildId}`,
  };
  if (!manifest || !doc) {
    const failures = fetched.flatMap((item, index) =>
      item.error
        ? [item.error]
        : !item.value
          ? [`${index === 0 ? 'manifest.json' : 'design/design.json'}: empty JSON`]
          : [],
    );
    const hostOnly = fetched.every((item) => (item.error ? item.failure === 'host' : Boolean(item.value)));
    const fetchStop = releaseCheck
      ? 'candidate build data is invalid:'
      : 'check/host problem: published build fetch failed:';
    observation.stopped = `${hostOnly ? BUILD_FETCH_STOP : fetchStop} ${failures.join('; ')}`;
    return report(observation, []);
  }
  if (typeof flags.mode === 'string' && !manifest.modes?.some((mode) => mode.id === flags.mode)) {
    observation.stopped = `check/host problem: published build has no mode "${flags.mode}"`;
    return report(observation, []);
  }
  if (releaseCheck && !observation.tapPathDeclared) {
    observation.stopped = 'the candidate manifest names no play tap path';
    return report(observation, []);
  }
  const verify = await import('@ogm/gm-verify');
  niceCapture();
  ctx.err('play-check: waiting for capture slot (up to 90 s)');
  let slot: Awaited<ReturnType<typeof verify.acquireSlot>>;
  try {
    slot = await verify.acquireSlot({ runtimeDir: ctx.config.runtimeDir, waitMs: 90_000 });
  } catch (error) {
    observation.stopped = `check/host problem: capture slot: ${error instanceof Error ? error.message : String(error)}`;
    return report(observation, []);
  }
  // The play time starts once this check holds the capture slot; waiting for another capture is not play.
  const factor = loadFactor(loadavg()[0] ?? 0, availableParallelism());
  /* Screens are the same in both orientations: walk them once, in portrait. */
  const screens = viewport.name === 'phone' ? backScreens(manifest) : [];
  const walkMs = Math.min(screens.length * SCREEN_MS, SCREENS_MAX_MS);
  const budgetMs = Math.min(timeout * factor, 340) * 1000 + walkMs;
  const deadline = Date.now() + budgetMs;
  const left = (cap: number) => Math.max(1_000, Math.min(cap, deadline - Date.now()));
  const errors: string[] = [];
  const started = Date.now();
  const progress = (line: string) =>
    ctx.err(`play-check ${viewport.name} ${Math.round((Date.now() - started) / 1000)}s: ${line}`);
  let browser: Awaited<ReturnType<typeof verify.launchWebkit>>;
  try {
    progress('launching browser');
    browser = await verify.launchWebkit();
  } catch (error) {
    slot.release();
    const message = error instanceof Error ? error.message : String(error);
    observation.stopped = message === 'page exceeded 4 GB' ? message : `check/host problem: browser launch: ${message}`;
    return report(observation, []);
  }
  // Past the deadline the browser closes, every pending step throws, and the report still gets written.
  let deadlineExpired = false;
  let navigationStarted = false;
  let gameOpened = false;
  const stop = setTimeout(() => {
    deadlineExpired = true;
    const reason = `inconclusive: exceeded ${Math.round(budgetMs / 1000)} s wall-time budget (load factor ${factor.toFixed(2)}); game or host may be slow`;
    observation.stopped = gameOpened ? reason : `${BROWSER_SETUP_STOP} ${reason}`;
    void browser.close();
  }, deadline - Date.now());
  let crashWatch: ReturnType<typeof verify.watchReviewCrash> | undefined;
  let memoryTimer: ReturnType<typeof setInterval> | undefined;
  let memoryPending: Promise<void> | undefined;
  let measuredPage: PlayPage | undefined;
  let stopWatchingNetwork: (() => void) | undefined;
  let frameCount: number | undefined;
  let frameCheckFailed = false;
  /* The Back walk's reloads make the page being left fail its own fetches: the check's doing, never the game's. */
  let faults: ReturnType<typeof reloadFaults> | undefined;
  const keepFault = (message: string) => navigationStarted && faults!.keep(message);
  try {
    const context = await browser.newContext(playContext(viewport, verify.REVIEW_PHONE_USER_AGENT));
    readTransfer = watchTransfer(context);
    await context.addCookies([{ name: qa.OGM_QA_SESSION_COOKIE_NAME, value: qa.OGM_QA_SESSION_COOKIE, url: app }]);
    await context.addInitScript(installPlayTrace, stall * 1000);
    await context.addInitScript(disableBackdropFilter);
    /* A reload must open the title as a first visit does, not resume the game this check just played. */
    await context.addInitScript(forgetAway);
    if (candidate) {
      await context.exposeBinding('__ogmQaGameFrameFault', ({ frame, page }, message: unknown) => {
        if (page !== measuredPage || typeof message !== 'string' || !message || !keepFault(message)) return;
        const frameUrl = frame.url();
        const source = URL.canParse(frameUrl) ? new URL(frameUrl) : undefined;
        if (frame.parentFrame() === page.mainFrame() && source && scopedPlayDocument(candidate, source))
          errors.push(`pageerror: ${message.slice(0, 300)}`);
        else observedHostProblem ??= 'check/host problem: a browser script outside the candidate game frame failed';
      });
      await context.addInitScript(observeGameFrameFaults);
    }
    const page = await context.newPage();
    measuredPage = page;
    faults = reloadFaults(page);
    if (candidate)
      stopWatchingNetwork = watchScopedPlayNetwork(page, candidate, (kind, problem) => {
        if (kind === 'artifact') missingArtifact ??= problem;
        else observedHostProblem ??= problem;
      });
    crashWatch = verify.watchReviewCrash(page, browser);
    observation.peakJsHeapBytes = observation.peakDecodedImageBytes = null;
    const sampleMemory = () => {
      if (memoryPending) return;
      memoryPending = verify
        .sampleReviewMemory(page)
        .then((sample) => {
          if (sample.heap !== null)
            observation.peakJsHeapBytes = Math.max(observation.peakJsHeapBytes ?? 0, sample.heap);
          if (sample.images !== null)
            observation.peakDecodedImageBytes = Math.max(observation.peakDecodedImageBytes ?? 0, sample.images);
        })
        .catch(() => {})
        .finally(() => {
          memoryPending = undefined;
        });
    };
    sampleMemory();
    memoryTimer = setInterval(sampleMemory, 1000);
    await installPlayRoutes(page, app, {
      gameId,
      buildId,
      title: manifest.title ?? gameId,
      doc,
      ...(designRev === undefined ? {} : { designRev }),
      ...(cleanup.earlier ? { save: cleanup.earlier } : {}),
    });
    if (!releaseCheck)
      page.on('pageerror', (error) => {
        if (keepFault(error.message)) errors.push(`pageerror: ${error.message.slice(0, 300)}`);
      });
    if (webDist) await serveShell(page, app, webDist);

    const opened = Date.now();
    progress('opening the game');
    const opening = `${app}/g/${encodeURIComponent(gameId)}?test=1&build=${encodeURIComponent(buildId)}`;
    observation.steps!.push(typeof flags.mode === 'string' ? `open the game (mode ${flags.mode})` : 'open the game');
    // Page errors can identify a game failure during navigation, even if navigation itself does not complete.
    navigationStarted = true;
    const openingTimeout = left(30_000 * factor);
    if (candidate) await openScopedPlay(page, opening, candidate, openingTimeout);
    else await page.goto(opening, { timeout: openingTimeout });
    gameOpened = true;
    const state = () =>
      page
        .evaluate(() => {
          const host = (window as unknown as { __ogmHost?: { game?: { bridgeState?: string } } }).__ogmHost;
          return {
            bridge: host?.game?.bridgeState,
            trace: (window as unknown as { __playTrace?: PlayTraceEntry[] }).__playTrace ?? [],
          };
        })
        .catch(() => null);
    const tryAgain = page.getByRole('button', { name: 'Try again' });
    // Boot: the bridge is ready, the game has drawn, and its load finished (or never reports one).
    const bootEnd = Date.now() + left(BOOT_MS * factor);
    let errorSince: number | undefined;
    let frameAt: number | undefined;
    for (;;) {
      const now = await state();
      if (!now) throw new Error('could not read browser bridge state');
      updatePlayState(observation, now);
      if (sawFirstFrame(now.trace)) frameAt ??= Date.now();
      const done = now.trace.some((entry) => entry.dir === 'in' && entry.t === 'load.done');
      if (now.bridge === 'ready' && frameAt !== undefined && (done || Date.now() - frameAt > 15_000)) break;
      // A stall the shell recovers from is fine (#1267); an error that holds for 30 s is what a player sees.
      errorSince = now.bridge === 'error' ? (errorSince ?? Date.now()) : undefined;
      if (errorSince !== undefined && Date.now() - errorSince > 30_000) {
        if (releaseCheck && !now.trace.some((entry) => entry.dir === 'in' && entry.t === 'error'))
          observation.stopped = 'inconclusive: the shell reported a bridge error without a game error';
        break;
      }
      if (Date.now() > bootEnd) {
        observation.stopped = bootDeadlineFailure(now.bridge, frameAt !== undefined);
        break;
      }
      await page.waitForTimeout(500);
    }
    progress(
      `boot ended: bridge ${observation.bridgeState ?? 'none'}, first frame ${frameAt === undefined ? 'none' : `${Math.round((frameAt - opened) / 1000)}s`}`,
    );
    await page.screenshot({ path: join(out, 'play.png'), scale: 'css' }).catch(() => undefined);
    if (observation.bridgeState === 'ready' && frameAt !== undefined) {
      observation.bootMs = frameAt - opened;
      const game = page.frameLocator('.game-frame iframe');
      /* A tap waits for consecutive frames; with none to wait for, the renderer is starved, not the game (#2124). */
      const starved = async () => {
        const limit = left(20_000);
        const budget = await page.evaluate(waitForFrameBudget, [limit, FRAME_BUDGET_MS] as [number, number]);
        return budget.met ? undefined : rendererStarvedLine(budget.gaps, limit);
      };
      for (const text of observation.tapPath) {
        progress(`tap ${text}`);
        try {
          /* Let a slow renderer settle first; only a tap that then times out is judged on the frame budget. */
          await starved();
          await tapGameStep(page, game, text, left(30_000 * factor));
          observation.steps!.push(`tap ${text}`);
          await page.waitForTimeout(1_200);
        } catch (error) {
          if (!observation.stopped) {
            if (Date.now() >= deadline - 1_000)
              observation.stopped = 'inconclusive: wall-time budget expired while waiting for a tap';
            else if (error instanceof Error && error.name === 'TimeoutError') {
              const starvedLine = await starved().catch(() =>
                releaseCheck ? 'check/host problem: could not measure renderer after tap timeout' : undefined,
              );
              if (starvedLine) observation.stopped ??= starvedLine;
              else if (!releaseCheck || !observation.stopped) {
                observation.tapFailed = text;
                observation.tapError = tapErrorTail(error.message);
              }
            } else
              observation.stopped = `check/host problem: tap failed: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`;
          }
          break;
        }
      }
      if (!observation.stopped) await page.waitForTimeout(3_000);
      const frame = observation.stopped ? null : await page.locator('.game-frame').boundingBox();
      const canTryInput = frame && observation.tapFailed === undefined;
      const visibleControlBox = async (control: ReturnType<PlayPage['locator']>, required = false) => {
        if (required) {
          // The frame sends its gameplay controls to the shell after the play tap.
          try {
            await control.waitFor({ state: 'visible', timeout: left(10_000) });
          } catch (error) {
            if (!(error instanceof Error) || error.name !== 'TimeoutError') throw error;
            const starvation = observation.stopped ? undefined : await starved();
            observation.stopped ??= starvation ?? 'the required mobile move stick is missing';
            return null;
          }
        } else if (!(await control.isVisible())) return null;
        const box = await control.boundingBox({ timeout: left(5_000) });
        if (!box) throw new Error('a mobile control disappeared before input');
        return box;
      };
      const moveStick = page.locator('[data-stick="move"]').first();
      const firstStick = canTryInput
        ? await visibleControlBox(moveStick, releaseCheck && observation.expectsStick)
        : null;
      if (frame && canTryInput && !observation.stopped) {
        const shot = () => page.screenshot({ clip: frame, scale: 'css', timeout: left(20_000 * factor) });
        const tryInput = async (stick: typeof firstStick) => {
          const exclude = await ownControls(page, frame);
          /* The game's own state, the shell's newest replay keyframe: what a key changed that idling never does (#2143). */
          const gameState = () =>
            page
              .evaluate(async () => {
                const host = window as unknown as {
                  __ogmHost?: { game?: { captureReplay?: () => Promise<{ keyframes?: StateSample[] } | undefined> } };
                };
                const frame = (await host.__ogmHost?.game?.captureReplay?.())?.keyframes?.at(-1);
                return frame && typeof frame.tick === 'number' ? { tick: frame.tick, state: frame.state } : null;
              })
              .catch(() => null);
          const idleStates: StateSample[] = [];
          const keepState = async () => {
            const sample = await gameState();
            if (sample) idleStates.push(sample);
          };
          for (const end = Date.now() + IDLE_STATE_MS; Date.now() < end; await page.waitForTimeout(500))
            await keepState();
          const baseline = await settledBaseline(shot, (ms) => page.waitForTimeout(ms), exclude);
          const { before, idleChange, idlePeak, idleTravel } = baseline;
          writeFileSync(join(out, 'ingame.png'), before);
          observation.frameStddev = await frameStddev(before);
          Object.assign(observation, { idleChange, idlePeak, idleTravel, unsettled: !baseline.settled });
          observation.restless = !baseline.still;
          const right = page.locator('[data-stick="move"][data-dpad] [data-direction="right"]').first();
          const dpad = stick ? await visibleControlBox(right) : null;
          const key = moveKey(manifest);
          const tapButton = page.locator('button[data-action]:visible:not([aria-disabled="true"])').first();
          const hostTap = releaseCheck && !stick && !key && (await tapButton.isVisible());
          const input: PlayInput = stick ? 'stick' : key ? 'key' : hostTap ? 'tap' : 'swipe';
          [observation.mouseSwipe, observation.syntheticTouch] = [input === 'swipe', input === 'stick'];
          const touchTarget = dpad ? right : stick ? moveStick : null;
          await keepState();
          if (input === 'key') await page.keyboard.down(key!);
          else if (input === 'tap') await tapButton.tap({ timeout: left(10_000) });
          else {
            const from = dpad
              ? { x: dpad.x + dpad.width / 2, y: dpad.y + dpad.height / 2 }
              : stick
                ? { x: stick.x + stick.width / 2, y: stick.y + stick.height / 2 }
                : { x: frame.x + frame.width / 2 - 40, y: frame.y + frame.height / 2 };
            if (touchTarget)
              await touchTarget.dispatchEvent('pointerdown', {
                pointerId: 1,
                pointerType: 'touch',
                clientX: from.x,
                clientY: from.y,
              });
            else {
              await page.mouse.move(from.x, from.y);
              await page.mouse.down();
            }
            for (let step = 1; !dpad && step <= 8; step += 1) {
              if (touchTarget)
                await touchTarget.dispatchEvent('pointermove', {
                  pointerId: 1,
                  pointerType: 'touch',
                  clientX: from.x + step * 10,
                  clientY: from.y,
                });
              else await page.mouse.move(from.x + step * 10, from.y);
              await page.waitForTimeout(16);
            }
          }
          // Hold the input as long as the idle wait lasted; then a burst, still holding, shows a small hero walk (#4382).
          await page.waitForTimeout(input === 'key' ? 800 : 670);
          const walk = [await shot(), ...(await burst(shot, (ms) => page.waitForTimeout(ms), 9))];
          const moved = walk[0]!;
          const afterState = await gameState();
          if (input === 'key') await page.keyboard.up(key!);
          else if (touchTarget) await touchTarget.dispatchEvent('pointerup', { pointerId: 1, pointerType: 'touch' });
          else if (input === 'swipe') await page.mouse.up();
          writeFileSync(join(out, 'input.png'), moved);
          observation.input = input;
          observation.steps!.push(
            input === 'key'
              ? `hold ${key} 800 ms`
              : input === 'tap'
                ? 'tap gameplay'
                : `${dpad ? 'd-pad' : input} right`,
          );
          const { inputChange, inputTravel } = Object.assign(observation, await measureInput(baseline, walk, exclude));
          observation.stateChange = afterState ? stateInputChange(idleStates, afterState) : null;
          progress(
            `${input}: idle ${idleChange.toFixed(3)} (peak ${idlePeak.toFixed(3)}, travel ${idleTravel.toFixed(1)}${baseline.still ? '' : ', never still'}), input ${inputChange.toFixed(3)} (travel ${inputTravel.toFixed(1)}), state ${JSON.stringify(observation.stateChange ?? null)}`,
          );
        };
        const [from] = [Date.now(), await tryInput(firstStick)];
        if (firstStick) {
          const took = Date.now() - from;
          const seen = {
            ...{ page, shot, progress, exclude: () => ownControls(page, frame), inPlay: () => moveStick.isVisible() },
            stills: ['ingame.png', 'input.png'].map((name) => join(out, name)),
            /* One more try, and what the check still does after it. */
            hasTime: () => deadline - walkMs - Date.now() > 2 * took + 30_000,
          };
          const again = async () => {
            const stick = await visibleControlBox(moveStick);
            if (stick) await tryInput(stick);
          };
          await pressOnBeforeVerdict(seen, observation, releaseCheck, again);
        }
      }
    }
    if (viewport.name === 'phone') cleanup.earlier = await captureEarlierSave(page, manifest, observation);
    const final = await state();
    if (!updatePlayState(observation, final))
      observation.stopped ??= 'check/host problem: could not read final browser bridge state';
    const replay = await page
      .evaluate(async () => {
        const host = window as unknown as {
          __ogmHost?: { game?: { captureReplay?: () => Promise<unknown> } };
        };
        return host.__ogmHost?.game?.captureReplay ? host.__ogmHost.game.captureReplay() : undefined;
      })
      .catch(() => undefined);
    if (replay !== undefined) {
      const parsedReplay = parseReplay(replay);
      replayPath = join(out, 'session.replay.json');
      writeFileSync(replayPath, `${JSON.stringify(replay, null, 2)}\n`);
      if (!parsedReplay.meta.replayable) {
        replayVerification = { skipped: 'game did not declare deterministic replay support' };
      } else {
        replayVerification = await page.evaluate(async (record) => {
          const host = window as unknown as {
            __ogmHost?: { game?: { verifyReplay?: (replay: unknown) => Promise<ReplayRunnerResult> } };
          };
          if (!host.__ogmHost?.game?.verifyReplay) throw new Error('game frame has no replay verifier');
          return host.__ogmHost.game.verifyReplay(record);
        }, replay);
        if (replayVerification.mismatch)
          observation.stopped = `replay fingerprint mismatch at tick ${replayVerification.mismatch.tick}`;
      }
    }
    const replayFailure = requiredReplayFailure(replayVerification, flags['require-replay'] === true);
    if (replayFailure) observation.stopped ??= replayFailure;
    observation.tryAgain = await tryAgain.isVisible().catch(() => false);
    await page.waitForTimeout(Math.max(0, 60_000 - (Date.now() - opened)));
    if (crashWatch.crashed()) observation.stopped = 'WebKit tab crash';
    await page.screenshot({ path: join(out, 'end.png'), scale: 'css' }).catch(() => undefined);
    if (!observation.stopped && observation.bridgeState === 'ready' && observation.tapFailed === undefined) {
      progress('game menu: Leave game');
      observation.leaveGame = await menuHasLeaveGame(page, left(10_000));
      progress(`Back on ${screens.length} screen(s)`);
      const walked = await walkBackScreens(page, screens, {
        deadline: deadline - SCREEN_MS,
        timeoutMs: SCREEN_MS,
        titleMs: 60_000,
        reload: () =>
          faults!.reload(async () => {
            await page.goto(`${opening}&fresh=1`, { timeout: left(30_000) });
            await page.waitForFunction(
              () => {
                const host = window as unknown as {
                  __ogmHost?: { game?: { bridgeState?: string } };
                  __playTrace?: PlayTraceEntry[];
                };
                return (
                  host.__ogmHost?.game?.bridgeState === 'ready' &&
                  host.__playTrace?.some((entry) => entry.t === 'load.frame')
                );
              },
              null,
              { timeout: left(SCREEN_MS) },
            );
          }),
      });
      if (viewport.name === 'phone') observation.screens = walked;
    }
    crashWatch.dispose();
    crashWatch = undefined;
  } catch (error) {
    const message = error instanceof Error ? error.message.split('\n')[0]! : String(error);
    errors.push(`check: ${message}`);
    observation.stopped = !gameOpened
      ? (observation.stopped ?? `${BROWSER_SETUP_STOP} ${message}`)
      : !deadlineExpired && crashWatch?.crashed()
        ? 'WebKit tab crash'
        : (observation.stopped ?? `check/host problem: ${message}`);
  } finally {
    stopWatchingNetwork?.();
    if (memoryTimer) clearInterval(memoryTimer);
    await memoryPending;
    crashWatch?.dispose();
    clearTimeout(stop);
    if (await verify.pageExceededMemory(browser))
      observation.stopped = gameOpened ? 'page exceeded 4 GB' : `${BROWSER_SETUP_STOP} browser exceeded 4 GB`;
    if (
      measuredPage &&
      judgePlay(
        observation,
        errors.filter((error) => error.startsWith('pageerror:')),
      ).failures.length
    ) {
      try {
        frameCount = await boundedResume(measuredPage.evaluate(samplePlayFrames), 8_000);
        renderer = await boundedResume(measuredPage.evaluate(webglRenderer), 4_000).catch(() => null);
      } catch {
        frameCheckFailed = true;
      }
    }
    transfer = await readTransfer?.();
    try {
      await boundedResume(browser.close(), 8_000);
    } catch (error) {
      observation.stopped ??= 'check/host problem: browser could not close';
      frameCheckFailed = true;
      if (error instanceof BrowserStoppedError) {
        cleanup.stalled = true;
        cleanup.backstop =
          cleanup.priorGameFailure ||
          missingArtifact ||
          (!observedHostProblem && definitivePlayFailure(observation, errors))
            ? EXIT.failed
            : EXIT.host;
      }
    }
    slot.release();
  }
  return report(observation, errors, frameCount, frameCheckFailed);
}

/** Serve the shell's own files from a local web build; the API and auth still go to production. */
async function serveShell(page: PlayPage, app: string, dist: string): Promise<void> {
  const root = resolve(dist);
  await page.route(`${app}/**`, async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname);
    if (path.startsWith('/api/') || path.startsWith('/auth/')) return route.fallback();
    const file = resolve(root, `.${path}`);
    if (file.startsWith(`${root}${sep}`) && existsSync(file) && statSync(file).isFile())
      return route.fulfill({ path: file });
    if (route.request().resourceType() === 'document') return route.fulfill({ path: join(root, 'index.html') });
    return route.continue();
  });
}
