import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { rendererString } from '@ogm/gm-verify';

import { countConsoleErrors, type ConsoleErrors } from './qa-multiplayer-browser.js';
import { forbiddenHost, type QaRole, validMatchEvidence } from './qa-multiplayer-config.js';
import {
  finishRecording,
  PHONE,
  PHONE_SCALE,
  type Recording,
  recordingIn,
  startRecording,
  stopRecording,
  withinDeadline,
} from './qa-multiplayer-record.js';
import { type Game, joinMultiplayerRoom, RoomFailure, startMatch } from './qa-multiplayer-room.js';
import type {
  MatchEvidence,
  MultiplayerJourney,
  QaBrowser,
  QaContext,
  QaPage,
  Seating,
} from './qa-multiplayer-types.js';

type Check = { name: string; ok: boolean; ms: number; detail?: string };
type Client = { context: QaContext; page: QaPage };
const MATCH_MS = 20 * 60_000;
const CODE_WAIT_MS = 30 * 60_000;
export type MultiplayerReport = {
  verdict: 'pass' | 'fail';
  build?: string;
  /** What each browser draws with: a software renderer explains a slow match. */
  renderers: string[];
  checks: Check[];
  /** Each match's own measurements, as its journey returned them, with this machine's median load. */
  matches: { load: number; facts?: unknown }[];
  durationMs: number;
  out: string;
};
export type MultiplayerOptions = {
  origin: string;
  slug: string;
  roles: readonly QaRole[];
  states: string[];
  out: string;
  journey: MultiplayerJourney;
  blocked?: { count: number };
  proxy: string;
  accountDomain: string;
  publicOrigins?: readonly string[];
  /** The scale this machine's browsers were launched with. */
  scale?: number;
  /** The second browser runs on another machine. It can't reach this one's proxy, and its frames cross the network. */
  remote?: boolean;
  rematch?: boolean;
  reload?: boolean;
  /** Everyone in the room. More than `roles` means that another machine runs the rest. */
  players?: number;
  /** Join the room that another machine creates, instead of creating one. */
  join?: boolean;
  /** The private file that carries the room's code: the host's machine writes it and a joining machine reads it. */
  roomFile?: string;
};

/** The code lets its holder into the room, so a joining machine deletes it as soon as it has read it. */
async function takeCode(file: string): Promise<string> {
  for (const until = Date.now() + CODE_WAIT_MS; Date.now() < until; await delay(1_000)) {
    try {
      const code = readFileSync(file, 'utf8').trim();
      if (!/^[A-Za-z0-9_-]+$/u.test(code)) continue;
      rmSync(file);
      return code;
    } catch {
      // The host's machine has not created the room yet.
    }
  }
  throw new RoomFailure('no room code arrived from the other machine');
}

async function createClient(
  browser: QaBrowser,
  index: number,
  options: MultiplayerOptions,
  scale: number,
  errors: ConsoleErrors,
  blocked: { count: number },
): Promise<Client> {
  const remote = options.remote === true && index === 1;
  const context = await browser.newContext({
    storageState: options.states[index]!,
    viewport: PHONE,
    deviceScaleFactor: scale,
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
    ...(remote ? {} : { proxy: { server: options.proxy, bypass: '<-loopback>' } }),
  });
  try {
    if (remote)
      await context.route(
        (url) => forbiddenHost(url.href, options.publicOrigins),
        (route) => {
          blocked.count += 1;
          return route.abort();
        },
      );
    await withinDeadline(options.journey.install(context), 60_000);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    countConsoleErrors(page, errors);
    return { context, page };
  } catch (error) {
    await context.close();
    throw error;
  }
}

function median(values: number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
}

/** Play one match and sample this machine's load, because a starved machine explains a slow or uneven match. */
async function playMatch(
  pages: QaPage[],
  options: MultiplayerOptions,
  seating: Seating,
  match: number,
): Promise<{ load: number; evidence: MatchEvidence }> {
  const loads = [loadavg()[0]!];
  const sampler = setInterval(() => loads.push(loadavg()[0]!), 5_000);
  try {
    // The reload waits for the last match, so the first one is recorded without a loading screen.
    const reload = options.reload === true && match === (options.rematch ? 1 : 0);
    const play = options.journey.play(pages, { match, reload, ...seating });
    return { evidence: await withinDeadline(play, MATCH_MS), load: median(loads) };
  } finally {
    clearInterval(sampler);
  }
}

type RecordedMatch = { name: string; recording: Recording; keep: boolean };

