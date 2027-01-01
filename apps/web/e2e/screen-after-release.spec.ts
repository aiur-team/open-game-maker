import { expect, test, type Page, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';

// Screens load when they are opened (#4977). A release can replace a screen's script while the app is open.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const settingsScript = /\/assets\/screens-[\w-]+\.js$/u;

async function openList(page: Page) {
  await installAuthRoutes(page, { signedIn: true });
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/me')
      return json(route, { user: { id: 'u1' }, name: 'Kim', platformRole: 'admin', capability: 'creator' });
    if (path === '/api/v1/me/executor/thread') return json(route, { conversation_id: 'conv', can_send: true });
    if (path === '/api/v1/me/executor/thread/messages') return json(route, { messages: [], next_after: 0, queued: [] });
    if (path === '/api/v1/games') return json(route, { games: [] });
    if (path === '/api/v1/jobs') return json(route, { jobs: [] });
    return json(route, { error: 'not_mocked' }, 404);
  });
  await page.goto('/all');
}

async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
}

test('a screen shows the loading line until its script is there', async ({ page }) => {
  let arrive = () => {};
  const asked = new Promise<void>((resolve) => (arrive = resolve));
  await page.route(settingsScript, async (route) => {
    await asked;
    await route.continue();
  });
  await openList(page);
  await openSettings(page);
  // It fades in after a moment, and a line that is still transparent also counts as visible.
  await expect(page.locator('.game-loading-line')).toHaveCSS('opacity', '1');
  // In the middle of the screen, also where the page has no height yet.
  const line = (await page.locator('.game-loading-line').boundingBox())!;
  expect(line.y + line.height / 2).toBeCloseTo(page.viewportSize()!.height / 2, 0);
  await expect(page).toHaveURL(/\/settings$/);
  await page.screenshot({ path: test.info().outputPath('loading.png') });
  arrive();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await expect(page.getByText('Loading…', { exact: true })).toHaveCount(0);
});

test('a screen whose script a release removed opens in the new version, with the typed message kept', async ({
  page,
}) => {
  await openList(page);
  await page.getByRole('button', { name: 'Open the Executor chat' }).first().click();
  const chat = page.getByRole('dialog', { name: 'Executor' });
  await chat.locator('aiur-composer textarea').fill('A lamp for the cave');
  await page.keyboard.press('Escape');
  await expect(page.locator('.executor-chat-bar-text')).toHaveText('A lamp for the cave');

  // The site answers a script it no longer has with its page, and names another entry script.
  let opened = 0;
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) opened += 1;
  });
  await page.route(settingsScript, (route) =>
    opened > 0 ? route.continue() : route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  );
  await page.route('**/?ogm-version=1', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<script type="module" src="/assets/index-newer111.js"></script>',
    }),
  );
  await openSettings(page);
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/account$/);
  expect(opened).toBe(1);

  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.locator('.executor-chat-bar-text')).toHaveText('A lamp for the cave');
});

test('a script that fails in the same version says so, does not reload, and Try again opens the screen', async ({
  page,
}) => {
  await openList(page);
  let opened = 0;
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) opened += 1;
  });
  await page.route(settingsScript, (route) => route.abort());
  await openSettings(page);
  await expect(page.getByText('Something went wrong.')).toBeVisible();
  await page.unroute(settingsScript);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  expect(opened).toBe(0);
});

/* Kevin, 2026-12-22: "this is the menu i expect on esc or menu button click", from the first moment (use-loading-menu). */
test("Menu pressed before the game screen's script is there opens the pause menu", async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/artifacts/bytes/**', () => {});
  let arrive = () => {};
  const asked = new Promise<void>((resolve) => (arrive = resolve));
  await page.route(/\/assets\/GameScreen-[\w-]+\.js$/u, async (route) => {
    await asked;
    await route.continue();
  });
  await page.goto('/g/game?test');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await expect(page.locator('.game-loading-line')).toHaveCSS('opacity', '1');
  await expect(page.locator('#studio-menu-panel')).toBeHidden();
  arrive();
  await expect(page.getByRole('dialog', { name: 'Game menu' })).toBeVisible();
});
