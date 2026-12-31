import { expect, test, type Page } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

const gamesEndpoint = '**/api/v1/games';
const fixtureTile = '[data-game-id="g_2"] .game-tile';

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
  // The preview serves static files. API requests must use the fixtures registered below.
  await page.route('**/*', (route) => {
    const { hostname, pathname } = new URL(route.request().url());
    const isLocal = hostname === '127.0.0.1' || hostname === 'localhost';
    const usesProxy = pathname.startsWith('/api/') || pathname.startsWith('/auth/') || pathname.startsWith('/blobs/');
    return isLocal && !usesProxy ? route.continue() : route.abort();
  });
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
});

async function openGames(page: Page, path: string) {
  const [response] = await Promise.all([
    page.waitForResponse(gamesEndpoint),
    page.goto(path, { waitUntil: 'domcontentloaded' }),
  ]);
  expect(response.ok(), 'the mocked games list should load').toBe(true);
  await expect(page.locator(fixtureTile)).toBeVisible({ timeout: 30_000 });
}

test('resumes three games-list glows after closing a spotlight, restoring motion, and reloading', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    history.replaceState({ usr: { spotlightDismissed: true }, key: 'grid', idx: 0 }, '');
    let seed = 2949;
    Math.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  });
  await openGames(page, '/all?test');

  const backdrop = page.locator('.games-backdrop');
  const layers = backdrop.locator('span');
  await expect(layers).toHaveCount(3);
  await expect(backdrop).toHaveAttribute('data-paused', 'false');
  await expect(page.locator('.studio-backdrop')).toBeHidden();
  await expect
    .poll(() => layers.evaluateAll((nodes) => nodes.every((node) => node.getAnimations()[0]?.playState === 'running')))
    .toBe(true);
  for (const theme of ['dark', 'light', 'prism']) {
    await page.locator('html').evaluate((element, value) => element.setAttribute('data-ogm-theme', value), theme);
    const colors = await layers.evaluateAll((nodes) =>
      nodes.map((node) => {
        const colors = [...getComputedStyle(node).backgroundImage.matchAll(/rgba?\(([^)]+)\)/g)].map((match) =>
          match[1]!.split(',').slice(0, 3).join(','),
        );
        return colors.length >= 2 && colors[0] === colors[1] ? colors[0] : null;
      }),
    );
    expect(colors.every(Boolean), `${theme} must use one color per glow`).toBe(true);
    expect(new Set(colors).size, `${theme} must use three distinct glows`).toBe(3);
  }
  await page.locator('html').evaluate((element) => element.removeAttribute('data-ogm-theme'));
  const moves = await layers.evaluateAll((nodes) =>
    nodes.every((node) => {
      const animation = node.getAnimations()[0]!;
      animation.pause();
      animation.currentTime = 0;
      const initial = getComputedStyle(node).transform;
      animation.currentTime = 40_000;
      const later = getComputedStyle(node).transform;
      animation.play();
      return initial !== later;
    }),
  );
  expect(moves).toBe(true);

  await page.locator(fixtureTile).click();
  const closeGame = page.getByRole('button', { name: 'Close game' });
  await expect(closeGame).toBeVisible();
  await expect(backdrop).toHaveAttribute('data-paused', 'true');
  await expect
    .poll(() => layers.evaluateAll((nodes) => nodes.every((node) => node.getAnimations()[0]?.playState === 'paused')))
    .toBe(true);

  await closeGame.click();
  await expect(backdrop).toHaveAttribute('data-paused', 'false');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(backdrop).toHaveAttribute('data-paused', 'true');
  await expect
    .poll(() => layers.evaluateAll((nodes) => nodes.every((node) => node.getAnimations()[0]?.playState === 'paused')))
    .toBe(true);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(backdrop).toHaveAttribute('data-paused', 'false');

  await openGames(page, '/all?test&spotlight=missing');
  await expect(closeGame).toBeHidden();
  await expect(backdrop).toHaveAttribute('data-paused', 'false');
  // The play states change together with data-paused, so one read is enough and needs no time limit of its own.
  const playStates = await layers.evaluateAll((nodes) => nodes.map((node) => node.getAnimations()[0]?.playState));
  expect(playStates).toEqual(['running', 'running', 'running']);
  await page.getByRole('button', { name: 'New game', exact: true }).click();
  await expect(page).toHaveURL(/\/new\?step=genre$/);
  // New Game paints the Ng* boards' own glows in place of the studio backdrop.
  await expect(page.locator('.new-game-screen > .canvas-glow-backdrop')).toBeVisible();
  await expect(backdrop).toHaveCount(0);
});

