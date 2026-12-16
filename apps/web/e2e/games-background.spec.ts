import { expect, test } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

test.use({ serviceWorkers: 'block' });

test('moves three glows only while the games list is visible and motion is allowed', async ({ page }) => {
  await page.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === '127.0.0.1' || host === 'localhost' ? route.continue() : route.abort();
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    history.replaceState({ usr: { spotlightDismissed: true }, key: 'grid', idx: 0 }, '');
    let seed = 2949;
    Math.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  });
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.goto('/all?test', { waitUntil: 'domcontentloaded' });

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

  await page.locator('[data-game-id="g_2"] .game-tile').click();
  await expect(page.getByRole('button', { name: 'Close game' })).toBeVisible();
  await expect(backdrop).toHaveAttribute('data-paused', 'true');
  await expect
    .poll(() => layers.evaluateAll((nodes) => nodes.every((node) => node.getAnimations()[0]?.playState === 'paused')))
    .toBe(true);

  await page.getByRole('button', { name: 'Close game' }).click();
  await expect(backdrop).toHaveAttribute('data-paused', 'false');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(backdrop).toHaveAttribute('data-paused', 'true');
  await expect
    .poll(() => layers.evaluateAll((nodes) => nodes.every((node) => node.getAnimations()[0]?.playState === 'paused')))
    .toBe(true);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(backdrop).toHaveAttribute('data-paused', 'false');

  await page.goto('/all?test&spotlight=missing', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.games-screen')).toBeVisible();
  await expect(backdrop).toHaveAttribute('data-paused', 'false');
  await page.goto('/new?test', { waitUntil: 'domcontentloaded' });
  await expect(backdrop).toHaveCount(0);
  await expect(page.locator('.studio-backdrop')).toBeVisible();
});

test('keeps the loading indicator above the backdrop with reduced motion', async ({ page }) => {
  await page.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === '127.0.0.1' || host === 'localhost' ? route.continue() : route.abort();
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  let releaseGames!: () => void;
  const pendingGames = new Promise<void>((resolve) => {
    releaseGames = resolve;
  });
  await page.route('**/api/v1/games', async (route) => {
    await pendingGames;
    await route.fulfill({ json: { games: [] } });
  });
  try {
    await page.goto('/all?test', { waitUntil: 'domcontentloaded' });
    const loading = page.getByRole('progressbar', { name: 'Loading' });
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
});

test('holds the same paused frame while the editor opens', async ({ page }) => {
  await page.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === '127.0.0.1' || host === 'localhost' ? route.continue() : route.abort();
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => history.replaceState({ usr: { spotlightDismissed: true }, key: 'grid', idx: 0 }, ''));
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  let releaseGame!: () => void;
  const pendingGame = new Promise<void>((resolve) => {
    releaseGame = resolve;
  });
  await page.route('**/api/v1/games/g_2', async (route) => {
    await pendingGame;
    await route.abort();
  });
  try {
    await page.goto('/all?test', { waitUntil: 'domcontentloaded' });
    await page.locator('[data-game-id="g_2"] .game-tile').click();
    const backdrop = page.locator('.games-backdrop');
    await expect(backdrop).toHaveAttribute('data-paused', 'true');
    const frames = () =>
      backdrop.locator('span').evaluateAll((nodes) =>
        nodes.map((node) => {
          const style = getComputedStyle(node);
          return { transform: style.transform, filter: style.filter };
        }),
      );
    const before = await frames();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(page.getByText('Loading editor')).toBeAttached();
    await expect(backdrop).toHaveAttribute('data-paused', 'true');
    expect(await frames()).toEqual(before);
  } finally {
    releaseGame();
  }
});
