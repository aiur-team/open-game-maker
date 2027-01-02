import { existsSync } from 'node:fs';

import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { startBrowserSystem } from '../../../services/api/test/browser-system-harness';
import { signIn } from './support/auth-system';
import { launchArgs } from './support/gpu';
import { startRequestLog, type LoggedRequest } from './support/request-log';
import { writeSmallFilesGame } from './support/small-files-game';

const MONTH_MS = 31 * 24 * 60 * 60 * 1000;
// eslint-disable-next-line no-restricted-properties
const builtGamesOrigin = `http://127.0.0.1:${process.env.OGM_WEB_BRIDGE_PORT ?? '10001'}`;

/** The game's own files and its frame, as `gm qa games-cache` counts them; the app's API answers are not files. */
const gameRequests = (requests: LoggedRequest[]) =>
  requests.filter(({ at, path }) => at === 'games' || path.startsWith('/api/v1/artifacts/bytes/'));
const total = (requests: LoggedRequest[]) => requests.reduce((sum, { bytes }) => sum + bytes, 0);

/** Every file these requests moved, those sent together in one answer included. */
const filesIn = (requests: LoggedRequest[]) =>
  requests.flatMap(({ path }) => {
    const url = new URL(path, 'http://log.invalid');
    const name = url.pathname.replace(/^\/api\/v1\/artifacts\/bytes\/[^/]+\/[^/]+\//u, '');
    return [name, ...(url.searchParams.get('more')?.split(',') ?? [])];
  });
const askedTwice = (files: string[]) => [...new Set(files.filter((file, index) => files.indexOf(file) !== index))];

async function openGame(page: Page, gameId: string, take: () => LoggedRequest[], loadedBytes: number) {
  await page.goto('/signin', { waitUntil: 'domcontentloaded' });
  take();
  await page.goto(`/g/${gameId}?mode=play&test=1`, { waitUntil: 'domcontentloaded' });
  const loaded = () =>
    page
      .frames()
      .find((frame) => frame.url().includes('/frame-bootstrap/'))
      ?.evaluate(() => (globalThis as { loadedBytes?: number }).loadedBytes)
      .catch(() => undefined);
  await expect.poll(loaded, { timeout: 90_000 }).toBe(loadedBytes);
  // A file that is asked for late, or a write to the device still under way, belongs to this open.
  const requests: LoggedRequest[] = [];
  await expect
    .poll(
      async () => {
        const more = gameRequests(take());
        requests.push(...more);
        return more.length;
      },
      { intervals: [1_500] },
    )
    .toBe(0);
  return requests;
}

const appStores = (page: Page) => page.evaluate(() => caches.keys());

// On disk and with the app's service worker, as on a player's device: an update of the app once emptied the store of the
// games' files (#3356), and Playwright's WebKit forgets Cache Storage in a context that lives in memory only.
for (const engine of ['chromium', 'webkit'] as const)
  test(`${engine}: a game downloads each file once, small ones together, and next to nothing on later visits`, async ({
    playwright,
  }, testInfo) => {
    const browser = playwright[engine];
    // eslint-disable-next-line no-restricted-properties -- CI installs WebKit, so a missing one is a failure there.
    const ci = Boolean(process.env.CI);
    test.skip(testInfo.project.name !== 'desktop', 'one window size is enough');
    test.skip(engine === 'webkit' && !ci && !existsSync(browser.executablePath()), 'WebKit is not installed');
    test.setTimeout(300_000);
    const game = writeSmallFilesGame();
    const log = await startRequestLog('dist', builtGamesOrigin);
    const launch = () =>
      browser.launchPersistentContext(testInfo.outputPath('profile'), {
        baseURL: log.appOrigin,
        hasTouch: true,
        args: engine === 'chromium' ? launchArgs() : [],
      });
    let system: Awaited<ReturnType<typeof startBrowserSystem>> | undefined;
    let context: BrowserContext | undefined;
    try {
      context = await launch();
      system = await startBrowserSystem(log.appOrigin, game.directory, log.gamesOrigin);
      log.upstream.api = system.origin;
      let page = await context.newPage();
      await signIn(page, system);
      system.seedChat();
      const { gameId, origin } = await system.seedEditor();
      system.publishListed();
      log.upstream.games = origin;
      const open = () => openGame(page, gameId, log.take, game.loadedBytes);

      const first = await open();
      const files = filesIn(first);
      expect(askedTwice(files)).toEqual([]);
      expect(files.filter((file) => file.startsWith('media/'))).toHaveLength(game.smallFiles);
      expect(first.filter(({ path }) => path.includes('/media/')).length).toBeLessThanOrEqual(game.smallFiles / 3);
      const script = first.find(({ path }) => path.endsWith('/assets/game.js'))!;
      expect(script.bytes).toBeLessThan(game.scriptBytes / 3);

      const again = async (visit: string) => {
        const requests = await open();
        const share = total(requests) / total(first);
        console.log(`${engine}, ${visit}: ${total(requests)} of ${total(first)} bytes, ${(share * 100).toFixed(1)} %`);
        expect(askedTwice(filesIn(requests))).toEqual([]);
        expect(share, `${visit}: ${JSON.stringify(requests, null, 1)}`).toBeLessThan(0.05);
      };
      await again('second visit');

      await expect.poll(() => appStores(page)).toContain('ogm-first');
      log.deploy('second');
      await page.goto('/signin', { waitUntil: 'domcontentloaded' });
      // The new service worker has cleared up after the old one.
      await expect.poll(() => appStores(page)).not.toContain('ogm-first');
      await again('after an update of the app');

      await context.close();
      context = await launch();
      page = await context.newPage();
      await page.clock.setSystemTime(Date.now() + MONTH_MS);
      await again('a month later, in a new browser');
    } finally {
      await context?.close();
      await system?.close();
      await log.close();
      game.remove();
    }
  });
