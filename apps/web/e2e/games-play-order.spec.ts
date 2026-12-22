import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { buildId } from './support/mock-game-api';

test.setTimeout(90_000);
test.use({ reducedMotion: 'reduce' });

test.beforeEach(async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/v1/me/commands', (route) => route.fulfill({ json: { commands: [] } }));
  await page.route('**/api/v1/budget/status', (route) => route.fulfill({ json: { unitLabel: 'coins' } }));
});

test('orders the library after playing two games', async ({ page }) => {
  const played = new Map<string, string>();
  let sequence = 0;
  const games = ['g_a', 'g_b'].map((id) => ({
    id,
    title: id,
    ownerId: 'user',
    repo: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  }));
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({
      json: {
        games: games.map((game) => ({ ...game, lastPlayedAt: played.get(game.id) ?? null })),
      },
    }),
  );
  await page.route(/\/api\/v1\/games\/g_[ab]$/, (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1);
    return route.fulfill({ json: games.find((game) => game.id === id) });
  });
  // A play is recorded once its play document can load (566a7d573), so each game needs a build snapshot.
  const doc = JSON.parse(readFileSync(new URL('./fixtures/bridge-game/design/design.json', import.meta.url), 'utf8'));
  await page.route(/\/api\/v1\/games\/g_[ab]\/branches\/main\/design$/, (route) =>
    route.fulfill({ json: { rev: 1, buildId, doc } }),
  );
  await page.route(/\/api\/v1\/games\/g_[ab]\/published$/, (route) =>
    route.fulfill({ status: 404, json: { error: 'not_found' } }),
  );
  await page.route(/\/api\/v1\/games\/g_[ab]\/play$/, (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!;
    const lastPlayedAt = `2026-11-15T00:00:0${++sequence}.000Z`;
    played.set(id, lastPlayedAt);
    return route.fulfill({ json: { lastPlayedAt } });
  });
  for (const id of ['g_b', 'g_a']) {
    await page.goto(`/g/${id}?mode=play`);
    await expect.poll(() => played.has(id)).toBe(true);
  }
  await page.goto('/all?test');
  await expect
    .poll(() =>
      page
        .locator('[data-game-id]')
        .evaluateAll((nodes) => nodes.slice(0, 2).map((node) => node.getAttribute('data-game-id'))),
    )
    .toEqual(['g_a', 'g_b']);
});
