import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { artifactShot } from './support/artifact-shot';

// #3405: the app's Text size scales every app text together, and buttons fit their labels on one line.
test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
test.use({ reducedMotion: 'reduce' });
test.setTimeout(120_000);

const screens: { name: string; path: string; ready(page: Page): Promise<unknown>; open?(page: Page): Promise<void> }[] =
  [
    { name: 'signin', path: '/signin', ready: (page) => page.getByRole('heading', { name: 'Sign in' }).waitFor() },
    { name: 'title', path: '/', ready: (page) => page.locator('.ogm-glass-button').first().waitFor() },
    { name: 'games', path: '/all?test&games=3', ready: (page) => page.locator('.game-tile').first().waitFor() },
    {
      name: 'settings',
      path: '/settings/display',
      ready: (page) => page.getByRole('heading', { name: 'Settings' }).waitFor(),
    },
    {
      name: 'menu',
      path: '/all?test&games=3',
      ready: (page) => page.getByRole('dialog', { name: 'Menu' }).waitFor(),
      open: (page) => page.getByRole('button', { name: 'Menu', exact: true }).click(),
    },
  ];

/** Visible buttons whose label breaks onto a second line or spills out of the pill. */
function wrappedButtons(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.ogm-glass-button:not(.ogm-shape-card), .ogm-glass-menu-item, .g .btn')]
      .filter(
        (el) => el.getBoundingClientRect().width > 0 && el.innerText.trim() && !el.closest('[aria-hidden="true"]'),
      )
      .filter((el) => {
        if (el.scrollWidth > el.clientWidth + 1) return true;
        // A row of a card list grows with its text, like the linked rows beside it; a pill does not.
        if (el.matches('.settings-row')) return false;
        return [...el.childNodes, ...el.querySelectorAll('span')].some((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
          return node.textContent?.trim().includes(' ') && lines.size > 1;
        });
      })
      .map((el) => el.innerText.trim().replace(/\s+/g, ' ')),
  );
}

async function fontSize(page: Page, selector: string): Promise<number> {
  return page
    .locator(selector)
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
}

for (const scale of [1, 1.5]) {
  for (const screen of screens) {
    test(`${screen.name} at text size ${scale}: no wrapped button labels`, async ({ page }, testInfo) => {
      await page.addInitScript(
        (value) => localStorage.setItem('ogm.settings', JSON.stringify({ textScale: value })),
        scale,
      );
      await installAuthRoutes(page, { signedIn: screen.name !== 'signin' && screen.name !== 'title' });
      await mockGamesRoutes(page);
      await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [] } }));
      await page.route('**/api/v1/me/commands', (route) => route.fulfill({ json: { commands: [] } }));
      await page.route('**/api/v1/budget/status', (route) => route.fulfill({ json: { unitLabel: 'coins' } }));
      await page.goto(screen.path, { waitUntil: 'domcontentloaded' });
      await screen.open?.(page);
      await screen.ready(page);
      await page.evaluate(() => document.fonts.ready);
      await artifactShot(page, { path: testInfo.outputPath(`${screen.name}-${scale}.png`) });
      expect(await wrappedButtons(page)).toEqual([]);
    });
  }
}

test('headings, body and buttons scale together', async ({ page }) => {
  const sizes = async (value: number) => {
    await page.addInitScript((v) => localStorage.setItem('ogm.settings', JSON.stringify({ textScale: v })), value);
    await installAuthRoutes(page);
    await page.goto('/signin', { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Sign in' }).waitFor();
    return Promise.all(['.si-card h1', '.si-card .si-lead', '.si-card .btn'].map((s) => fontSize(page, s)));
  };
  const base = await sizes(1);
  const large = await sizes(1.5);
  expect(large.map((size, i) => size / base[i]!)).toEqual([1.5, 1.5, 1.5]);
});
