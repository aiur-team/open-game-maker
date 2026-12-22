import { expect, test, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

test.use({ serviceWorkers: 'block' });

// #3790: only a read that failed is a failure. While aiur is off, the API sends the last answer.
for (const [when, answer, messages] of [
  ['the connection is gone', (route: Route) => route.abort(), 1],
  ['the server fails', (route: Route) => route.fulfill({ status: 500, json: { error: 'internal' } }), 1],
  ['a game cannot be read', (route: Route) => route.fulfill({ json: { tasks: [], incomplete: true } }), 1],
  ['everything was read', (route: Route) => route.fulfill({ json: { tasks: [], incomplete: false } }), 0],
] as const)
  test(`the Tasks panel shows ${messages ? 'a' : 'no'} failure when ${when}`, async ({ page }) => {
    await page.route('**/api/v1/**', (route) => route.fulfill({ json: {} }));
    await page.route('**/api/v1/jobs?*', (route) => route.fulfill({ json: { jobs: [] } }));
    await installAuthRoutes(page, { signedIn: true });
    await mockGamesRoutes(page);
    await page.route('**/api/v1/me/tasks', answer);
    await page.goto('/all?test&menu=reviews');
    const panel = page.getByRole('dialog', { name: 'Tasks' });
    // The panel is finished: it says that something failed, or that there are no tasks.
    await expect(panel.locator('.task-message').first()).toBeVisible();
    await expect(panel.getByText('Could not load tasks')).toHaveCount(messages);
  });
