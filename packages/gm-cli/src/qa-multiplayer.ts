import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { sideBySide } from '@ogm/gm-verify';

import { countConsoleErrors } from './qa-multiplayer-browser.js';
import { validMatchEvidence } from './qa-multiplayer-config.js';
import { joinMultiplayerRoom, RoomFailure } from './qa-multiplayer-room.js';
import type { MultiplayerJourney, Pair, QaBrowser, QaContext, QaPage } from './qa-multiplayer-types.js';

type Check = { name: string; ok: boolean; ms: number; detail?: string };
type Client = { context: QaContext; page: QaPage };
const MATCH_VIEWPORT = { width: 960, height: 720 };
const RECORDING_TIMEOUT_MS = 90_000;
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
  journey: MultiplayerJourney,
  errors: { count: number },
  proxy: string,
): Promise<Client> {
  const context = await browser.newContext({
    storageState,
    viewport: MATCH_VIEWPORT,
    serviceWorkers: 'block',
    proxy: { server: proxy, bypass: '<-loopback>' },
  });
  try {
    await withinDeadline(journey.install(context), 60_000);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    countConsoleErrors(page, errors);
    return { context, page };
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function finishClients(
  clients: Client[],
  dir: string,
  videoDir: string,
  recordings?: string[],
): Promise<boolean> {
  const clip = join(dir, 'match.mp4');
  try {
    const closed = await Promise.allSettled(
      clients.map(async ({ page, context }, index) => {
        try {
          if (recordings) {
            await page.screenshot({ path: join(dir, `player-${index + 1}.png`) });
            await withinDeadline(page.screencast.stop(), RECORDING_TIMEOUT_MS);
          }
        } finally {
          await withinDeadline(context.close(), RECORDING_TIMEOUT_MS);
        }
      }),
    );
    if (!recordings || closed.some((client) => client.status === 'rejected')) return false;
    sideBySide(recordings, clip, true);
    return true;
  } catch {
    rmSync(clip, { force: true });
    return false;
  } finally {
    rmSync(videoDir, { recursive: true, force: true });
  }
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
  let recordings: string[] | undefined;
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
        clients.push(await createClient(browser, state, options.journey, errors, options.proxy));
    });
    const pages = clients.map((client) => client.page) as Pair<QaPage>;
    await check('fixed accounts, same room, ready and start', () =>
      joinMultiplayerRoom(pages, options.origin, options.slug, options.accountDomain),
    );
    await check('start match recording', async () => {
      // Start after the lobby closes so neither recording contains invite or sign-in screens.
      const paths = pages.map((_, index) => join(videoDir, `player-${index + 1}.webm`));
      const captures = await Promise.allSettled(
        pages.map((page, index) =>
          withinDeadline(page.screencast.start({ path: paths[index]!, size: MATCH_VIEWPORT }), RECORDING_TIMEOUT_MS),
        ),
      );
      if (captures.some((capture) => capture.status === 'rejected'))
        throw new RoomFailure('a browser could not start its match recording');
      recordings = paths;
    });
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
      ok: await finishClients(clients, dir, videoDir, recordings).catch(() => false),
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
