import { expect, type Page, type Request } from '@playwright/test';

import { signIn, test, type System } from './support/auth-system';
import { bridgeOrigin, bridgeState, gameFrame } from './support/visibility';

/*
 * A save that arrives but cannot be opened (core #4302). The device used to stop saving for the rest of the session,
 * with no PUT and nothing on screen after a 6-second toast. Now the player is asked at once, saving waits for the
 * answer, and the unreadable save is kept for good when they start over.
 */

type Progress = { players: Record<string, { position: number[] }> };
type GameWindow = Window & { render_game_to_text?: () => string };

test.use({ hasTouch: true, serviceWorkers: 'block' });

const place = ({ players }: Progress) => Object.values(players)[0]!.position[0]!;
const UNREADABLE = 'Your save could not be opened';
const UNFETCHED = 'Your save did not load';

async function startGame(page: Page, system: System) {
  // Each reopen must read the save from the server, not the note this tab kept when the game was left.
  await page.addInitScript(() => {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith('ogm.away.')) sessionStorage.removeItem(key);
  });
  await signIn(page, system);
  system.seedChat();
  const game = await system.seedEditor();
  await page.route(
    (url) => url.origin === bridgeOrigin,
    async (route) => {
      const { pathname, search } = new URL(route.request().url());
      const target = new URL(pathname + search, game.origin).href;
      await route.fulfill({ response: await route.fetch({ url: target, maxRedirects: 0 }) });
    },
  );
  const saves = `${system.origin}/api/v1/games/${game.gameId}/saves`;
  const menu = page.getByRole('dialog', { name: 'Paused' });
  const notice = page.locator('.notify-stack').getByText(UNREADABLE, { exact: true });
  const puts: Request[] = [];
  page.on('request', (request) => {
    if (request.method() === 'PUT' && new URL(request.url()).pathname.endsWith('/saves/auto')) puts.push(request);
  });
  const onScreen = async () => {
    // A frame being replaced has no place yet.
    const text = await gameFrame(page)
      ?.evaluate(() => (window as GameWindow).render_game_to_text?.())
      .catch(() => undefined);
    return text === undefined ? NaN : place((JSON.parse(text) as { state: Progress }).state);
  };
  const read = async (query = '') => {
    const response = await page.request.get(`${saves}/auto${query}`);
    return { place: place(((await response.json()) as { data: Progress }).data), headers: response.headers() };
  };
  const game_ = {
    menu,
    notice,
    puts,
    onScreen,
    /** The revision the first page left on the server. */
    stored: () => stored,
    read,
    choice: (name: 'Try again' | 'Start over') =>
      page.locator('.notify-stack').getByRole('button', { name, exact: true }),
    async open() {
      await page.goto(`/g/${game.gameId}?test`, { waitUntil: 'domcontentloaded' });
      await expect.poll(() => bridgeState(page), { timeout: 90_000 }).toBe('ready');
    },
    async walk(there: (place: number) => boolean) {
      if (await menu.isVisible()) await menu.getByRole('button', { name: 'Resume', exact: true }).click();
      await gameFrame(page)!.locator('canvas').first().click();
      await page.keyboard.down('KeyD');
      await expect.poll(async () => there(await onScreen()), { timeout: 60_000 }).toBe(true);
      await page.keyboard.up('KeyD');
    },
    /** The game saves whenever it pauses, so a retried step can save more than once. */
    async pause() {
      // A game that just started may open its own Paused menu a moment later, so the whole step is retried.
      await expect(async () => {
        if (await menu.isVisible())
          await menu.getByRole('button', { name: 'Resume', exact: true }).click({ timeout: 10_000 });
        await expect(menu).toBeHidden({ timeout: 10_000 });
        await page.getByRole('button', { name: 'Menu', exact: true }).click({ timeout: 10_000 });
        await expect(menu).toBeVisible({ timeout: 10_000 });
      }).toPass({ timeout: 90_000 });
    },
    async version() {
      const { slots } = (await (await page.request.get(saves)).json()) as { slots: { headRevision: number }[] };
      return slots[0]?.headRevision ?? 0;
    },
    /** A first save, away from where a fresh game starts, on a page that is closed by then. */
    async saved() {
      await this.open();
      await this.walk((at) => at > 0.5);
      await this.pause();
      stored = await leave(page, () => this.version());
      return (await read()).place;
    },
    /** This device gets these bytes for its save, whatever is stored; `undefined` gives it the stored save again. */
    async serve(body: string | undefined) {
      if (served === undefined && body !== undefined)
        await page.route(
          (url) => url.pathname === `/api/v1/games/${game.gameId}/saves/auto` && url.search === '',
          (route) =>
            route.request().method() === 'GET' && served !== undefined
              ? route.fulfill({
                  status: 200,
                  body: served,
                  headers: { 'x-save-revision': String(stored), 'x-save-schema': '1' },
                })
              : route.fallback(),
        );
      served = body;
    },
  };
  let served: string | undefined;
  let stored = 0;
  return game_;
}

