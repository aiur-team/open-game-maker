import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installBuildRoutes, job, message } from './support/build-chat-fixtures';
import { installGameApi } from './support/mock-game-api';

// #3972: the browser's Back left a task's window open over the next page. It runs at each project's own size.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const activity = `/all/activity?game=${job.gameId}`;

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/**', (route) => route.fulfill({ json: {} }));
  await installAuthRoutes(page, { signedIn: true });
  await installTask(page);
});

async function installTask(page: Page) {
  await installBuildRoutes(page);
  await page.route('**/api/v1/games/*/tickets/*/detail*', (route) =>
    route.fulfill({ json: { title: job.plan.title, status: 'working', media: [], timeline: [] } }),
  );
  await page.route('**/api/v1/games/*/workers?activity=1', (route) => route.fulfill({ json: { workers: [] } }));
  await page.route('**/api/v1/games/*/tickets/completed', (route) => route.fulfill({ json: { tickets: [] } }));
  await page.route('**/api/v1/games/*/review-rounds?*', (route) => route.fulfill({ json: { rounds: [] } }));
  const typed = message('m_1', 'text', { actor: 'creator', text: 'Light the door.' });
  await page.route('**/api/v1/jobs/*/chat*', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: `id: 1\nevent: message\ndata: ${JSON.stringify(typed)}\n\n`,
    }),
  );
}

const taskWindow = (page: Page) => page.getByRole('dialog', { name: job.plan.title });

async function openTask(page: Page) {
  await page
    .getByRole('button', { name: new RegExp(job.plan.title) })
    .first()
    .click();
  await expect(taskWindow(page).getByText('Light the door.')).toBeVisible();
}

/** The games page once it has chosen its first game, which it writes into its address a moment after it loads. */
const games = new RegExp(`/all\\?test=&spotlight=${job.gameId}$`, 'u');

async function openGames(page: Page) {
  await page.goto('/all?test');
  await page.waitForFunction(() => window.__ogmHost);
  await expect(page).toHaveURL(games);
}

/** Arrives on Activity from the games page, so that there is a page for Back to skip to. */
async function fromGames(page: Page) {
  await openGames(page);
  await page.evaluate((to) => window.__ogmHost!.navigate(to), activity);
  await openTask(page);
}

async function expectActivity(page: Page) {
  await expect(taskWindow(page)).toBeHidden();
  // The window's own way out steps back a moment after it goes. A test is quicker than a finger.
  await page.waitForFunction(() => !(history.state as { __ogmTaskWindow?: object }).__ogmTaskWindow);
  await expect(page).toHaveURL(new RegExp(`/all/activity\\?game=${job.gameId}$`, 'u'));
}

test('Back closes the task and leaves Activity, and Forward brings the task back', async ({ page }) => {
  await fromGames(page);
  await page.goBack();
  await expectActivity(page);
  await page.goForward();
  await expect(taskWindow(page)).toBeVisible();
  await page.goBack();
  await expectActivity(page);
  await page.goBack();
  await expect(page).toHaveURL(games);
});

test("the window's own way out leaves no step behind for Back", async ({ page }) => {
  await fromGames(page);
  await taskWindow(page)
    .getByRole('button', { name: /^(Back|Close)$/u })
    .first()
    .click();
  await expectActivity(page);
  await page.goBack();
  await expect(page).toHaveURL(games);
});

test('a reload keeps the task, and one Back still closes it on a page opened directly', async ({ page }) => {
  await page.goto(activity);
  await openTask(page);
  await page.reload();
  await expect(taskWindow(page)).toBeVisible();
  await page.goBack();
  await expectActivity(page);
  await openTask(page);
  await page.reload();
  await expect(taskWindow(page)).toBeVisible();
  await taskWindow(page)
    .getByRole('button', { name: /^(Back|Close)$/u })
    .first()
    .click();
  await expectActivity(page);
});

test('going to another page takes the window away and adds no step for Back', async ({ page }) => {
  await fromGames(page);
  // As a link or a redirect does it: the app's own navigation, with the window still open.
  await page.evaluate(() => window.__ogmHost!.navigate('/settings'));
  await expect(page).toHaveURL(/\/settings\/account$/u);
  await expect(taskWindow(page)).toBeHidden();
  await page.goBack();
  await expectActivity(page);
  await page.goBack();
  await expect(page).toHaveURL(games);
});

test('a half-written message is still there after Back and after a reload', async ({ page }) => {
  await fromGames(page);
  const field = () => taskWindow(page).locator('aiur-composer textarea');
  await field().fill('Make the gate taller');
  await page.goBack();
  await expectActivity(page);
  await openTask(page);
  await expect(field()).toHaveValue('Make the gate taller');
  await page.reload();
  await expect(field()).toHaveValue('Make the gate taller');
});

test('Back closes a task opened over the editor, and the next Back leaves the editor', async ({ page }) => {
  await installGameApi(page, undefined, 'Goblin Cellar', job.gameId);
  await installTask(page);
  const editor = `/g/${job.gameId}?mode=edit`;
  await openGames(page);
  await page.evaluate((to) => window.__ogmHost!.navigate(to), editor);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: /^Activity/u }).click();
  await page
    .getByRole('dialog', { name: 'Menu' })
    .getByRole('button', { name: new RegExp(job.plan.title) })
    .click();
  await expect(taskWindow(page)).toBeVisible();
  await page.goBack();
  await expect(taskWindow(page)).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/g/${job.gameId}\\?mode=edit$`, 'u'));
  await page.goBack();
  await expect(page).toHaveURL(games);
});