test('keeps the loading indicator above the backdrop with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { promise: pendingGames, resolve: releaseGames } = Promise.withResolvers<void>();
  await page.route(gamesEndpoint, async (route) => {
    await pendingGames;
    await route.fallback();
  });
  const loading = page.getByRole('progressbar', { name: 'Loading' });
  try {
    await Promise.all([
      page.waitForRequest(gamesEndpoint),
      page.goto('/all?test&spotlight=missing', { waitUntil: 'domcontentloaded' }),
    ]);
    await expect(loading).toBeVisible();
    const isOnTop = await loading.evaluate((element) => {
      const backdrop = document.querySelector<HTMLElement>('.games-backdrop')!;
      backdrop.style.pointerEvents = 'auto';
      const box = element.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      backdrop.style.removeProperty('pointer-events');
      return hit === element || element.contains(hit);
    });
    expect(isOnTop).toBe(true);
  } finally {
    releaseGames();
  }
  await expect(page.locator(fixtureTile)).toBeVisible();
  await expect(loading).toBeHidden();
});

test('holds the same paused frame while the editor opens', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => history.replaceState({ usr: { spotlightDismissed: true }, key: 'grid', idx: 0 }, ''));
  let releaseGame!: () => void;
  const pendingGame = new Promise<void>((resolve) => {
    releaseGame = resolve;
  });
  await page.route('**/api/v1/games/g_2', async (route) => {
    await pendingGame;
    await route.abort();
  });
  try {
    await openGames(page, '/all?test');
    await page.locator(fixtureTile).click();
    const backdrop = page.locator('.games-backdrop');
    await expect(backdrop).toHaveAttribute('data-paused', 'true');
    const frames = () =>
      backdrop.locator('span').evaluateAll((nodes) =>
        nodes.map((node) => {
          const style = getComputedStyle(node);
          return { transform: style.transform, filter: style.filter };
        }),
      );
    // A pause takes effect on the next frame. Until then the glows still move.
    await backdrop.locator('span').evaluateAll(async (nodes) => {
      await Promise.all(nodes.map((node) => node.getAnimations()[0]!.ready));
    });
    const before = await frames();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(page.getByText('Loading editor')).toBeAttached();
    await expect(backdrop).toHaveAttribute('data-paused', 'true');
    expect(await frames()).toEqual(before);
  } finally {
    releaseGame();
  }
});

// The Executor chat's bar leaves with the press, because the editor has a message box of its own. Its room took 66px of
// the open game's panel on a computer, which then jumped in the list that is held still.
test('the list stands still while the editor opens for someone who also has the Executor chat', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/v1/me/executor/thread', (route) => route.fulfill({ json: {} }));
  await page.route('**/api/v1/me/executor/thread/messages?*', (route) =>
    route.fulfill({ json: { messages: [], queued: [], next_after: 0 } }),
  );
  let releaseGame!: () => void;
  const pendingGame = new Promise<void>((resolve) => {
    releaseGame = resolve;
  });
  await page.route('**/api/v1/games/g_2', async (route) => {
    await pendingGame;
    await route.abort();
  });
  try {
    await openGames(page, '/all?test&spotlight=g_2');
    const bar = page.locator('.executor-chat-bar');
    await expect(bar).toBeVisible();
    const edit = page.getByRole('button', { name: 'Edit', exact: true });
    // A trial click scrolls the button into view, so the real one moves nothing by itself.
    await edit.click({ trial: true });
    const places = () =>
      page.evaluate(() => ({
        page: document.documentElement.scrollHeight,
        parts: [...document.querySelectorAll('.games-grid, .game-cell-spotlight, .games-spotlight-copy')].map((part) =>
          part.getBoundingClientRect().toJSON(),
        ),
      }));
    const before = await places();
    expect(before.parts).toHaveLength(3);
    await edit.click();
    await expect(page.getByText('Loading editor')).toBeAttached();
    await expect(bar).toHaveCount(0);
    expect(await places()).toEqual(before);
  } finally {
    releaseGame();
  }
});
