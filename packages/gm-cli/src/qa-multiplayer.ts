import { mkdirSync, mkdtempSync, readdirSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

import { sideBySide } from '@ogm/gm-verify';

import { countConsoleErrors } from './qa-multiplayer-browser.js';
import { validMatchEvidence } from './qa-multiplayer-config.js';
import { joinMultiplayerRoom, RoomFailure } from './qa-multiplayer-room.js';
import type { MultiplayerJourney, Pair, QaBrowser, QaContext, QaPage } from './qa-multiplayer-types.js';

type Check = { name: string; ok: boolean; ms: number; detail?: string };
type Client = { context: QaContext; page: QaPage; started: number };
export type MultiplayerReport = { verdict: 'pass' | 'fail'; checks: Check[]; durationMs: number; out: string };

/** Bound game-provided code so an abandoned journey cannot hold the browsers indefinitely. */
export async function withinDeadline<T>(action: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      action,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('journey timed out')), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function createClient(
  browser: QaBrowser,
  storageState: string,
  dir: string,
  journey: MultiplayerJourney,
  errors: { count: number },
  proxy: string,
): Promise<Client> {
  const context = await browser.newContext({
    storageState,
    viewport: { width: 960, height: 720 },
    serviceWorkers: 'block',
    proxy: { server: proxy, bypass: '<-loopback>' },
    recordVideo: { dir, size: { width: 960, height: 720 } },
  });
  try {
    await withinDeadline(journey.install(context), 60_000);
    const started = Date.now();
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    countConsoleErrors(page, errors);
    return { context, page, started };
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function finishClients(
  clients: Client[],
  dir: string,
  videoDir: string,
  matchStarted?: number,
): Promise<boolean> {
  let ok = clients.length === 2 && matchStarted !== undefined;
  const videos: string[] = [];
  const started = Math.max(matchStarted ?? Infinity, ...clients.map((client) => client.started));
  for (const [index, client] of clients.entries()) {
    const video = client.page.video();
    try {
      if (matchStarted !== undefined) await client.page.screenshot({ path: join(dir, `player-${index + 1}.png`) });
    } catch {
      ok = false;
    }
    try {
      await client.context.close();
      if (!video) throw new Error('recording missing');
      const path = resolve(await video.path());
      if (dirname(path) !== resolve(videoDir)) throw new Error('unexpected recording path');
      videos.push(path);
    } catch {
      ok = false;
    }
  }
  try {
    if (!ok) throw new Error('missing capture');
    sideBySide(
      videos,
      join(dir, 'match.mp4'),
      true,
      'ffmpeg',
      clients.map((client) => (started - client.started) / 1000),
    );
    if (statSync(join(dir, 'match.mp4')).size === 0) throw new Error('empty recording');
  } catch {
    ok = false;
  }
  try {
    for (const file of readdirSync(videoDir, { withFileTypes: true })) {
      if (!file.isFile()) {
        ok = false;
        continue;
      }
      unlinkSync(join(videoDir, file.name));
    }
    rmdirSync(videoDir);
  } catch {
    ok = false;
  }
  return ok;
}

/** A new private run directory prevents a failed run from being mistaken for an older pass. */
export async function qaMultiplayer(
  browser: QaBrowser,
  options: {
    origin: string;
    slug: string;
    states: Pair<string>;
    out: string;
    journey: MultiplayerJourney;
    blocked?: { count: number };
    proxy: string;
    accountDomain: string;
  },
): Promise<MultiplayerReport> {
  mkdirSync(options.out, { recursive: true, mode: 0o700 });
  const dir = mkdtempSync(join(options.out, `${options.slug}-`));
  const videoDir = mkdtempSync(join(tmpdir(), 'gm-multiplayer-video-'));
  const started = Date.now();
  const clients: Client[] = [];
  const checks: Check[] = [];
  const blocked = options.blocked ?? { count: 0 };
  const errors = { count: 0 };
  let matchStarted: number | undefined;
  const check = async (name: string, action: () => Promise<void>) => {
    const at = Date.now();
    try {
      await action();
      checks.push({ name, ok: true, ms: Date.now() - at });
    } catch (error) {
      checks.push({
        name,
        ok: false,
        ms: Date.now() - at,
        ...(error instanceof RoomFailure ? { detail: error.message } : {}),
      });
      throw error;
    }
  };
  try {
    await check('two isolated browsers', async () => {
      for (const state of options.states)
        clients.push(await createClient(browser, state, videoDir, options.journey, errors, options.proxy));
    });
    const pages = clients.map((client) => client.page) as Pair<QaPage>;
    await check('fixed accounts, same room, ready and start', () =>
      joinMultiplayerRoom(pages, options.origin, options.slug, options.accountDomain),
    );
    matchStarted = Date.now();
    await check('crossed attack and both end screens', async () => {
      if (!validMatchEvidence(await withinDeadline(options.journey.play(pages), 10 * 60_000)))
        throw new Error('match evidence missing');
    });
  } catch {
    // Playwright errors can include session or invite URLs; the failed check is enough to locate the problem.
  } finally {
    const at = Date.now();
    checks.push({
      name: 'stills and side-by-side clip',
      ok: await finishClients(clients, dir, videoDir, matchStarted),
      ms: Date.now() - at,
    });
    checks.push({ name: 'no console errors', ok: errors.count === 0, ms: 0 });
    checks.push({ name: 'no public app traffic', ok: blocked.count === 0, ms: 0 });
  }
  const report: MultiplayerReport = {
    verdict: checks.every((entry) => entry.ok) ? 'pass' : 'fail',
    checks,
    durationMs: Date.now() - started,
    out: dir,
  };
  writeFileSync(join(dir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  return report;
}
