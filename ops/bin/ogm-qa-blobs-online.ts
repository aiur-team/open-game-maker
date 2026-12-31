#!/usr/bin/env node
// Plays a whole online Blobs match with two QA accounts in two phone browsers (#3379, #3424): A hosts in WebKit, B joins
// in Chromium over a connection that the run cuts and restores.
//
// usage: ogm-qa-blobs-online.ts [--app <address>] [--until-match] [--public] [--chromium] [--minutes <n>]
//                              [--out <dir>]
//
//   --app       the app to play in, instead of the host's own QA address
//   --until-match  stop once the match runs for both players: the short check's part (ogm-qa-short.ts)
//   --public    run once against the public app instead of the tailnet preview (never set by a hook)
//   --chromium  both players in Chromium, to look into a fault on a machine too slow for WebKit (never set by a hook)
//   --minutes   the run's time limit, 6 by default; a longer one stretches every wait with it, for a slow machine
//   --out       where the run's private folder goes (default: $OGM_QA_ROOT/blobs-online)
//
// The accounts are the fixed QA maker and player (ops/bin/ogm-qa-health-sessions). A run spends one of the maker's ten
// room invitations a day, or one of the player's once those are gone. It prints one line per step and saves
// report.json; a step that does not pass also leaves a picture of both screens and a trace of both browsers there.
//
// exit 0 every step passed; 1 a step failed; 75 inconclusive (a machine too slow, no session, no invitation left).
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs, parseEnv } from 'node:util';

import { MUTE_AUDIO_ARGS, MUTED_AUDIO_ENV } from '../../packages/gm-verify/src/mute.ts';
import { acquireSlot } from '../../packages/gm-verify/src/semaphore.ts';
import { openLink, type Link } from './blobs-online-link.ts';
import * as steps from './blobs-online-match.ts';
import { view, type Player } from './blobs-online-play.ts';
import {
  Blocked,
  exitCode,
  judge,
  median,
  slowest,
  Spent,
  verdict,
  type Result,
  type StepReport,
} from './blobs-online-report.ts';
import { qaAppOrigin } from './qa-app-origin.ts';

const require = createRequire(join(import.meta.dirname, '../../packages/gm-verify/package.json'));
const { chromium, devices, webkit } = require('playwright') as typeof import('playwright');
type Browser = import('playwright').Browser;
type Cookie = { name: string; value: string };

const RUN_MINUTES = 6;
const STEPS = [
  ['room and copied link', steps.createAndCopy],
  ['second player joins by link', steps.joinByLink],
  ['match starts for both', steps.startMatch],
  ['attacks both ways', steps.attacksBothWays],
  ['10 s without a connection', steps.dropAndReturn],
  ['same winner and rematch', steps.finishAndRematch],
  ['leave and return', steps.leaveAndReturn],
] as const;
/** The steps of the short check: a room, a second player, a running match. */
const UNTIL_MATCH = 3;

function session(role: string): Cookie {
  const dir = process.env.OGM_ENV_DIR || join(homedir(), '.config/ogm/env');
  let values: Record<string, string | undefined> = {};
  try {
    values = parseEnv(readFileSync(join(dir, `qa-health-${role}.env`), 'utf8'));
  } catch {
    // Reported below, without the path.
  }
  const { OGM_QA_SESSION_COOKIE_NAME: name, OGM_QA_SESSION_COOKIE: value, OGM_QA_SESSION_EXPIRES: expires } = values;
  if (!name || !value || !(Date.parse(expires ?? '') > Date.now())) throw new Blocked(`no fresh QA ${role} session`);
  return { name, value };
}

async function api<T>(app: string, { name, value }: Cookie, path: string): Promise<T> {
  const response = await fetch(new URL(`/api/v1/${path}`, app), {
    headers: { cookie: `${name}=${value}` },
    signal: AbortSignal.timeout(20_000),
    redirect: 'error',
  }).catch(() => undefined);
  if (!response?.ok) throw new Blocked(`the app answered ${response?.status ?? 'nothing'} before the match`);
  return (await response.json()) as T;
}

async function player(browser: Browser, app: string, name: string, cookie: Cookie, proxy?: string): Promise<Player> {
  const touch = browser.browserType() === chromium;
  const context = await browser.newContext({
    ...devices[touch ? 'Pixel 7' : 'iPhone 13'],
    /* A phone's size and layout without its pixel density, which this machine would have to draw in software. */
    deviceScaleFactor: 1,
    serviceWorkers: 'block',
    ...(proxy ? { proxy: { server: proxy } } : {}),
  });
  context.setDefaultTimeout(60_000);
  await context.addCookies([{ ...cookie, url: app }]);
  /* Without its film, which would read back every frame of a game this machine can hardly draw. */
  await context.tracing.start({ sources: false });
  return { name, page: await context.newPage(), touch, aim: 'rest' };
}

/** Each browser's frames a second since the step began. */
const fpsSince = (players: Player[], before: number[]) =>
  Promise.all(players.map(async (one, i) => (await view(one)).fps.slice(before[i])));

