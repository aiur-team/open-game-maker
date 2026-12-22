import { expect, test } from '@playwright/test';

import { startBrowserSystem } from '../../../services/api/test/browser-system-harness';
import { signIn } from './support/auth-system';
import { startRequestLog } from './support/request-log';
import { writeSmallFilesGame } from './support/small-files-game';

// eslint-disable-next-line no-restricted-properties
const builtGamesOrigin = `http://127.0.0.1:${process.env.OGM_WEB_BRIDGE_PORT ?? '10001'}`;
type Asked = { asked?: number };

/* Safari sometimes never answers a call to the browser's storage. The game downloads its files instead. */
test('a game starts when the storage never answers', async ({ browser, browserName }, testInfo) => {
  test.skip(testInfo.project.name === 'phone' && browserName === 'chromium', 'one size is enough');
  test.setTimeout(300_000);
  const game = writeSmallFilesGame();
  const log = await startRequestLog('dist', builtGamesOrigin);
  let system: Awaited<ReturnType<typeof startBrowserSystem>> | undefined;
  try {
    system = await startBrowserSystem(log.appOrigin, game.directory, log.gamesOrigin);
    log.upstream.api = system.origin;
    const options = { baseURL: log.appOrigin, hasTouch: true, serviceWorkers: 'block' as const };
    const first = await browser.newContext(options);
    await signIn(await first.newPage(), system);
    system.seedChat();
    const { gameId, origin } = await system.seedEditor();
    system.publishListed();
    log.upstream.games = origin;
    const storageState = await first.storageState();
    await first.close();

    for (const call of ['nothing', 'open', 'match', 'put'] as const) {
      const context = await browser.newContext({ ...options, storageState });
      const page = await context.newPage();
      await page.addInitScript((name) => {
        const never = () => {
          (globalThis as Asked).asked = ((globalThis as Asked).asked ?? 0) + 1;
          return new Promise<never>(() => undefined);
        };
        if (name === 'open') CacheStorage.prototype.open = never;
        else if (name !== 'nothing') Cache.prototype[name] = never;
      }, call);
      const started = Date.now();
      await page.goto(`/g/${gameId}?mode=play&test=1`, { waitUntil: 'domcontentloaded' });
      const frame = () => page.frames().find((found) => found.url().includes('/frame-bootstrap/'));
      const loaded = () =>
        frame()
          ?.evaluate(() => (globalThis as { loadedBytes?: number }).loadedBytes)
          .catch(() => undefined);
      await expect.poll(loaded, { message: `never answers: ${call}`, timeout: 25_000 }).toBe(game.loadedBytes);
      const asked = await page.evaluate(() => (globalThis as Asked).asked ?? 0);
      testInfo.annotations.push({ type: call, description: `${Date.now() - started} ms, asked ${asked} times` });
      expect(asked > 0).toBe(call !== 'nothing');
      // The SDK waits for this answer before a game starts. A sandboxed frame is refused without asking the storage.
      const answer = await frame()!.evaluate(() => {
        const late = new Promise<string>((resolve) => setTimeout(() => resolve('no answer'), 2_000));
        const persisted = navigator.storage?.persisted?.();
        return persisted ? Promise.race([persisted.then(String, () => 'refused'), late]) : 'refused';
      });
      expect.soft(answer, 'the game frame asks for its storage').toBe('refused');
      await context.close();
    }
  } finally {
    await system?.close();
    await log.close();
    game.remove();
  }
});
