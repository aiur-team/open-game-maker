import { launch } from '@ogm/gm-verify';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import {
  judgeScreens,
  menuHasLeaveGame,
  navigationAbort,
  reloadFaults,
  walkBackScreens,
} from '../src/qa-play-screens.js';
import { forgetAway, reachTitle } from '../src/qa-title.js';

/* A shell in miniature: Settings asks for the host Back, Online VS forgets it (Kevin's Blobs bug, #2180). */
const game = `<button onclick="parent.screen_(true)">Settings</button><button onclick="parent.screen_(false)">Online VS</button>`;
const shell = (
  leave: string,
) => `<button class="studio-menu-button" onclick="document.body.insertAdjacentHTML('beforeend', '${leave}')">Menu</button>
<div class="game-frame"><iframe srcdoc='${game}'></iframe></div>
<script>window.screen_ = (back) => { if (back) document.body.insertAdjacentHTML('afterbegin', '<button class="studio-back-button studio-menu-button">Back</button>'); };</script>`;

let browser: Awaited<ReturnType<typeof launch>>;
beforeAll(async () => {
  browser = await launch();
});
afterAll(async () => {
  await browser.close();
});

async function open(leave: string) {
  const context = await browser.newContext({ hasTouch: true });
  const page = await context.newPage();
  const reload = () => page.setContent(shell(leave));
  await reload();
  return { page, reload };
}

it('fails the broken screen and a menu without Leave game, naming the screen, game and build', async () => {
  const { page, reload } = await open('<button>Resume</button>');
  const leaveGame = await menuHasLeaveGame(page, 2_000);
  const screens = await walkBackScreens(
    page,
    [
      { id: 'settings', tap: ['Settings'] },
      { id: 'online-lobby', tap: ['Online VS'] },
    ],
    { reload, deadline: Date.now() + 300_000, timeoutMs: 30_000, titleMs: 3_000 },
  );
  expect(judgeScreens({ screens, leaveGame, target: 'game g_blobs, build b_1' })).toEqual({
    failures: [
      'screen "online-lobby" has no Back (game g_blobs, build b_1)',
      'the game menu has no Leave game (game g_blobs, build b_1)',
    ],
    unchecked: [],
  });
});

it('waits for the title under the loading picture, and leaves a restored match by Restart', async () => {
  const { page } = await open('');
  /* The game has its button at once; the picture lies over it, then the restored match comes back paused. */
  await page.evaluate(() => {
    const put = (html: string) => document.body.insertAdjacentHTML('beforeend', html);
    put('<div class="game-loading-layer" style="position:fixed;inset:0;background:#000"></div>');
    setTimeout(() => {
      document.querySelector('.game-loading-layer')!.remove();
      put(
        '<div id="menu" style="position:fixed;inset:0;background:#222"><button data-part="restart">Restart</button></div>',
      );
      document
        .querySelector('[data-part=restart]')!
        .addEventListener('click', () => document.querySelector('#menu')!.remove());
    }, 1_500);
  });
  expect(await reachTitle(page, 'Settings', 10_000)).toBe(true);
  expect(await page.locator('#menu, .game-loading-layer').count()).toBe(0);
  expect(await reachTitle(page, 'Another title', 2_000)).toBe(false);
  await page.context().close();
});

it('finds Leave game behind the menu button', async () => {
  const { page } = await open('<button aria-label=&quot;Leave game&quot;>x</button>');
  expect(await menuHasLeaveGame(page, 2_000)).toBe(true);
});

it('finds Leave game by name whatever the menu markup, and never takes Games for it (#2213)', async () => {
  /* The menu family's play menu labels Leave game on an icon link; prod's creator menu showed only "Games". */
  const asLink = await open('<a href=&quot;#&quot;>Leave game</a>');
  expect(await menuHasLeaveGame(asLink.page, 2_000)).toBe(true);
  const gamesOnly = await open('<button aria-label=&quot;Games&quot;>Games</button><button hidden>Leave game</button>');
  expect(await menuHasLeaveGame(gamesOnly.page, 2_000)).toBe(false);
});

