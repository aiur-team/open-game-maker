import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installBuildRoutes, json, messages, openBuildChat } from './support/build-chat-fixtures';
import { installGameApi } from './support/mock-game-api';
import { GAMES_PAGE } from './support/games-page';

test.use({ serviceWorkers: 'block' });

const loader = (page: Page) => page.getByText('Loading…', { exact: true });

async function signIn(page: Page, capability = 'creator') {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/me', (route) =>
    json(route, { user: { id: 'u1' }, platformRole: 'none', capability, nameSetupRequired: false }),
  );
}

/** Holds every answer to these requests until the returned function is called. */
async function hold(page: Page, url: string | RegExp): Promise<() => void> {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(url, async (route) => {
    await held;
    await route.fallback();
  });
  return release;
}

test('an edit address shows a loader from the account check until the editor opens', async ({ page }) => {
  await signIn(page);
  const answerGame = await hold(page, /\/api\/v1\/games\/game$/u);
  const answerAccount = await hold(page, '**/api/v1/me');
  await page.goto('/g/game?mode=edit&test', { waitUntil: 'domcontentloaded' });
  await expect(loader(page)).toHaveCSS('opacity', '1');
  await expect(page.locator('.studio-logo')).toHaveCount(0);
  answerAccount();
  await expect(page.locator('.studio-logo')).toBeVisible();
  // The same wait goes on, so the loader does not go away and come back.
  await expect(loader(page)).toHaveCSS('animation-delay', /^-/u);
  answerGame();
  await expect(page.getByRole('group', { name: 'Mode' })).toBeVisible();
  await expect(loader(page)).toHaveCount(0);
});

test('someone without access to a game reads the same on its long and its short address', async ({ page }) => {
  await signIn(page);
  await page.route(/\/api\/v1\/games\/(?:game|resolve)(?:\/.*)?$/u, (route) =>
    json(route, { error: 'private_game' }, 403),
  );
  for (const address of ['/goblin-cellar/edit', '/g/game?mode=edit', '/g/game/resources']) {
    await page.goto(address);
    await expect(page.getByText('You don’t have access to this game.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    const way = page.getByRole('link', { name: 'Your games' });
    await expect(way).toHaveCSS('text-decoration-line', 'none');
    const [button, screen] = [(await way.boundingBox())!, page.viewportSize()!];
    expect(Math.abs(button.x + button.width / 2 - screen.width / 2)).toBeLessThan(2);
    expect(button.y).toBeGreaterThan(screen.height / 3);
  }
  await page.getByRole('link', { name: 'Your games' }).click();
  await expect(page).toHaveURL(GAMES_PAGE);
});

for (const [who, pages] of [
  ['player', ['resources', 'assets']],
  ['creator', ['resources', 'assets', 'versions', 'releases']],
] as const)
  test(`a ${who} who may only play gets the game on its editor pages`, async ({ page }) => {
    await signIn(page, who);
    await page.route(/\/api\/v1\/games\/game$/u, (route) =>
      json(route, { id: 'game', ownerId: 'u2', title: 'Goblin Cellar', visibility: 'public', canEdit: false }),
    );
    for (const name of pages) {
      await page.goto(`/g/game/${name}`);
      await expect(page).toHaveURL(/\/g\/game\?mode=play$/u);
      await expect(page.locator('.game-frame iframe')).toBeVisible();
    }
  });

test('an answer to the agent that did not arrive says so', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page);
  const question = messages.find(({ kind }) => kind === 'command') as { command?: object } & (typeof messages)[number];
  const open = { ...question, command: { ...question.command, decision_id: 'dec_0000000000000001', version: 1 } };
  await page.route('**/api/v1/jobs/*/chat*', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: `id: 1\nevent: message\ndata: ${JSON.stringify(open)}\n\n`,
    }),
  );
  await page.route('**/commands/*/answer', (route) => json(route, { error: 'internal' }, 500));
  await page.goto('/all?test');
  await openBuildChat(page);
  await page.getByRole('button', { name: /Iron/u }).click();
  // The games list behind the chat can show an alert of its own.
  await expect(
    page.getByRole('alert').filter({ hasText: 'Your answer could not be sent. Try again.' }),
  ).toBeInViewport();
  await expect(page.getByRole('button', { name: /Iron/u })).toBeEnabled();
});
