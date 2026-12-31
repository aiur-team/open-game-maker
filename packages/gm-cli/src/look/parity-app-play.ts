import { gamesList, GAMES, rest } from './parity-app-everyday.js';
import type { AppFixture } from './parity-app-logo.js';
import { runningGame } from './parity-app-running-game.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };
const at = '/api/v1/games/g_cellar';
/** The picture of the game under the boards' menus. */
const VALLEY = '1f72e615416034c1804c3659c388f6d7';
/**
 * The grey that stands in for the game under the pages of the prototype "One menu family", which is in the dark theme:
 * under the menu's shade it is the prototype's own.
 */
const PLAIN = '#777774';
const dark = (page: Page) => page.emulateMedia({ colorScheme: 'dark' });

/** GameControls.dc.html: a game with a stick and two buttons, which a controller plays with its own. */
const CONTROLS = {
  actions: { move: 'stick', attack: 'button', drink: 'button' },
  controls: {
    gameplay: {
      layout: 'stick',
      stick: 'move',
      buttons: [
        { action: 'attack', icon: 'attack', label: 'Attack', behavior: 'tap' },
        { action: 'drink', icon: 'heart', label: 'Drink potion', behavior: 'tap' },
      ],
    },
  },
};

/** PlayView.dc.html: a stick, and Attack, Roll and Use in the host's diamond, Attack large at the bottom (#3401). */
const TOUCH = {
  actions: { move: 'stick', attack: 'button', roll: 'button', use: 'button' },
  controls: {
    gameplay: {
      layout: 'stick',
      buttonLayout: 'diamond',
      stick: 'move',
      buttons: [
        { action: 'attack', icon: 'attack', label: 'Attack', behavior: 'tap', primary: true, slot: 'bottom' },
        { action: 'roll', icon: 'roll', label: 'Roll', behavior: 'tap' },
        { action: 'use', icon: 'use', label: 'Use', behavior: 'tap' },
      ],
    },
  },
};

export const cellar = (frame: string, own: Record<string, unknown> = {}): Omit<AppFixture, 'arrive'> => ({
  head: 'button[aria-label="Menu"]',
  frame,
  post: {
    [`${at}/play`]: { played: true },
    [`${at}/saves/lease`]: { token: 1, expiresAt: '2099-01-01T00:00:00.000Z' },
  },
  get: {
    ...gamesList.get,
    [at]: GAMES[2],
    [`${at}/builds/b_1/design`]: { rev: 1, buildId: 'b_1', doc: {} },
    [`${at}/branches/main/design`]: { rev: 1, buildId: 'b_1', doc: {} },
    [`${at}/published`]: { buildId: 'b_1' },
    [`${at}/saves`]: { slots: [] },
    [`${at}/scene-access`]: { allowed: true },
    ...own,
  },
});

/** Someone who plays the game and cannot change it. */
const player = {
  '/api/v1/me': { user: { id: 'u1' }, platformRole: 'none', capability: 'player' },
  [at]: { ...GAMES[2], ownerId: 'u2', canEdit: false, canManageAccess: false, canManageRelease: false },
};

export async function pause(page: Page) {
  await page.locator('button[aria-label="Menu"]').click(timeout);
  await page.getByRole('dialog', { name: 'Paused' }).waitFor(timeout);
}
/** A sheet slides in; its picture is the one after that. */
export const settle = (page: Page) =>
  page
    .locator('.ogm-glass-sheet')
    .filter({ visible: true })
    .first()
    .evaluate((sheet) => Promise.all(sheet.getAnimations().map((animation) => animation.finished)).then(() => {}));
export const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click(timeout);

/** The game while it runs, the menu over it and the menu's pages. */
export const PLAY_FIXTURES: Record<string, AppFixture> = {
  'play-menu-player': {
    ...cellar(runningGame(VALLEY), player),
    async arrive(page) {
      await pause(page);
      await rest(page);
    },
  },
  'play-menu-sound': {
    ...cellar(runningGame(PLAIN), { [at]: { ...GAMES[2], title: 'Blobs vs Blocks' } }),
    async arrive(page) {
      await dark(page);
      await pause(page);
      await press(page, 'Sound');
      await page.getByRole('slider', { name: 'Music' }).fill('70', timeout);
      await page.getByRole('slider', { name: 'Game effects' }).fill('85', timeout);
      await rest(page);
      /* On a short screen the sliders come into view once they have opened, and the name's fade a frame later. */
      await page.locator('.mf-sound.is-on').evaluate(async (sound) => {
        await Promise.all(sound.getAnimations().map((opening) => opening.finished));
        for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
      });
    },
  },
  'play-menu-accessibility': {
    ...cellar(runningGame(PLAIN), player),
    async arrive(page) {
      await dark(page);
      await pause(page);
      await press(page, 'More');
      await press(page, 'Accessibility');
      await page.getByRole('slider', { name: 'Screen shake' }).fill('0.6', timeout);
      await rest(page);
    },
  },
  'play-menu-controls': {
    ...cellar(runningGame(VALLEY, CONTROLS), player),
    async arrive(page) {
      await pause(page);
      await press(page, 'More');
      await press(page, 'Controls');
      await settle(page);
      await rest(page);
    },
  },
  playing: {
    ...cellar(runningGame(VALLEY, TOUCH), player),
    async arrive(page) {
      await page.locator('button[aria-label="Menu"]').waitFor(timeout);
      /* The app shows its on-screen controls to a finger; the check's browser has a mouse. */
      const attack = page.getByRole('button', { name: 'Attack', includeHidden: true });
      await attack.waitFor({ ...timeout, state: 'attached' });
      await page
        .locator('.game-frame iframe')
        .evaluate((frame) =>
          frame.parentElement!.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true })),
        );
      await attack.waitFor(timeout);
      await rest(page);
    },
  },
};