/** An empty page of the app's origin: no game runs, and this device's storage can be read. */
async function blankPage(page: Page) {
  const blank = '/blank-for-storage';
  await page.route(`**${blank}`, (route) => route.fulfill({ contentType: 'text/html', body: '<p>blank</p>' }));
  await page.goto(blank);
}

/** How many saves wait on this device for the server. */
const unsent = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((done, fail) => {
        const opened = indexedDB.open('ogm-saves-v2');
        opened.onerror = () => fail(opened.error);
        opened.onsuccess = () => {
          const count = opened.result.transaction('pending').objectStore('pending').count();
          count.onerror = () => fail(count.error);
          count.onsuccess = () => {
            opened.result.close();
            done(count.result);
          };
        };
      }),
  );

/**
 * Leaves the game once its saving is over, and answers with the revision it left on the server. A slow game saves more
 * than once before that. Nothing of its own waits on this device, so a later revision comes from the next page.
 */
async function leave(page: Page, version: () => Promise<number>) {
  let last = 0;
  const isSettled = async () => {
    const before = last;
    last = await version();
    return last > 0 && last === before && (await unsent(page)) === 0;
  };
  await expect.poll(isSettled, { timeout: 60_000, intervals: [1_000] }).toBe(true);
  await blankPage(page);
  // A save left here would go up from the next page and look like an overwrite.
  expect(await unsent(page)).toBe(0);
  return version();
}

/** Nothing pretends to be saved while the player has not chosen: no upload, and no "Saved". */
async function nothingSaved(page: Page, game: Awaited<ReturnType<typeof startGame>>) {
  const before = game.puts.length;
  await game.pause();
  await page.waitForTimeout(3_000);
  expect(game.puts.length).toBe(before);
  expect(await game.version()).toBe(game.stored());
  await expect(page.locator('.notify-stack').getByText('Saved', { exact: true })).toHaveCount(0);
}

test('asks at once about a save whose bytes do not decode, and Try again opens it once it reads', async ({
  page,
  system,
}, testInfo) => {
  test.setTimeout(300_000);
  const game = await startGame(page, system);
  const saved = await game.saved();

  await game.serve('\u001f\u008b\u0008 not a save');
  await game.open();
  await expect(game.notice).toBeVisible();
  await expect(game.choice('Try again')).toBeVisible();
  await expect(game.choice('Start over')).toBeVisible();
  if (testInfo.project.name === 'phone')
    await page.screenshot({ path: testInfo.outputPath('unreadable-save-notice.png') });
  await nothingSaved(page, game);

  // Still unreadable: it asks again, and still saves nothing.
  await game.choice('Try again').click();
  await expect(game.notice).toHaveCount(0);
  await expect(game.notice).toBeVisible({ timeout: 90_000 });
  await nothingSaved(page, game);

  // The fault has passed: the same save opens, the notice goes, and saving resumes on top of it.
  await game.serve(undefined);
  await game.choice('Try again').click();
  await expect.poll(game.onScreen, { timeout: 90_000 }).toBeCloseTo(saved, 1);
  await expect(game.notice).toHaveCount(0);
  await game.walk((at) => at > saved + 0.5);
  await game.pause();
  await expect.poll(() => game.version(), { timeout: 30_000 }).toBeGreaterThan(game.stored());
  expect((await game.read()).headers['x-save-migrated-from']).toBeUndefined();
});

