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

test('the notice of a new original stays readable above its two buttons on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/v1/**', (route) => route.fulfill({ json: {} }));
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page);
  const notice = {
    id: 'n1',
    kind: 'upstream.update',
    title: 'Original updated: Lantern',
    body: '3 new commits, 1111111 \u2192 2222222. Latest: Add a boss',
    data: { gameId: job.gameId, revision: '2'.repeat(40) },
  };
  await page.route(/\/notifications\?/u, (route) =>
    authenticatedJson(route, route.request().url().includes('upstream.update') ? [notice] : []),
  );
  await page.route(/\/notifications\/stream/u, (route) =>
    route.fulfill({ contentType: 'text/event-stream', body: 'event: cursor\ndata: 1\n\n' }),
  );
  await page.goto('/all');
  const toast = page.locator('.notify-choices');
  await expect(toast.getByRole('button', { name: 'Integrate with an agent' })).toBeVisible();
  expect((await toast.boundingBox())!.height).toBeLessThan(150);
});
