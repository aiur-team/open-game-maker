import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

import { cardFailures } from '../../../packages/gm-cli/src/qa-cards-check';
import { runCardsCheck } from '../../../packages/gm-cli/src/qa-cards-run';
import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

// #3504: `gm qa cards-check` against the current app. The stored games list drops signed media URLs (#3075), so the
// check must not hold the live list waiting for cached art that cannot show: the app gives up on it after 10 s.
const pixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const loadMs = 30_000;
const holdMs = 5_000;

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
test.skip(({ isMobile }) => !isMobile, 'the check runs on a 390x844 phone');

async function openCards(page: Page, baseURL: string) {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
    games: Array<Record<string, unknown>>;
  };
  const base = fixture.games[1]!;
  // A signed media grant (dropped from the stored list) and plain art the stored list keeps.
  const games = [
    {
      ...base,
      id: 'g_signed',
      title: 'Signed',
      coverUrl: `${baseURL}/m/grant/token/expiry/cover.png`,
      logoUrl: `${baseURL}/m/grant/token/expiry/logo.png`,
    },
    {
      ...base,
      id: 'g_plain',
      title: 'Plain',
      coverUrl: 'https://example.test/cover.png',
      logoUrl: 'https://example.test/cover.png',
    },
  ];
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/m/grant/**', (route) => route.fulfill({ contentType: 'image/png', body: pixel }));
  return games;
}

test('passes when every card keeps its art, with signed media URLs', async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  const games = await openCards(page, baseURL!);
  const parts = await runCardsCheck(page, baseURL!, { body: JSON.stringify({ games }), games, loadMs, holdMs });
  expect(cardFailures(parts, loadMs, games.length)).toEqual([]);
  expect(parts).toHaveLength(4);
  expect(parts.filter((part) => part.cached === 'shown').map((part) => `${part.gameId} ${part.part}`)).toEqual([
    'g_plain cover',
    'g_plain logo',
  ]);
  await expect(page.getByText('Couldn’t refresh the library.')).toHaveCount(0);
});

test('fails when a card logo disappears after it showed', async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  const games = await openCards(page, baseURL!);
  // On the revisit, 4 s after the live list lands (its art takes 2 s to load in the check), every logo is hidden.
  await page.addInitScript(() => {
    const visits = Number(sessionStorage.getItem('cards-check-visits') ?? '0') + 1;
    sessionStorage.setItem('cards-check-visits', String(visits));
    if (visits < 2) return;
    const fetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const response = await fetch(...args);
      if (new URL(response.url).pathname === '/api/v1/games')
        setTimeout(() => {
          const style = document.createElement('style');
          style.textContent = 'img.game-logo { visibility: hidden !important; }';
          document.head.append(style);
        }, 4_000);
      return response;
    };
  });
  const parts = await runCardsCheck(page, baseURL!, { body: JSON.stringify({ games }), games, loadMs, holdMs });
  const failures = cardFailures(parts, loadMs, games.length);
  expect(failures).toHaveLength(2);
  for (const title of ['Signed', 'Plain']) expect(failures.join('\n')).toMatch(`${title} logo: disappeared`);
});

test('fails when art the stored list keeps is not shown before the live list', async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  const games = await openCards(page, baseURL!);
  // The plain art stays in the stored list, but loads slower than the check holds the live list.
  await page.route('https://example.test/cover.png', async (route) => {
    await new Promise((done) => setTimeout(done, 8_000));
    await route.fulfill({ contentType: 'image/png', body: pixel });
  });
  const parts = await runCardsCheck(page, baseURL!, { body: JSON.stringify({ games }), games, loadMs, holdMs });
  expect(cardFailures(parts, loadMs, games.length)).toEqual([
    'Plain cover: cached art not shown before the live list arrived',
    'Plain logo: cached art not shown before the live list arrived',
  ]);
});
