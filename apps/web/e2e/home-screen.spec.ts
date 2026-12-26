import { expect, test, type Page } from '@playwright/test';

import { openShell } from './support/editor-shell';
import { bridgeState } from './support/visibility';

/*
 * iPadOS and iOS give an app from the home screen a page that is short by the status bar (WebKit 254868, 301994,
 * 313800), so every game ended above the bottom edge. Chromium has no such fault, so this stands in for it: the window is
 * as short as that page, and in the app's CSS `100lvh` is the whole screen and the rules for iOS and the home screen apply.
 */
type Device = {
  width: number;
  height: number;
  short: number;
  insets: Record<'top' | 'left' | 'right' | 'bottom', number>;
};
const DEVICES: Record<string, Device> = {
  'an iPad, sideways': { width: 1133, height: 744, short: 32, insets: { top: 32, left: 0, right: 0, bottom: 20 } },
  'an iPad, upright': { width: 744, height: 1133, short: 32, insets: { top: 32, left: 0, right: 0, bottom: 20 } },
  'an iPhone, upright': { width: 430, height: 932, short: 59, insets: { top: 59, left: 0, right: 0, bottom: 34 } },
  'an iPhone, sideways': { width: 932, height: 430, short: 59, insets: { top: 0, left: 59, right: 59, bottom: 21 } },
};
const PAD = DEVICES['an iPad, sideways']!;

const inputs = {
  actions: { move: 'stick', a: 'button' },
  controls: {
    gameplay: {
      ...{ layout: 'stick', stick: 'move' },
      buttons: [{ action: 'a', icon: 'attack', label: 'a', behavior: 'tap', primary: true }],
    },
  },
};

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => !isMobile, 'touch controls show on a touch screen');

/** The app on a device, from the home screen or in a browser tab. */
async function device(page: Page, homeScreen = true) {
  await page.route('**/*.css', async (route) => {
    const response = await route.fetch();
    const css = (await response.text())
      .replaceAll('100lvh', 'var(--test-screen)')
      .replace(/\(display-mode:\s*standalone\)/gu, homeScreen ? '(min-width: 0)' : '$&')
      .replace(/@supports\s*\(-webkit-touch-callout:\s*none\)/gu, '@supports (display:block)');
    await route.fulfill({ response, body: css });
  });
  const cdp = await page.context().newCDPSession(page);
  return async ({ width, height, short, insets }: Device) => {
    await page.setViewportSize({ width, height: height - short });
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
    const screen = (px: number) => document.documentElement.style.setProperty('--test-screen', `${px}px`);
    await page.addInitScript(screen, height);
    await page.evaluate(screen, height);
  };
}

async function play(page: Page) {
  await openShell(page, 'Goblin Cellar', { manifest: { inputs } });
  await page.goto('/g/game?test');
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  await expect(page.locator('.game-frame [data-action]').first()).toBeVisible();
}

const bottoms = (page: Page, ...parts: string[]) =>
  page.evaluate(
    (all) => all.map((part) => Math.round(document.querySelector(part)!.getBoundingClientRect().bottom)),
    parts,
  );
/** The lowest point of any touch control. */
const lowestControl = (page: Page) =>
  page
    .locator('.game-frame :is([data-stick], [data-action])')
    .evaluateAll((all) => Math.max(...all.map((control) => control.getBoundingClientRect().bottom)));

const GAME = ['body', '.game-screen', '.game-stage', '.game-frame iframe'];

test('a game from the home screen reaches the bottom edge, and its buttons keep clear of the home indicator', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const hold = await device(page);
  await hold(PAD);
  await play(page);
  // Turned while the game runs, and each way round again.
  for (const [name, screen] of [...Object.entries(DEVICES), ['the iPad again', PAD] as const])
    await test.step(name, async () => {
      await hold(screen);
      await expect.poll(() => bottoms(page, ...GAME)).toEqual(GAME.map(() => screen.height));
      await expect.poll(() => lowestControl(page)).toBeLessThanOrEqual(screen.height - screen.insets.bottom);
      expect(await lowestControl(page)).toBeGreaterThan(screen.height - screen.insets.bottom - 80);
    });

  // iOS gives the page its full height a moment later, and takes it back after a visit to another app.
  for (const short of [0, PAD.short]) {
    await hold({ ...PAD, short });
    await expect.poll(() => bottoms(page, ...GAME)).toEqual(GAME.map(() => PAD.height));
  }

  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  expect(await bottoms(page, '.mf-shade:has([aria-label="Paused"])')).toEqual([PAD.height]);

  // A sheet that leaves the top bar clear ends at the same edge.
  await page.evaluate(() => {
    const scrim = document.createElement('div');
    scrim.className = 'ogm-glass-scrim limit-reached-scrim';
    document.body.append(scrim);
  });
  expect(await bottoms(page, '.limit-reached-scrim')).toEqual([PAD.height]);

  // On a release that puts an opaque bar above the page there is no inset at the top, and nothing may go below its end.
  await hold({ ...PAD, insets: { top: 0, left: 0, right: 0, bottom: 20 } });
  await expect.poll(() => bottoms(page, ...GAME)).toEqual(GAME.map(() => PAD.height - PAD.short));
});

test('a game in a browser tab keeps to the page that the browser gives it', async ({ page }) => {
  const hold = await device(page, false);
  await hold(PAD);
  await play(page);
  await expect.poll(() => bottoms(page, ...GAME)).toEqual(GAME.map(() => PAD.height - PAD.short));
});