it('does not pass a screen it could not reach or had no time for', async () => {
  const { page, reload } = await open('');
  const missing = await walkBackScreens(page, [{ id: 'shop', tap: ['Shop'] }], {
    reload,
    deadline: Date.now() + 60_000,
    timeoutMs: 1_000,
    titleMs: 1_000,
  });
  /* No Shop button: the walk stops at the title wait, before any tap. */
  expect(judgeScreens({ screens: missing }).failures).toEqual([
    'screen "shop" was not reached: the title did not appear',
  ]);
  const late = await walkBackScreens(page, [{ id: 'shop', tap: ['Shop'] }], {
    reload,
    deadline: 0,
    timeoutMs: 1_000,
    titleMs: 3_000,
  });
  expect(judgeScreens({ screens: late }).unchecked).toHaveLength(1);
});

it('a game that declares no screen is reported unchecked, not passed in silence', () => {
  expect(judgeScreens({ screens: [] }).unchecked).toEqual([
    'no screen between the title and play is declared, so Back was not checked',
  ]);
});

it('drops only the held game before a reload, so the walk opens the title', () => {
  const store: Record<string, string> = { 'ogm.away.g_blobs': '{}', 'ogm.settings': '{}' };
  Object.defineProperty(store, 'removeItem', { value: (key: string) => delete store[key] });
  vi.stubGlobal('sessionStorage', store);
  forgetAway();
  expect(Object.keys(store)).toEqual(['ogm.settings']);
  vi.unstubAllGlobals();
});

it("drops only WebKit's navigation-cancelled fetch error, not a game's own error (#2213)", () => {
  expect(
    navigationAbort('Fetch API cannot load https://weaver.makeopen.games/api/v1/me due to access control checks.'),
  ).toBe(true);
  expect(navigationAbort('TypeError: undefined is not an object')).toBe(false);
  expect(navigationAbort('access control checks failed in level 3')).toBe(false);
});

it("drops every error the document being left raises during a reload, never the new document's (#2213, #3506)", async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const faults = reloadFaults(page);
  const seen: string[] = [];
  const kept: string[] = [];
  page.on('pageerror', ({ message }) => {
    seen.push(message);
    if (faults.keep(message)) kept.push(message);
  });
  /* Each document fails the way Blobs did when the reload cancelled its asset fetch; the second one opens slowly. */
  let opened = 0;
  await page.route('http://play.test/', async (route) => {
    const doc = ++opened;
    if (doc > 1) await new Promise((done) => setTimeout(done, 1_000));
    await route.fulfill({
      contentType: 'text/html',
      body: `<script>setInterval(() => { throw new Error('Failed to fetch asset file a/50e65eef.glb (document ${doc})'); }, 50)</script>`,
    });
  });
  const fromOld = (list: string[]) => list.filter((message) => message.includes('document 1')).length;
  await page.goto('http://play.test/');
  await page.waitForTimeout(300);
  const before = { seen: fromOld(seen), kept: fromOld(kept) };
  expect(before.kept).toBe(before.seen);
  expect(before.kept).toBeGreaterThan(0);

  const abort = 'Fetch API cannot load https://weaver.makeopen.games/api/v1/me due to access control checks.';
  await faults.reload(async () => {
    await page.goto('http://play.test/');
    await page.waitForTimeout(300);
    /* Committed: a late navigation-cancelled fetch from the old page is still dropped, a game error is not. */
    expect(faults.keep(abort)).toBe(false);
    expect(faults.keep('TypeError: game crashed')).toBe(true);
  });
  expect(fromOld(seen)).toBeGreaterThan(before.seen);
  expect(fromOld(kept)).toBe(before.kept);
  expect(kept.filter((message) => message.includes('document 2')).length).toBeGreaterThan(0);
  expect(faults.keep(abort)).toBe(true);
  /* A reload that fails before its commit must not leave every later error dropped. */
  await expect(faults.reload(() => Promise.reject(new Error('goto timed out')))).rejects.toThrow('goto timed out');
  expect(faults.keep('TypeError: game crashed')).toBe(true);
  await context.close();
});
