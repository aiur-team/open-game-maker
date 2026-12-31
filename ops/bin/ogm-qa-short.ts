#!/usr/bin/env node
// The short check (#4132): can people play this version of the app? About five minutes, on any machine, against a given
// address. The long run (all sizes, load times, chat, voice) stays with ogm-qa-mvp and the hooks. Nothing calls this yet.
//
// usage: ogm-qa-short.ts [--app <address>] [--sha <commit>] [--minutes <n>] [--jobs <n>] [--out <dir>]
//
//   --app      the app to check (default: the QA address, qa-app-origin.ts). The public app is refused like in every QA
//              command, unless a person sets OGM_QA_ALLOW_PUBLIC=1 for one run
//   --sha      the commit that the address has to serve (default: whichever it serves)
//   --minutes  the time limit, 10 by default; a run that reaches it is inconclusive
//   --jobs     how many games open at once (default: one per four processors, at most four)
//   --out      where the run's private folder goes (default: $OGM_QA_ROOT/short)
//
// Steps: sign in, open every released game, write a save and read it back, two players join a room and start a match.
// A machine needs this checkout, installed and built, with Playwright's Chromium and WebKit, `flock`, and in
// $OGM_ENV_DIR (~/.config/ogm/env) the sessions qa-health-maker.env and qa-health-player.env and OGM_QA_GAME_ID in
// qa.env. Each run spends one of the ten room invitations a day of a QA account.
//
// It prints a line per step, then the answer: passed, failed or inconclusive. A machine that is too slow or too busy
// (OGM_QA_MIN_FPS, 20 frames a second on an empty page; OGM_QA_LOAD_MAX, 1.0 per processor), a missing session or an app
// that does not answer is inconclusive, never failed. report.json holds the same, and which machine ran it.
//
// exit 0 passed; 1 failed; 75 inconclusive; 64 bad usage; 65 no address, or one that QA refuses.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, homedir, hostname, loadavg } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { MUTE_AUDIO_ARGS } from '../../packages/gm-verify/src/mute.ts';
import { acquireSlot } from '../../packages/gm-verify/src/semaphore.ts';
import { Blocked, exitCode, Fault, judge, Late, type Result } from './blobs-online-report.ts';
import { qaAppOrigin } from './qa-app-origin.ts';
import * as steps from './qa-short-steps.ts';

type Browser = import('playwright').Browser;
type FrameControl = typeof import('../../packages/gm-cli/src/qa-frame-control.ts');
type Run = { app: string; env: string; out: string; sha?: string; jobs: number; deadline: number; browser: Browser };

const root = join(import.meta.dirname, '../..');
/* The slowest released game reports its first frame after about 50 s on the release host. */
const OPEN_MS = 90_000;
const PHONE = { width: 390, height: 844 };

const usage = (): never => {
  console.error('usage: ogm-qa-short.ts [--app <address>] [--sha <commit>] [--minutes <n>] [--jobs <n>] [--out <dir>]');
  process.exit(64);
};

function options() {
  try {
    const text = { type: 'string' } as const;
    return parseArgs({ options: { app: text, sha: text, minutes: text, jobs: text, out: text } }).values;
  } catch {
    return usage();
  }
}

const left = ({ deadline }: Run) => Math.max(0, deadline - Date.now());

async function signIn(run: Run): Promise<string> {
  const served = await steps.servedBuild(run.app);
  if (run.sha && served !== run.sha)
    throw new Fault(`expected version ${run.sha.slice(0, 12)}; the address serves ${served.slice(0, 12)}`);
  const maker = steps.session(run.env, 'maker');
  await steps.signedIn(run.app, [maker, steps.session(run.env, 'player')]);
  const args = launchArgs();
  const { checkApp } = await import('../../apps/web/tools/check-app.mjs');
  await checkApp({ origin: run.app, sha: served, cookie: maker, launch: { args }, say: () => undefined }).catch(
    (error: Error) => {
      throw new Fault(error.message.split('\n')[0]);
    },
  );
  return `version ${served.slice(0, 12)}: the sign-in page and the games list open, both accounts are signed in`;
}

