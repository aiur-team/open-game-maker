import { expect, test } from '@playwright/test';

import { authenticatedJson, installAuthRoutes } from './fixtures/auth-routes';
import { installBuildRoutes, job } from './support/build-chat-fixtures';
import { expectSameInEveryTheme } from './support/themes';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

// The page around it follows the theme and has rules for its own buttons. The shared chat looks as it does everywhere.
test('the update chat of an imported game keeps the look of every chat', async ({ page }) => {
  const [from, to] = ['1'.repeat(40), '2'.repeat(40)];
  await page.route('**/api/v1/**', (route) => route.fulfill({ json: {} }));
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page);
  const integration = { ...job, idempotencyKey: `edit:external-update:${job.gameId}:${from}:${to}:1` };
  for (const [path, body] of [
    ['jobs?gameId=*', { jobs: [integration] }],
    ['games/*/external-source', { imported: true, title: 'Imported game', importedRevision: from, verified: true }],
    ['games/*/upstream-update', { status: 'available', currentRevision: from, upstreamRevision: to }],
    ['games/*/tickets/*/detail*', { title: job.plan.title, status: 'working', media: [], timeline: [] }],
  ] as const)
    await page.route(`**/api/v1/${path}`, (route) => authenticatedJson(route, body));
  await page.goto(`/all/game/${job.gameId}/source`);
  await page.getByRole('button', { name: 'Open agent chat' }).click();
  await expect(page.getByText('I added the moonlight.')).toBeVisible();
  const chosen = page.getByRole('button', { name: 'Messages' });
  await expect(chosen).toHaveCSS('background-color', 'rgb(242, 234, 214)');
  await expect(chosen).toHaveCSS('color', 'rgb(15, 14, 22)');
  await expectSameInEveryTheme(page, page.getByRole('main'));
});
