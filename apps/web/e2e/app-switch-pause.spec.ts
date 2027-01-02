import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';

import { installAuthRoutes } from './fixtures/auth-routes';
import { buildId, installGameApi } from './support/mock-game-api';
import { bridgeState, gameFrame, setHidden } from './support/visibility';
import { GAMES_PAGE } from './support/games-page';

type SdkState = { tick: number; paused: boolean; counter: number };
// Away saves are kept per signed-in player (installAuthRoutes signs in u1).
const awayKey = `ogm.away.player.${JSON.stringify(['u1', 'game'])}`;

test.use({ serviceWorkers: 'block' });
// Each test loads the shell and an SDK game, and two of them reload both.
test.describe.configure({ timeout: 180_000 });

let bundle: Buffer;

test.beforeAll(async () => {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('./fixtures/solo-sdk-game.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    define: { __GM_BUILD__: '"test"' },
    write: false,
  });
  bundle = Buffer.from(result.outputFiles[0]!.contents);
});

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the shell lifecycle is the same at every size');
  // Keep outgoing telemetry out of Playwright's request interception while the document is being replaced.
  // The pause, reload and restore still use the real shell and game frame.
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const sendBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, data) => {
      const target = new URL(url, location.href);
      return (
        (target.origin === location.origin && target.pathname === '/api/v1/telemetry/client-events') ||
        sendBeacon(url, data)
      );
    };
  });
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  // Headless browsers may suspend animation frames in the cross-origin fixture iframe.
  // Keep its simulation clock running so this test exercises the pause messages.
  const frameClock =
    '<script>window.requestAnimationFrame = callback => setTimeout(() => callback(performance.now()), 16); window.cancelAnimationFrame = clearTimeout;</script>';
  await page.route('**/api/v1/artifacts/bytes/game/**/index.html*', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'x-ogm-asset-content-type': 'text/html', 'x-ogm-transformed-integrity': 'identity' },
      body: `<html><body>${frameClock}<script type="module" src="./solo-sdk-game.js"></script></body></html>`,
    }),
  );
  await page.route('**/api/v1/artifacts/bytes/game/**/solo-sdk-game.js', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'x-ogm-asset-content-type': 'text/javascript', 'x-ogm-transformed-integrity': 'identity' },
      body: bundle,
    }),
  );
});

test('a pause made before switching apps is still there, with the game untouched, on return', async ({ page }) => {
  await openPlaying(page);
  await page.getByRole('button', { name: 'Menu' }).click({ force: true });
  const menu = page.getByRole('dialog', { name: 'Paused' });
  await expect(menu).toBeVisible();
  await expect.poll(async () => (await sdkState(page))?.paused).toBe(true);
  const before = (await sdkState(page))!;

  await setHidden(page, true);
  await setHidden(page, false);
  // Long enough for a resumed game to run dozens of steps.
  await page.waitForTimeout(1_000);

  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  expect(await sdkState(page)).toEqual(before);

  // The next switch away ends with the tab evicted: the reload keeps that same pause and game.
  await setHidden(page, true);
  await expectAwaySnapshot(page, before.counter);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  await expect.poll(async () => (await sdkState(page))?.counter).toBe(before.counter);
  expect((await sdkState(page))?.paused).toBe(true);
});

test('the studio glows stay out of the page through the pause menu and until the game is left', async ({ page }) => {
  await openPlaying(page);
  await page.getByRole('button', { name: 'Menu' }).click({ force: true });
  const menu = page.getByRole('dialog', { name: 'Paused' });
  await expect(menu).toBeVisible();
  await expect(page.locator('.studio-backdrop')).toBeHidden();
  await menu.getByRole('button', { name: 'Leave game' }).click({ force: true });
  await expect(page).toHaveURL(GAMES_PAGE);
  // Out of play the hiding rule no longer applies; the games list then draws its own backdrop in the studio one's place.
  await expect(page.locator('.app-chrome')).not.toHaveClass(/is-game-playing/u);
  await expect(page.locator('.games-backdrop')).toBeVisible();
  await expect(page.locator('.studio-backdrop')).toHaveCount(1);
});

test('switching apps mid-game pauses it, and only Resume starts it again', async ({ page }) => {
  await openPlaying(page);
  const frame = gameFrame(page)!;
  await frame.evaluate(() => {
    (window as Window & { __menuResumes?: number }).__menuResumes = 0;
    window.addEventListener('gm-menu-resume', () => {
      const state = window as Window & { __menuResumes: number };
      state.__menuResumes += 1;
    });
  });
  await setHidden(page, true);
  await expect.poll(async () => (await sdkState(page))?.paused).toBe(true);
  const left = (await sdkState(page))!;
  await setHidden(page, false);
  await page.waitForTimeout(1_000);

  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  expect(await sdkState(page)).toEqual(left);

  await page.getByRole('dialog', { name: 'Paused' }).getByRole('button', { name: 'Resume' }).click({ force: true });
  await expect.poll(async () => (await sdkState(page))?.counter ?? 0).toBeGreaterThan(left.counter);
  expect(await frame.evaluate(() => (window as Window & { __menuResumes: number }).__menuResumes)).toBe(1);
});