/** Run the steps in order. Once one does not pass, the ones after it have nothing to stand on. */
async function run(match: steps.Match, out: string, planned: readonly (typeof STEPS)[number][]): Promise<StepReport[]> {
  const report: StepReport[] = [];
  const players = [match.a, match.b];
  const hands: Promise<unknown>[] = [];
  let over = false;
  for (const [step, action] of planned) {
    const started = Date.now();
    const before = await Promise.all(players.map(async (one) => (await view(one)).fps.length));
    let outcome: { result: Result; detail: string };
    try {
      outcome = { result: 'pass', detail: await action(match) };
      if (match.playing && !hands.length) hands.push(steps.play(match, () => over));
    } catch (error) {
      if (error instanceof Spent) throw error;
      outcome = judge(error, slowest(await fpsSince(players, before)));
      const name = step.replaceAll(' ', '-');
      for (const { name: who, page } of players) {
        await page.screenshot({ path: join(out, `${name}-${who}.png`), timeout: 20_000 }).catch(() => undefined);
        await page
          .context()
          .tracing.stop({ path: join(out, `${name}-${who}.zip`) })
          .catch(() => undefined);
      }
    }
    const fps = (await fpsSince(players, before)).map((rates) => median(rates) ?? null);
    report.push({ step, ...outcome, seconds: Math.round((Date.now() - started) / 1000), fps });
    console.log(`${outcome.result} ${step} (${report.at(-1)!.seconds} s, ${fps.join(' and ')} fps): ${outcome.detail}`);
    if (outcome.result !== 'pass') break;
  }
  over = true;
  await Promise.all(hands);
  return report;
}

async function main(): Promise<Result> {
  const { values } = parseArgs({
    options: {
      app: { type: 'string' },
      'until-match': { type: 'boolean' },
      public: { type: 'boolean' },
      chromium: { type: 'boolean' },
      minutes: { type: 'string' },
      out: { type: 'string' },
    },
  });
  const open = values.public === true;
  const env = { ...process.env, OGM_QA_ALLOW_PUBLIC: open ? '1' : undefined };
  const app = open ? qaAppOrigin(env, values.app ?? publicOrigin()) : qaAppOrigin(env, values.app);
  const planned = values['until-match'] ? STEPS.slice(0, UNTIL_MATCH) : STEPS;
  const cookies = [session('maker'), session('player')] as const;
  const [host, guest] = await Promise.all(cookies.map((cookie) => api<{ user: { id: string } }>(app, cookie, 'me')));
  if (host!.user.id === guest!.user.id) throw new Blocked('the two QA sessions are one account');
  const { game } = await api<{ game: steps.Game }>(app, cookies[0], 'games/resolve/blobs');

  const root = values.out ?? join(process.env.OGM_QA_ROOT || join(homedir(), '.local/state/ogm/qa'), 'blobs-online');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const out = mkdtempSync(join(root, `${new Date().toISOString().replace(/[:.]/gu, '-')}-`));
  const slot = await acquireSlot({ runtimeDir: process.env.XDG_RUNTIME_DIR }).catch(() => {
    throw new Blocked('no free browser slot on this machine');
  });
  const browsers: Browser[] = [];
  let link: Link | undefined;
  try {
    link = await openLink(open);
    /* The preview is on a private address, which Chromium otherwise asks the player about. */
    const args = [...MUTE_AUDIO_ARGS, '--disable-quic', '--disable-features=LocalNetworkAccessChecks'];
    const android = () => chromium.launch({ args: ['--use-angle=gl-egl', '--ignore-gpu-blocklist', ...args] });
    const iphone = () => webkit.launch({ env: { ...process.env, ...MUTED_AUDIO_ENV } });
    browsers.push(await (values.chromium ? android() : iphone()));
    browsers.push(await android());
    const patience = Math.max(1, Number(values.minutes ?? RUN_MINUTES) / RUN_MINUTES);
    const deadline = Date.now() + patience * RUN_MINUTES * 60_000;
    const attempt = async (host: Cookie, guest: Cookie) => {
      const a = await player(browsers[0]!, app, 'A', host);
      const b = await player(browsers[1]!, app, 'B', guest, link!.url);
      return run(
        { app, game, a, b, link: link!, deadline, patience, room: '', invite: '', playing: false },
        out,
        planned,
      );
    };
    const report = await attempt(cookies[0], cookies[1]).catch((error: unknown) => {
      if (!(error instanceof Spent)) throw error;
      return attempt(cookies[1], cookies[0]);
    });
    const result = verdict(report, planned.length);
    writeFileSync(join(out, 'report.json'), `${JSON.stringify({ result, steps: report }, null, 2)}\n`, { mode: 0o600 });
    const last = report.at(-1)!;
    console.log(
      result === 'pass'
        ? `blobs-online: all ${planned.length} steps passed${values.chromium ? ', both players in Chromium' : ''}`
        : `blobs-online: ${result} at step ${report.length} of ${planned.length}, ${last.step}; pictures and traces in ${out}`,
    );
    return result;
  } finally {
    await Promise.allSettled(browsers.map((browser) => browser.close()));
    link?.close();
    slot.release();
  }
}

/** The public app's address, from the host's own configuration. */
function publicOrigin(): string {
  const dir = process.env.OGM_ENV_DIR || join(homedir(), '.config/ogm/env');
  const origin = parseEnv(readFileSync(join(dir, 'web.env'), 'utf8')).OGM_PUBLIC_APP_ORIGIN;
  if (!origin) throw new Blocked('no public app address configured');
  return origin;
}

let result: Result = 'inconclusive';
try {
  result = await main();
} catch (error) {
  console.error(`blobs-online: inconclusive: ${judge(error, undefined).detail}`);
}
console.log(`exit=${exitCode(result)} qa-blobs-online`);
process.exit(exitCode(result));