/** Open one game as a player does and wait for its first picture. Nothing is saved. */
async function openGame(run: Run, cookie: steps.Cookie, { id, title }: steps.ListedGame): Promise<void> {
  const context = await run.browser.newContext({
    viewport: PHONE,
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  });
  try {
    await context.addCookies([{ ...cookie, url: run.app }]);
    await context.route(
      (url) => url.origin === run.app && url.pathname.startsWith(`/api/v1/games/${id}/saves`),
      (route) => (route.request().method() === 'GET' ? route.continue() : route.abort()),
    );
    const page = await context.newPage();
    const [started, limit] = [Date.now(), Math.min(OPEN_MS, left(run))];
    const late = () => {
      const waited = Math.round((Date.now() - started) / 1000);
      return new Late(`${title} to show its first picture`, 'none', waited, limit < OPEN_MS);
    };
    try {
      await page.goto(new URL(`/g/${encodeURIComponent(id)}?mode=play&test=1`, run.app).href, {
        waitUntil: 'domcontentloaded',
        timeout: Math.max(1, limit),
      });
      /* `test=1` lets the page say what the player sees of the game (GameScreen.tsx). */
      const state = await page.waitForFunction(
        () => {
          const host = (window as unknown as { __ogmHost?: { game?: { bridgeState?: string; firstFrame?: boolean } } })
            .__ogmHost;
          if (host?.game?.bridgeState === 'error') return 'error';
          return host?.game?.bridgeState === 'ready' && host.game.firstFrame ? 'ready' : false;
        },
        null,
        { timeout: Math.max(1, limit - (Date.now() - started)), polling: 250 },
      );
      if ((await state.jsonValue()) === 'error') throw new Fault(`${title} does not start; the app shows an error`);
    } catch (error) {
      if ((error as Error).name === 'TimeoutError') throw late();
      throw error;
    }
  } catch (error) {
    await context
      .pages()[0]
      ?.screenshot({ path: join(run.out, `game-${id.replace(/[^\w-]/gu, '')}.png`), timeout: 10_000 })
      .catch(() => undefined);
    throw error;
  } finally {
    await context.close().catch(() => undefined);
  }
}

async function openGames(run: Run): Promise<string> {
  const player = steps.session(run.env, 'player');
  const games = await steps.releasedGames(run.app, player);
  const slot = await acquireSlot({
    runtimeDir: process.env.XDG_RUNTIME_DIR,
    waitMs: Math.min(90_000, left(run)),
  }).catch(() => {
    throw new Blocked('no free browser slot on this machine');
  });
  const problems: { result: Result; detail: string }[] = [];
  const waiting = [...games];
  try {
    const worker = async () => {
      for (let game = waiting.shift(); game; game = waiting.shift())
        await openGame(run, player, game).catch((error: unknown) => {
          problems.push(judge(error, undefined));
        });
    };
    await Promise.all(Array.from({ length: Math.min(run.jobs, games.length) }, worker));
  } finally {
    slot.release();
  }
  if (!problems.length) return `${games.length} released ${games.length === 1 ? 'game' : 'games'} opened`;
  const text = problems.map(({ detail }) => detail).join('; ');
  throw problems.some(({ result }) => result === 'fail') ? new Fault(text) : new Blocked(text);
}

const save = (run: Run) => steps.saveAndReadBack(run.app, steps.session(run.env, 'maker'), steps.ownGame(run.env));

/** The first steps of the online match check, in a process of its own: it brings its browsers and its own verdict. */
async function room(run: Run): Promise<string> {
  const command = process.env.OGM_QA_BLOBS_ONLINE || join(root, 'ops/bin/ogm-qa-blobs-online.ts');
  const args = ['--until-match', '--app', run.app, '--out', join(run.out, 'room')];
  if (process.env.OGM_QA_ALLOW_PUBLIC === '1') args.push('--public');
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let said = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (said += String(data)));
  let stopped = false;
  const stop = (signal: NodeJS.Signals) => {
    stopped = true;
    try {
      process.kill(-child.pid!, signal);
    } catch {
      // It ended by itself.
    }
  };
  const timers = [setTimeout(() => stop('SIGTERM'), left(run)), setTimeout(() => stop('SIGKILL'), left(run) + 10_000)];
  const code = await new Promise<number | null>((resolve) => {
    child.on('error', () => resolve(null));
    child.on('close', resolve);
  });
  timers.forEach(clearTimeout);
  writeFileSync(join(run.out, 'room.log'), said, { mode: 0o600 });
  if (stopped) throw new Blocked('the run was out of time');
  const lines = said.split('\n').filter((line) => line && !line.startsWith('exit='));
  if (code === 0) return 'two players joined one room and started a match';
  const reason = lines.find((line) => /^(?:fail|inconclusive) /u.test(line)) ?? lines.at(-1) ?? 'no report';
  throw code === 1 ? new Fault(reason) : new Blocked(reason);
}