test('starts over from a save the game throws on, and keeps that save for good', async ({ page, system }) => {
  test.skip(test.info().project.name !== 'desktop', 'saving does not depend on the screen');
  test.setTimeout(300_000);
  const game = await startGame(page, system);
  const saved = await game.saved();

  // Valid JSON the starter game cannot restore: its restore() reads fields of `null`.
  await game.serve(JSON.stringify({ saveSchemaVersion: 1, data: null }));
  await game.open();
  await expect(game.notice).toBeVisible();
  await nothingSaved(page, game);

  // Start over first asks the server to keep the old save, then opens a new game frame in place of this one.
  const before = gameFrame(page);
  // A slow answer, as on CI, must not let the test read the frame that is going away.
  await page.route(
    (url) => url.pathname.endsWith(`/saves/auto/revisions/${game.stored()}/keep`),
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      await route.fallback();
    },
  );
  await game.choice('Start over').click();
  await expect(game.notice).toHaveCount(0);
  await expect.poll(() => before?.isDetached() ?? true, { timeout: 30_000 }).toBe(true);
  await expect.poll(() => bridgeState(page), { timeout: 90_000 }).toBe('ready');
  await expect.poll(game.onScreen, { timeout: 60_000 }).toBeLessThan(saved - 0.25);
  // A game paused before its first step has nothing to save, so play a little first (#5353).
  const start = await game.onScreen();
  await game.walk((at) => at > start + 0.25);
  await game.pause();
  await expect.poll(() => game.version(), { timeout: 30_000 }).toBeGreaterThan(game.stored());
  // The new save names the old one, and the server never prunes a revision that a later one names.
  const first = await game.read(`?revision=${game.stored() + 1}`);
  expect(first.headers['x-save-migrated-from']).toBe(String(game.stored()));
  expect((await game.read(`?revision=${game.stored()}`)).place).toBeCloseTo(saved, 3);
});

// Unchanged behaviour, so this passes before the fix too: a lost line plays this device's copy, as it always did.
test('a network fault on load is not an unreadable save: it plays the copy on this device', async ({
  page,
  system,
}) => {
  test.skip(test.info().project.name !== 'desktop', 'saving does not depend on the screen');
  test.setTimeout(300_000);
  const game = await startGame(page, system);
  const saved = await game.saved();
  await page.route(
    (url) => url.pathname.endsWith('/saves/auto') && url.search === '',
    (route) => (route.request().method() === 'GET' ? route.abort('failed') : route.fallback()),
  );
  await game.open();
  await expect.poll(game.onScreen, { timeout: 90_000 }).toBeCloseTo(saved, 1);
  await expect(game.notice).toHaveCount(0);
  await expect(game.choice('Start over')).toHaveCount(0);
});

/* A device with no copy, on a line that brings the game but not the save (core #4784). */
async function deviceWithoutCopy(page: Page) {
  await blankPage(page);
  await page.evaluate(
    () =>
      new Promise<void>((done, fail) => {
        const gone = indexedDB.deleteDatabase('ogm-saves-v2');
        gone.onsuccess = () => done();
        gone.onerror = () => fail(new Error('the copy stayed'));
      }),
  );
  const line = { lost: true };
  await page.route(
    (url) => /\/saves(\/auto)?$/u.test(url.pathname),
    (route) => (route.request().method() === 'GET' && line.lost ? route.abort('failed') : route.fallback()),
  );
  return line;
}

test('asks when the save does not come, and playing without it never replaces the stored one', async ({
  page,
  system,
}, testInfo) => {
  test.setTimeout(300_000);
  const game = await startGame(page, system);
  const saved = await game.saved();
  const line = await deviceWithoutCopy(page);
  const stack = page.locator('.notify-stack');
  const notice = stack.getByText(UNFETCHED, { exact: true });
  const without = stack.getByRole('button', { name: 'Play without it', exact: true });

  await game.open();
  await expect(notice).toBeVisible();
  await expect(without).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('unfetched-save-notice.png') });
  await nothingSaved(page, game);

  line.lost = false;
  const before = game.puts.length;
  await without.click();
  // What was played so far goes up at once, is refused, and stays on this device for the player to choose.
  await expect(stack.getByText(/^Device and cloud saves differ/u)).toBeVisible({ timeout: 30_000 });
  expect(game.puts.length).toBeGreaterThan(before);
  expect(await game.version()).toBe(game.stored());
  expect((await game.read()).place).toBeCloseTo(saved, 3);
});

test('opens the stored save on Try again once the line is back', async ({ page, system }) => {
  test.skip(test.info().project.name !== 'desktop', 'the line does not depend on the screen');
  test.setTimeout(300_000);
  const game = await startGame(page, system);
  const saved = await game.saved();
  const line = await deviceWithoutCopy(page);
  await game.open();
  await expect(page.locator('.notify-stack').getByText(UNFETCHED, { exact: true })).toBeVisible();
  line.lost = false;
  await game.choice('Try again').click();
  await expect.poll(game.onScreen, { timeout: 90_000 }).toBeCloseTo(saved, 1);
});
