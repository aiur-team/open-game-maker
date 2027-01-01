import { expect, type Page } from '@playwright/test';

import { signIn, test, type System } from './support/auth-system';
import { bridgeOrigin, bridgeState, gameFrame } from './support/visibility';

type Progress = { players: Record<string, { position: number[] }> };
type GameWindow = Window & { render_game_to_text?: () => string };

test.use({ hasTouch: true, serviceWorkers: 'block' });

/** Where the player stands, west to east. The starter game saves it. */
const place = ({ players }: Progress) => Object.values(players)[0]!.position[0]!;

async function startGame(page: Page, system: System) {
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
  const onScreen = async () => {
    /* While the editor opens, this frame gives way to the next one. */
    const text = await gameFrame(page)
      ?.evaluate(() => (window as GameWindow).render_game_to_text?.())
      .catch(() => undefined);
    return text === undefined ? NaN : place((JSON.parse(text) as { state: Progress }).state);
  };
  return {
    menu,
    onScreen,
    mode: (name: 'Edit' | 'Play') =>
      page.getByRole('group', { name: 'Mode' }).getByRole('button', { name, exact: true }),
    async open(search = '') {
      await page.goto(`/g/${game.gameId}?test${search}`, { waitUntil: 'domcontentloaded' });
      await expect.poll(() => bridgeState(page), { timeout: 90_000 }).toBe('ready');
    },
    /** Holds the key until the player is there, however slowly the game runs on this machine. */
    async walk(key: 'KeyA' | 'KeyD', there: (place: number) => boolean) {
      await gameFrame(page)!.locator('canvas').first().click();
      await page.keyboard.down(key);
      await expect.poll(async () => there(await onScreen()), { timeout: 60_000 }).toBe(true);
      await page.keyboard.up(key);
    },
    /**
     * The game saves whenever it pauses. To a player who left it by a link it comes back paused, and that menu may open
     * at any moment after the game is there, so this tries again when it gets in between.
     */
    async pause() {
      await expect(async () => {
        if (await menu.isVisible())
          await menu.getByRole('button', { name: 'Resume', exact: true }).tap({ timeout: 5_000 });
        await expect(menu).toBeHidden({ timeout: 5_000 });
        await page.getByRole('button', { name: 'Menu', exact: true }).tap({ timeout: 5_000 });
        await expect(menu).toBeVisible();
      }).toPass({ timeout: 60_000 });
    },
    async inCloud() {
      const { slots } = (await (await page.request.get(saves)).json()) as { slots: { headRevision: number }[] };
      if (!slots[0]) return { version: 0, place: NaN };
      const { data } = (await (await page.request.get(`${saves}/auto`)).json()) as { data: Progress };
      return { version: slots[0].headRevision, place: place(data) };
    },
  };
}

for (const way of ['by its link', 'from the running game'] as const) {
  test(`the player's progress outlives an editor opened ${way}`, async ({ page, system }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'saving does not depend on the screen');
    test.setTimeout(300_000);
    const game = await startGame(page, system);
    await game.open();
    await game.walk('KeyD', (place) => place > 0);
    await game.pause();
    await expect.poll(async () => (await game.inCloud()).version, { timeout: 30_000 }).toBe(1);
    const saved = (await game.inCloud()).place;
    expect(saved).toBeGreaterThan(0);

    if (way === 'by its link') await game.open('&mode=edit');
    else await game.menu.getByRole('button', { name: 'Edit', exact: true }).tap();
    await expect(game.mode('Edit')).toBeVisible({ timeout: 60_000 });
    await game.mode('Play').tap();
    await game.walk('KeyA', (place) => place < -4);

    await game.mode('Play').tap();
    await expect(game.mode('Play')).toHaveCount(0);
    await expect.poll(game.onScreen, { timeout: 90_000 }).toBeCloseTo(saved, 1);
    await game.pause();
    await expect.poll(async () => (await game.inCloud()).version, { timeout: 30_000 }).toBeGreaterThan(1);
    expect((await game.inCloud()).place).toBeCloseTo(saved, 1);
  });
}
