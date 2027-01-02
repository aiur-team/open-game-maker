import { expect, type Browser, type BrowserContext, type Page, type Request } from '@playwright/test';

import { forwardSystemApi, signIn, test, type System } from './support/auth-system';
import { bridgeOrigin, bridgeState, gameFrame } from './support/visibility';

/*
 * One account plays one game in two browsers, then only in one (#3957). The second browser used to say "Save failed"
 * at every autosave, also after a reload, and nothing reached the cloud. Now it says once which choice is open, and
 * after the choice saves reach the cloud again while the other progress stays as a copy.
 *
 * The game starts at -3 and its walls are at 5.5 to each side. A slow machine sees a step late and walks further, so
 * every walk needs room for more than its step.
 */

type Progress = { players: Record<string, { position: number[] }> };
type GameWindow = Window & { render_game_to_text?: () => string };
type SeededGame = Awaited<ReturnType<System['seedEditor']>>;

test.use({ hasTouch: true, serviceWorkers: 'block' });

const place = ({ players }: Progress) => Object.values(players)[0]!.position[0]!;
const CONFLICT = 'Device and cloud saves differ. Choose one: Menu > More > Saves';

async function player(page: Page, game: SeededGame, system: System) {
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
  const puts: Request[] = [];
  page.on('request', (request) => {
    if (request.method() === 'PUT' && new URL(request.url()).pathname.endsWith('/saves/auto')) puts.push(request);
  });
  const onScreen = async () => {
    /* The game's frame is replaced while a save is loaded. */
    const text = await gameFrame(page)
      ?.evaluate(() => (window as GameWindow).render_game_to_text?.())
      .catch(() => undefined);
    return text === undefined ? NaN : place((JSON.parse(text) as { state: Progress }).state);
  };
  /* A notice leaves after a few seconds, so keep every one that was ever shown, in every page load. */
  const said: string[] = [];
  await page.exposeFunction('noticed', (text: string) => said.push(text));
  await page.addInitScript(() => {
    const told = new WeakMap<Element, string>();
    new MutationObserver(() => {
      for (const notice of document.querySelectorAll('.notify-stack > *')) {
        const text = notice.textContent ?? '';
        if (told.get(notice) === text) continue;
        told.set(notice, text);
        void (window as Window & { noticed?: (text: string) => void }).noticed?.(text);
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  const api = {
    page,
    menu,
    puts,
    onScreen,
    notice: page.locator('.notify-stack').getByText(CONFLICT, { exact: true }),
    saidFailed: () => said.filter((text) => text.includes('Save failed')),
    async open() {
      await page.goto(`/g/${game.gameId}?test`, { waitUntil: 'domcontentloaded' });
      await expect.poll(() => bridgeState(page), { timeout: 90_000 }).toBe('ready');
    },
    async resume() {
      if (await menu.isVisible()) await menu.getByRole('button', { name: 'Resume', exact: true }).click();
      await expect(menu).toBeHidden();
    },
    /** A short walk, right (+1) or left (-1). */
    async walk(direction: 1 | -1) {
      await api.resume();
      await gameFrame(page)!.locator('canvas').first().click();
      const from = await onScreen();
      const key = direction > 0 ? 'KeyD' : 'KeyA';
      await page.keyboard.down(key);
      await expect
        .poll(async () => ((await onScreen()) - from) * direction, { timeout: 60_000, intervals: [30] })
        .toBeGreaterThan(0.4);
      await page.keyboard.up(key);
    },
    /** The game saves whenever it pauses. */
    async pause() {
      await api.resume();
      await page.getByRole('button', { name: 'Menu', exact: true }).click();
      await expect(menu).toBeVisible();
    },
    /** The place in the cloud's save, or NaN while there is none. */
    async cloud() {
      const response = await page.request.get(`${saves}/auto`);
      return response.ok() ? place(((await response.json()) as { data: Progress }).data) : NaN;
    },
    /** Every place this device's own copies of the save hold, whether or not they have reached the cloud. */
    device: () =>
      page.evaluate(async () => {
        const done = <T>(request: IDBRequest<T>) =>
          new Promise<T>((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
        const database = await done(indexedDB.open('ogm-saves-v2'));
        const bodies: Uint8Array<ArrayBuffer>[] = [];
        for (const store of ['pending', 'copies']) {
          const records = await done(database.transaction(store).objectStore(store).getAll());
          for (const { body } of records as { body: Uint8Array<ArrayBuffer> }[]) bodies.push(body);
        }
        database.close();
        const places: number[] = [];
        for (const body of bodies) {
          const unzipped = new Response(body).body!.pipeThrough(new DecompressionStream('gzip'));
          const save = (await new Response(unzipped).json()) as { data?: Progress };
          if (save.data?.players) places.push(Object.values(save.data.players)[0]!.position[0]!);
        }
        return places;
      }),
  };
  return api;
}

type Player = Awaited<ReturnType<typeof player>>;

/** A second browser of the same account: its own storage, the same sign-in. */
async function secondBrowser(browser: Browser, first: BrowserContext, baseURL: string, system: System) {
  const context = await browser.newContext({ baseURL, hasTouch: true, serviceWorkers: 'block' });
  await context.addCookies(await first.cookies());
  const page = await context.newPage();
  await forwardSystemApi(page, baseURL, system);
  return { context, page };
}

const near = (places: number[], at: number) => places.some((place) => Math.abs(place - at) < 0.01);

/** Both browsers went on from one save; then the first one is closed and the second reloaded. */
async function diverged(a: Player, b: Player) {
  await a.open();
  await a.walk(1);
  await a.pause();
  const start = await a.onScreen();
  await expect.poll(a.cloud, { timeout: 30_000 }).toBeCloseTo(start, 1);
  await b.open();
  await expect.poll(b.onScreen, { timeout: 60_000 }).toBeCloseTo(start, 1);
  /* The player goes back to the first browser while the second one's game runs on: it goes right... */
  await a.page.bringToFront();
  await a.page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await a.walk(1);
  await a.pause();
  const there = await a.onScreen();
  expect(there).toBeGreaterThan(start);
  await expect.poll(a.cloud, { timeout: 30_000 }).toBeCloseTo(there, 1);
  /* ...and the second goes left. Its save stays on the device, because the first holds the lease. */
  await b.walk(-1);
  await b.pause();
  const here = await b.onScreen();
  await expect.poll(async () => near(await b.device(), here), { timeout: 30_000 }).toBe(true);
  await a.page.close();
  await b.open();
  await expect.poll(b.onScreen, { timeout: 90_000 }).toBeCloseTo(here, 1);
  return { here, there };
}

/** Menu, More, Saves: the page the notice names. */
async function openSaves({ page, pause, menu }: Player) {
  await pause();
  await menu.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Saves', exact: true }).click();
  return page.getByRole('dialog', { name: 'Save conflict' });
}

for (const keep of ['this device', 'the cloud'] as const) {
  test(`two browsers end in one choice, and keeping ${keep} saves again`, async ({
    page,
    context,
    browser,
    baseURL,
    system,
  }) => {
    test.setTimeout(300_000);
    await signIn(page, system);
    system.seedChat();
    const game = await system.seedEditor();
    const a = await player(page, game, system);
    const other = await secondBrowser(browser, context, baseURL!, system);
    try {
      const b = await player(other.page, game, system);
      const { here, there } = await diverged(a, b);

      await expect(b.notice).toBeVisible({ timeout: 30_000 });
      /* The game pauses and saves again: nothing goes up, one notice stays, and nothing says it failed. */
      const before = b.puts.length;
      await b.walk(-1);
      await b.pause();
      const mine = await b.onScreen();
      expect(mine).toBeLessThan(here);
      await expect.poll(async () => near(await b.device(), mine), { timeout: 30_000 }).toBe(true);
      expect(await b.notice.count()).toBeLessThanOrEqual(1);
      expect(b.saidFailed()).toEqual([]);
      expect(b.puts.length).toBe(before);
      expect(await b.cloud()).toBeCloseTo(there, 3);

      const sheet = await openSaves(b);
      await expect(sheet).toContainText('Both copies are kept.');
      if (keep === 'the cloud') await sheet.getByRole('button', { name: /^Load cloud revision/ }).click();
      else {
        /* The newest of this device's copies comes first. */
        await sheet.getByRole('button', { name: /^Review( copy 1)?$/ }).click();
        await b.page.getByRole('button', { name: /^Load/ }).click();
      }
      const chosen = keep === 'the cloud' ? there : mine;
      await expect.poll(b.onScreen, { timeout: 90_000 }).toBeCloseTo(chosen, 1);
      await expect.poll(b.cloud, { timeout: 60_000 }).toBeCloseTo(chosen, 1);

      /* Saves reach the cloud again, also after a reload. */
      const goOn = async () => {
        const from = await b.cloud();
        /* Away from the nearer wall: this browser has gone left twice already. */
        await b.walk(from < 0 ? 1 : -1);
        await b.pause();
        const at = await b.onScreen();
        expect(Math.abs(at - from)).toBeGreaterThan(0.3);
        await expect.poll(b.cloud, { timeout: 60_000 }).toBeCloseTo(at, 1);
        return at;
      };
      const next = await goOn();
      await b.open();
      await expect.poll(b.onScreen, { timeout: 90_000 }).toBeCloseTo(next, 1);
      await goOn();
      await expect(b.notice).toHaveCount(0);
      expect(b.saidFailed()).toEqual([]);
      /* The progress that was not chosen is still on this device. */
      expect(near(await b.device(), keep === 'the cloud' ? mine : there)).toBe(true);
    } finally {
      await other.context.close();
    }
  });
}

test('a reload in play goes on from where the player was, and its saves still reach the cloud (#5231)', async ({
  page,
  system,
}) => {
  test.setTimeout(300_000);
  await signIn(page, system);
  system.seedChat();
  /* This game never says that the player is in play, as games should (#4945), so the test says it in its place. */
  await page.addInitScript(() => {
    if (window === window.top) return;
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown, ...rest: []) {
      post.call(this, message, ...rest);
      if (typeof message !== 'string') return;
      if (message.includes('"t":"save.captured"')) console.info('the game gave its save');
      if (!message.includes('"t":"ready"')) return;
      const inPlay = { v: 1, id: 'in-play', t: 'host.inPlay', payload: { inPlay: true } };
      Object.assign(window, { sayInPlay: () => post.call(this, JSON.stringify(inPlay)) });
    } as typeof post;
  });
  const a = await player(page, await system.seedEditor(), system);
  await a.open();
  await gameFrame(page)!.evaluate(() => (window as Window & { sayInPlay?: () => void }).sayInPlay!());
  await a.walk(1);
  await a.pause();
  const saved = await a.onScreen();
  await expect.poll(a.cloud, { timeout: 30_000 }).toBeCloseTo(saved, 1);
  await a.walk(1);
  const left = await a.onScreen();
  expect(left).toBeGreaterThan(saved + 0.3);

  /*
   * The game has until the next page arrives to give its save. Here that page comes within 4 ms and a picture can take a
   * second, the other way round than for a player, so the page waits for the game.
   */
  await page.route(
    (url) => url.pathname.startsWith('/g/') && url.origin === new URL(page.url()).origin,
    async (route) => {
      await gaveSave;
      await new Promise((resolve) => setTimeout(resolve, 200));
      await route.continue();
    },
  );
  const gaveSave = page.waitForEvent('console', { predicate: (said) => said.text() === 'the game gave its save' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(() => bridgeState(page), { timeout: 90_000 }).toBe('ready');
  await expect.poll(a.onScreen, { timeout: 60_000 }).toBeCloseTo(left, 1);
  await a.walk(1);
  await a.pause();
  const next = await a.onScreen();
  await expect.poll(a.cloud, { timeout: 60_000 }).toBeCloseTo(next, 1);
  await expect(a.notice).toHaveCount(0);
  expect(a.saidFailed()).toEqual([]);
});
