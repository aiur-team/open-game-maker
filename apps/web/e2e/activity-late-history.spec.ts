import { expect, test, type Page } from '@playwright/test';

import { checkAppRoute } from '../../../packages/gm-cli/src/qa-app-routes';
import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

// #3789: the list of finished tasks can come late. The page shows the current ones and says nothing about it, and the
// deploy check (`gm qa app-routes`) names the request it still waits for.
test.use({ serviceWorkers: 'block' });

const game = 'dusk-helm';
const finished = { ticket: '39', title: 'Old bridge', closedAt: '2026-12-21T10:00:00Z', outcome: 'Completed', url: '' };

async function activity(page: Page, history: 'quick' | 'late') {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  const answer = (path: string, json: object) => page.route(`**/api/v1/${path}`, (route) => route.fulfill({ json }));
  await answer('games', { games: [{ id: game, title: 'Dusk Helm', ownerId: 'u1' }] });
  await answer('jobs?*', { jobs: [] });
  await answer(`games/${game}/workers?activity=1`, {
    workers: [{ ticket: '41', title: 'Forest road', state: 'in-progress', percent: 55 }],
  });
  await answer(`games/${game}/tickets/*/detail?activity=1`, { media: [] });
  await answer(`games/${game}/review-rounds?*`, { rounds: [] });
  await answer(`games/${game}/build-order`, { features: [] });
  if (history === 'quick') await answer(`games/${game}/tickets/completed`, { tickets: [finished] });
  else await page.route(`**/api/v1/games/${game}/tickets/completed`, () => {});
}

test('Activity passes the deploy check with its tasks', async ({ page, baseURL }) => {
  await activity(page, 'quick');
  expect(await checkAppRoute(page, baseURL!, game, 'activity', 20_000)).toEqual([]);
  await expect(page.getByText('Old bridge').filter({ visible: true })).toBeVisible();
});

test('Activity stays quiet about late finished tasks, and the deploy check names their request', async ({
  page,
  baseURL,
}) => {
  await activity(page, 'late');
  const failures = await checkAppRoute(page, baseURL!, game, 'activity', 10_000);
  await expect(page.getByText('Forest road').filter({ visible: true })).toBeVisible();
  await expect(page.getByText('Loading activity…')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(failures).toEqual([
    expect.stringMatching(
      /^\/all\/activity: page or required reads did not finish; waited for its other requests; still open: GET \/api\/v1\/games\/dusk-helm\/tickets\/completed \(\d+ s\)$/u,
    ),
  ]);
});