function launchArgs(): string[] {
  /* ANGLE on Vulkan reaches the release host's graphics; the page may ask a preview on a private address. */
  const draw =
    process.env.GM_VERIFY_SOFTWARE_GL === '1'
      ? ['--use-angle=swiftshader']
      : ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'];
  return [...draw, ...MUTE_AUDIO_ARGS, '--disable-features=LocalNetworkAccessChecks'];
}

/** The frames that this machine draws of an empty page, as `gm qa health-check` measures them, and its load. */
async function measure(browser: Browser, control: FrameControl): Promise<steps.Machine> {
  const load = (loadavg()[0] ?? 0) / Math.max(1, availableParallelism());
  try {
    const blank = await control.measureBlankFrameRate(browser, PHONE);
    return { load, fps: Math.min(blank, await control.measureRenderedFrameRate(browser, PHONE)) };
  } catch {
    return { load, fps: null };
  }
}

const STEPS = [
  ['sign in', signIn],
  ['open every released game', openGames],
  ['write a save and read it back', save],
  ['two players start a match', room],
] as const;

async function main(): Promise<Result> {
  const values = options();
  const minutes = Number(values.minutes ?? 10);
  const jobs = Number(values.jobs ?? Math.min(4, Math.max(1, Math.floor(availableParallelism() / 4))));
  if (!(minutes > 0) || !Number.isInteger(jobs) || jobs < 1 || (values.sha && !/^[0-9a-f]{40}$/u.test(values.sha)))
    usage();
  let app: string;
  try {
    app = qaAppOrigin(process.env, values.app);
  } catch (error) {
    console.error(`short check: ${(error as Error).message}`);
    process.exit(65);
  }
  const limits = { fps: Number(process.env.OGM_QA_MIN_FPS || 20), load: Number(process.env.OGM_QA_LOAD_MAX || 1) };
  const folder = values.out ?? join(process.env.OGM_QA_ROOT || join(homedir(), '.local/state/ogm/qa'), 'short');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const out = mkdtempSync(join(folder, `${new Date().toISOString().replace(/[:.]/gu, '-')}-`));
  const { chromium } = createRequire(join(root, 'packages/gm-verify/package.json'))(
    'playwright',
  ) as typeof import('playwright');
  const control = (await import(join(root, 'packages/gm-cli/dist/qa-frame-control.js'))) as FrameControl;
  const browser = await chromium.launch({ args: launchArgs() });
  const run: Run = {
    app,
    out,
    jobs,
    browser,
    sha: values.sha,
    env: process.env.OGM_ENV_DIR || join(homedir(), '.config/ogm/env'),
    deadline: Date.now() + minutes * 60_000,
  };
  const report: steps.Step[] = [];
  let machine: steps.Machine | undefined;
  try {
    for (const [step, action] of STEPS) {
      const started = Date.now();
      let outcome: { result: Result; detail: string };
      try {
        if (!left(run)) throw new Blocked('the run was out of time');
        outcome = { result: 'pass', detail: await action(run) };
      } catch (error) {
        outcome = judge(error, undefined);
      }
      if (outcome.result === 'fail') {
        machine = await measure(browser, control);
        outcome = steps.settle(outcome, steps.tooSlow(machine, limits));
      }
      report.push({ step, ...outcome, seconds: Math.round((Date.now() - started) / 1000) });
      console.log(`${steps.ANSWER[outcome.result]} ${step} (${report.at(-1)!.seconds} s): ${outcome.detail}`);
      /* Without a session or a page, the other steps only repeat the same problem. */
      if (step === 'sign in' && outcome.result !== 'pass') break;
    }
  } finally {
    await browser.close().catch(() => undefined);
  }
  const result = steps.answer(report, STEPS.length);
  const ran = { name: hostname(), processors: availableParallelism(), ...machine };
  writeFileSync(
    join(out, 'report.json'),
    `${JSON.stringify({ answer: steps.ANSWER[result], app, machine: ran, steps: report }, null, 2)}\n`,
    { mode: 0o600 },
  );
  console.log(`short check: ${steps.ANSWER[result]}; report in ${out}`);
  return result;
}

let result: Result = 'inconclusive';
try {
  result = await main();
} catch (error) {
  /* The check itself broke, before or between its steps. That says nothing about the app. */
  console.error(`short check: inconclusive: ${(error as Error).message.split('\n')[0]}`);
}
console.log(`exit=${exitCode(result)} qa-short`);
process.exit(exitCode(result));