test("switching apps on the game's own title brings that title back, without the pause menu (#3985)", async ({
  page,
}) => {
  await openPlaying(page);
  await gameFrame(page)!.evaluate(() =>
    (
      window as Window & { __pauseFixture: { host: { setInPlay(inPlay: boolean): void } } }
    ).__pauseFixture.host.setInPlay(false),
  );
  await setHidden(page, true);
  await expect.poll(async () => (await sdkState(page))?.paused).toBe(true);
  const left = (await sdkState(page))!;
  await setHidden(page, false);
  await expect.poll(async () => (await sdkState(page))?.counter ?? 0).toBeGreaterThan(left.counter);
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeHidden();
});

test('a game requests the host pause menu and resumes from it', async ({ page }) => {
  await openPlaying(page);
  const frame = gameFrame(page)!;
  const supported = await frame.evaluate(() => {
    (window as Window & { __menuResumes?: number }).__menuResumes = 0;
    window.addEventListener('gm-menu-resume', () => {
      const state = window as Window & { __menuResumes: number };
      state.__menuResumes += 1;
    });
    const runtime = (
      window as Window & {
        __pauseFixture: { host: { capabilities: Set<string>; requestPause(): void } };
      }
    ).__pauseFixture;
    if (!runtime.host.capabilities.has('host.pause')) return false;
    runtime.host.requestPause();
    return true;
  });
  expect(supported).toBe(true);
  const dialog = page.getByRole('dialog', { name: 'Paused' });
  await expect(dialog).toBeVisible();
  await expect.poll(async () => (await sdkState(page))?.paused).toBe(true);
  const paused = (await sdkState(page))!;
  expect(await frame.evaluate(() => (window as Window & { __menuResumes: number }).__menuResumes)).toBe(0);
  await dialog.getByRole('button', { name: 'Resume' }).click({ force: true });
  await expect.poll(async () => (await sdkState(page))?.counter ?? 0).toBeGreaterThan(paused.counter);
  await expect.poll(() => frame.evaluate(() => (window as Window & { __menuResumes: number }).__menuResumes)).toBe(1);
});

test('a tab reloaded in the background comes back paused where the player left it', async ({ page }) => {
  await openPlaying(page);
  await setHidden(page, true);
  await expect.poll(async () => (await sdkState(page))?.paused).toBe(true);
  const left = (await sdkState(page))!;
  await expectAwaySnapshot(page, left.counter, 30_000);

  // The browser recreates an evicted tab while it is still in the background; the player opens it after.
  await page.addInitScript(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await loadInBackground(page, left.counter);
  await returnToPausedGame(page, left.counter);
  await page.waitForTimeout(1_000);
  expect((await sdkState(page))?.counter).toBe(left.counter);

  // Evicted again before the player resumes, and this time a request fails while the tab is hidden. The app retries it
  // only once the tab is shown (lib/awake.ts); the same game still comes back once more.
  await setHidden(page, true);
  await expectAwaySnapshot(page, left.counter);
  await page.route('**/api/v1/games/game', (route) => route.abort(), { times: 1 });
  const failed = page.waitForEvent('requestfailed', (request) => request.url().endsWith('/api/v1/games/game'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await failed;
  // Past the 1 s retry delay, so the load is waiting for the player.
  await page.waitForTimeout(1_500);
  await returnToPausedGame(page, left.counter);

  await page.getByRole('dialog', { name: 'Paused' }).getByRole('button', { name: 'Resume' }).click();
  await expect.poll(async () => (await sdkState(page))?.counter ?? 0).toBeGreaterThan(left.counter);
  // The mock save service is unavailable, so retain the snapshot until a later save is durable.
  expect(await page.evaluate((key) => sessionStorage.getItem(key), awayKey)).toContain('"counter"');
});

test('reloading in the middle of play comes back to the run the player left (#5231)', async ({ page }) => {
  // Without an answer about stored saves the app does not put this run before them.
  await page.route('**/api/v1/games/game/saves*', (route) => route.fulfill({ json: { slots: [] } }));
  await openPlaying(page);
  const left = (await sdkState(page))!;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  // The game ran on for a moment between the look at it and the reload.
  await expect.poll(async () => (await sdkState(page))?.counter ?? 0).toBeGreaterThanOrEqual(left.counter);
  expect((await sdkState(page))?.paused).toBe(true);
});

for (const run of ['silent', 'asks-in-restore', 'asks-on-step'] as const) {
  test(`a game that names its run comes back under one pause menu (${run}, #5229)`, async ({ page }) => {
    await page.addInitScript((value) => Object.assign(window, { __run: value }), run);
    await openPlaying(page);
    await setHidden(page, true);
    await expect.poll(async () => (await sdkState(page))?.paused).toBe(true);
    const left = (await sdkState(page))!;
    await expectAwaySnapshot(page, left.counter, 30_000);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await returnToPausedGame(page, left.counter);
    await page.waitForTimeout(1_000);
    expect((await sdkState(page))?.counter).toBe(left.counter);

    const menu = page.getByRole('dialog', { name: 'Paused' });
    await menu.getByRole('button', { name: 'Resume' }).click();
    await page.waitForTimeout(1_500);
    await expect(menu).toBeHidden();
    const resumed = (await sdkState(page))!;
    expect(resumed.counter).toBeGreaterThan(left.counter);
    await expect.poll(async () => (await sdkState(page))?.counter ?? 0).toBeGreaterThan(resumed.counter);
  });
}

test('a player can pause again right after going on with a run (#5229)', async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { __run: 'silent' }));
  await openPlaying(page);
  await setHidden(page, true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  const menu = page.getByRole('dialog', { name: 'Paused' });
  await menu.getByRole('button', { name: 'Resume' }).click();
  await expect(menu).toBeHidden();
  // This game's page has no host script to pass Escape on, so the app's own page takes the key. In one step: the app
  // hands the keyboard to the game more than once after Resume, and a real key would then go there.
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    for (const type of ['keydown', 'keyup'])
      document.body.dispatchEvent(new KeyboardEvent(type, { key: 'Escape', code: 'Escape', bubbles: true }));
  });
  await expect(menu).toBeVisible();
});

