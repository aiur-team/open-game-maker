import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { installAuthRoutes } from '../fixtures/auth-routes';
import { mockGamesRoutes } from '../fixtures/games-routes';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/games.json', import.meta.url), 'utf8')) as {
  games: Array<{ id: string }>;
};

/** Holds the trailer response so the detail stays in its loading state until `release` runs. */
export async function openWhileLoading(page: Page) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/v1/me/commands*', (route) => route.fulfill({ json: { commands: [] } }));
  await page.route('**/api/v1/me/core-commands*', (route) => route.fulfill({ json: { commands: [], targets: [] } }));
  await page.route('**/api/v1/budget/status', (route) => route.fulfill({ json: { unitLabel: 'coins' } }));
  await page.route('**/api/v1/notifications?*', (route) => route.fulfill({ json: { notifications: [] } }));
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({
      json: {
        games: fixture.games.map((game) =>
          game.id === 'g_1' ? { ...game, trailerUrl: '/fixture-trailer.mp4' } : game,
        ),
      },
    }),
  );
  await page.route('**/fixture-trailer.mp4', async (route) => {
    await held;
    await route.fulfill({
      contentType: 'video/mp4',
      body: readFileSync(new URL('../fixtures/tiny.mp4', import.meta.url)),
    });
  });
  return release;
}