/** Close the browsers, then encode. Encoding blocks this process, which also carries the browsers' traffic. */
async function closeRun(
  clients: Client[],
  recordings: RecordedMatch[],
  errors: ConsoleErrors,
  blocked: { count: number },
): Promise<Check[]> {
  const checks: Check[] = [];
  const closed = await Promise.allSettled(clients.map(({ context }) => withinDeadline(context.close(), 90_000)));
  checks.push({ name: 'browsers closed', ok: closed.every((entry) => entry.status === 'fulfilled'), ms: 0 });
  for (const { name, recording, keep } of recordings) {
    const at = Date.now();
    checks.push({ name, ok: finishRecording(recording, keep), ms: Date.now() - at });
  }
  checks.push({
    name: 'no console errors',
    ok: errors.count === 0,
    ms: 0,
    ...(errors.count ? { detail: `${errors.count}: ${errors.seen.join(', ')}` } : {}),
  });
  checks.push({ name: 'no public app traffic', ok: blocked.count === 0, ms: 0 });
  return checks;
}

/** A new private run directory prevents a failed run from being mistaken for an older pass. */
export async function qaMultiplayer(browsers: QaBrowser[], options: MultiplayerOptions): Promise<MultiplayerReport> {
  mkdirSync(options.out, { recursive: true, mode: 0o700 });
  const dir = mkdtempSync(join(options.out, `${options.slug}-`));
  const started = Date.now();
  const clients: Client[] = [];
  const checks: Check[] = [];
  const matches: MultiplayerReport['matches'] = [];
  const blocked = options.blocked ?? { count: 0 };
  const errors: ConsoleErrors = { count: 0, seen: [] };
  const recordings: RecordedMatch[] = [];
  const scales = browsers.map((_, index) => (options.remote && index === 1 ? 1 : (options.scale ?? PHONE_SCALE)));
  const players = options.players ?? browsers.length;
  const seating: Seating = { players, first: options.join ? players - browsers.length : 0 };
  let build: string | undefined;
  let renderers: string[] = [];
  const check = async <T>(name: string, action: () => Promise<T>): Promise<T> => {
    const at = Date.now();
    try {
      const result = await action();
      checks.push({ name, ok: true, ms: Date.now() - at });
      return result;
    } catch (error) {
      const detail = error instanceof RoomFailure ? { detail: error.message } : {};
      checks.push({ name, ok: false, ms: Date.now() - at, ...detail });
      throw error;
    }
  };
  const runMatch = async (pages: QaPage[], match: number) => {
    const label = match ? 'rematch: ' : '';
    // Start after the lobby closes and stop before the next one, so no recording shows an invite or a sign-in screen.
    const recording = recordingIn(
      dir,
      match ? 'rematch' : 'match',
      pages.map((_, index) => seating.first + index + 1),
    );
    let clean = false;
    try {
      await check(`${label}start match recording`, async () => {
        if (!(await startRecording(pages, scales, recording)))
          throw new RoomFailure('a browser could not start its match recording');
      });
      await check(`${label}crossed attack and both end screens`, async () => {
        const { evidence, load } = await playMatch(pages, options, seating, match);
        matches.push({ load, facts: evidence.facts });
        if (evidence.problems?.length) throw new RoomFailure(evidence.problems.join('; '));
        if (!validMatchEvidence(evidence)) throw new Error('match evidence missing');
      });
      clean = true;
    } finally {
      const stopped = await stopRecording(pages, recording);
      recordings.push({ name: `${label}stills and side-by-side clip`, recording, keep: clean && stopped });
    }
  };
  try {
    await check(`${browsers.length} isolated browsers`, async () => {
      for (const [index, browser] of browsers.entries())
        clients.push(await createClient(browser, index, options, scales[index]!, errors, blocked));
    });
    const pages = clients.map((client) => client.page);
    const code = options.join
      ? await check('room code from the other machine', () => takeCode(options.roomFile!))
      : undefined;
    const game: Game = await check('fixed accounts, same room, ready and start', () =>
      joinMultiplayerRoom(pages, {
        ...options,
        ...seating,
        ...(code ? { code } : {}),
        share: (created) => {
          if (options.roomFile) writeFileSync(options.roomFile, `${created}\n`, { mode: 0o600 });
        },
      }),
    );
    build = pages[0]!.frames().flatMap((frame) => /\/(build_[A-Za-z0-9]+)\//u.exec(frame.url())?.[1] ?? [])[0];
    renderers = await Promise.all(pages.map((page) => rendererString(page)));
    await runMatch(pages, 0);
    if (options.rematch) {
      await check('rematch: same room, ready and start', async () => {
        if (!options.journey.rematch) throw new RoomFailure('this journey has no rematch');
        await options.journey.rematch(pages);
        await startMatch(pages, game, options.journey, seating);
      });
      await runMatch(pages, 1);
    }
  } catch {
    // Playwright errors can include session or invite URLs; the failed check is enough to locate the problem.
  } finally {
    checks.push(...(await closeRun(clients, recordings, errors, blocked)));
  }
  const report: MultiplayerReport = {
    verdict: checks.every((entry) => entry.ok) ? 'pass' : 'fail',
    ...(build ? { build } : {}),
    renderers,
    checks,
    matches,
    durationMs: Date.now() - started,
    out: dir,
  };
  writeFileSync(join(dir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  return report;
}