for (const outOfSight of [false, true]) {
  test(`a run too old to give back opens the title without a menu (out of sight: ${outOfSight}, #5229)`, async ({
    page,
  }) => {
    await page.addInitScript(() => Object.assign(window, { __run: 'silent' }));
    await openPlaying(page);
    await setHidden(page, true);
    await expect.poll(async () => (await sdkState(page))?.paused).toBe(true);
    const left = (await sdkState(page))!;
    await expectAwaySnapshot(page, left.counter, 30_000);
    if (outOfSight)
      await page.addInitScript(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      });
    await page.addInitScript((key) => {
      if (window !== window.top) return;
      const note = JSON.parse(sessionStorage.getItem(key)!) as { at: number };
      sessionStorage.setItem(key, JSON.stringify({ ...note, at: note.at - 3_600_000 }));
    }, awayKey);
    await page.reload({ waitUntil: 'domcontentloaded' });
    if (outOfSight) await loadInBackground(page, 0);
    await setHidden(page, false);
    await expect.poll(async () => (await sdkState(page))?.counter ?? 0).toBeGreaterThan(0);
    await expect(page.getByRole('dialog', { name: 'Paused' })).toBeHidden();
  });
}

async function expectAwaySnapshot(page: Page, counter: number, timeout = 15_000): Promise<void> {
  // An older save or empty pause marker can be present before the SDK's current save reaches the shell.
  await expect
    .poll(() => page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? 'null'), awayKey), { timeout })
    .toMatchObject({ buildId, save: { saveSchemaVersion: 1, data: { counter } } });
}

/**
 * The hidden tab loads its game, unless a request fails: the app retries that only once the tab is shown
 * (lib/awake.ts). A runner stalled past a request deadline ends there, with no game frame to wait for (#3116).
 */
async function loadInBackground(page: Page, counter: number): Promise<void> {
  const frame = page.locator('.game-frame iframe');
  await frame.waitFor({ state: 'attached', timeout: 20_000 }).catch(() => undefined);
  if ((await frame.count()) === 0) return;
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  await expect.poll(async () => (await sdkState(page))?.counter).toBe(counter);
}

/** The player opens the reloaded tab: the game is ready behind the pause menu, at the count they left. */
async function returnToPausedGame(page: Page, counter: number): Promise<void> {
  await setHidden(page, false);
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  await expect.poll(async () => (await sdkState(page))?.counter).toBe(counter);
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  expect((await sdkState(page))?.paused).toBe(true);
}

async function openPlaying(page: Page): Promise<void> {
  await page.goto('/g/game?test');
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  await expect.poll(async () => (await sdkState(page))?.counter ?? 0, { timeout: 15_000 }).toBeGreaterThan(10);
  // The shell saw the game's first frame: no stall reload can replace the frame mid-test.
  await expect(page.getByRole('progressbar', { name: 'Loading' })).toBeHidden();
  // The covered studio glows leave the page: drifting, they starved background reloads on loaded runners (#3351), and
  // paused they still stayed five screen-sized layers under every game frame (#4312).
  await expect(page.locator('.studio-backdrop')).toHaveCount(1);
  await expect(page.locator('.studio-backdrop')).toBeHidden();
}

async function sdkState(page: Page): Promise<SdkState | undefined> {
  const frame = gameFrame(page);
  if (!frame || frame.isDetached()) return undefined;
  try {
    return await frame.evaluate(() => {
      const runtime = (
        window as Window & {
          __pauseFixture?: {
            clock: { tick: number; paused: boolean };
            instance: { serialize(): { data: { counter: number } } };
          };
        }
      ).__pauseFixture;
      return runtime
        ? { tick: runtime.clock.tick, paused: runtime.clock.paused, counter: runtime.instance.serialize().data.counter }
        : undefined;
    });
  } catch {
    return undefined;
  }
}
