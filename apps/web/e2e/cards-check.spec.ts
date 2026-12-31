import { readFileSync } from 'node:fs';
import { expect, test, type Page, type Request } from '@playwright/test';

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

// The plain art the stored list keeps loads only once the app has its live games list, so it can never show first.
async function holdPlainArtUntilLiveList(page: Page) {
  const asked = new Set<Request>();
  const isGames = (request: Request) =>
    request.method() === 'GET' && new URL(request.url()).pathname === '/api/v1/games';
  page.on('request', (request) => isGames(request) && asked.add(request));
  page.on('response', (response) => asked.delete(response.request()));
  page.on('requestfailed', (request) => asked.delete(request));
  // What the page before a reload still asked is never answered, and no event says so. The new page may ask before any
  // of its scripts is there (public/theme-init.js), so the line between them is when it takes over, not when it is read.
  let opening = false;
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) opening = true;
  });
  page.on('framenavigated', (frame) => {
    if (!opening || frame !== page.mainFrame()) return;
    opening = false;
    asked.clear();
  });
  await page.route('https://example.test/cover.png', async (route) => {
    await Promise.all([...asked].map((request) => request.response().catch(() => null)));
    await route.fulfill({ contentType: 'image/png', body: pixel }).catch(() => undefined);
  });
}

async function checkCards(page: Page, baseURL: string, games: Array<Record<string, unknown>>) {
  const { parts, inconclusive } = await runCardsCheck(page, baseURL, {
    body: JSON.stringify({ games }),
    games,
    loadMs,
    holdMs,
  });
  return { parts, failures: cardFailures(parts, loadMs, games.length, inconclusive) };
}

test('passes when every card keeps its art, with signed media URLs', async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  const games = await openCards(page, baseURL!);
  const { parts, failures } = await checkCards(page, baseURL!, games);
  expect(failures).toEqual([]);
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
  // On the revisit, every logo is hidden once the check has seen each card's live logo shown (#3511: a fixed 4 s
  // could hide a logo before its delayed load on a slow host). The check reads art through getComputedStyle.
  await page.addInitScript(() => {
    const visits = Number(sessionStorage.getItem('cards-check-visits') ?? '0') + 1;
    sessionStorage.setItem('cards-check-visits', String(visits));
    if (visits < 2) return;
    let live = false;
    let hidden = false;
    const seen = new Set<string>();
    const computed = window.getComputedStyle.bind(window);
    window.getComputedStyle = (element, pseudo) => {
      const style = computed(element, pseudo);
      const card = element.closest<HTMLElement>('[data-game-id]');
      if (live && !hidden && card && element instanceof HTMLImageElement && element.matches('img.game-logo'))
        if (element.complete && element.naturalWidth > 0 && style.visibility !== 'hidden') {
          seen.add(card.dataset.gameId!);
          if (seen.size === document.querySelectorAll('[data-game-id]').length) {
            hidden = true;
            // After this read returns, so the check records the logo as shown first.
            setTimeout(() => {
              const hide = document.createElement('style');
              hide.textContent = 'img.game-logo { visibility: hidden !important; }';
              document.head.append(hide);
            });
          }
        }
      return style;
    };
    const fetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const response = await fetch(...args);
      if (new URL(response.url).pathname === '/api/v1/games') live = true;
      return response;
    };
  });
  const { failures } = await checkCards(page, baseURL!, games);
  expect(failures).toHaveLength(2);
  for (const title of ['Signed', 'Plain']) expect(failures.join('\n')).toMatch(`${title} logo: disappeared`);
});

test('fails when art the stored list keeps is not shown before the live list', async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  const games = await openCards(page, baseURL!);
  await holdPlainArtUntilLiveList(page);
  expect((await checkCards(page, baseURL!, games)).failures).toEqual([
    'Plain cover: cached art not shown before the live list arrived',
    'Plain logo: cached art not shown before the live list arrived',
  ]);
});

// #3511: on a slow runner the reload used up a release clock started before it, so the check looked at no cached card
// and passed. Here the revisit's session answers 8 s late, after that old clock, before any card can draw. The old page
// also asks for the games once more as it goes away, like a retry that comes due just then (#3652).
test('still looks at the cached cards when the reload is slow', async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  const games = await openCards(page, baseURL!);
  await holdPlainArtUntilLiveList(page);
  await page.addInitScript(() => addEventListener('beforeunload', () => void fetch('/api/v1/games')));
  let visits = 0;
  page.on('framenavigated', (frame) => frame === page.mainFrame() && visits++);
  await page.route('**/auth/get-session', async (route) => {
    if (visits > 1) await new Promise((done) => setTimeout(done, 8_000));
    await route.fallback().catch(() => undefined);
  });
  expect((await checkCards(page, baseURL!, games)).failures).toEqual([
    'Plain cover: cached art not shown before the live list arrived',
    'Plain logo: cached art not shown before the live list arrived',
  ]);
});

// #3511: a run that cannot look at any cached card before the live list is released says so; it never passes.
test('reports inconclusive when no cached card is on screen before the live list', async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  const games = await openCards(page, baseURL!);
  // On the revisit every card stays hidden until the live games list arrives.
  await page.addInitScript(() => {
    const visits = Number(sessionStorage.getItem('cards-check-visits') ?? '0') + 1;
    sessionStorage.setItem('cards-check-visits', String(visits));
    if (visits < 2) return;
    // A document sheet: the init script runs before the page has an element to hold a <style>.
    const hide = new CSSStyleSheet();
    hide.replaceSync('[data-game-id] { display: none !important; }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, hide];
    const fetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const response = await fetch(...args);
      if (new URL(response.url).pathname === '/api/v1/games')
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== hide);
      return response;
    };
  });
  expect((await checkCards(page, baseURL!, games)).failures).toEqual([
    'inconclusive: no cached card was on screen 7 s after the games request',
  ]);
});
