import { expect, test } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

test.setTimeout(90_000);

// The approved list (#1639) shows the cover, blurred and still, only behind the landscape panel.
test('shows the selected cover as still ambient art behind the landscape panel only', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({
      json: {
        games: [
          {
            id: 'g_1',
            title: 'Midnight Crumbs',
            ownerId: 'u_1',
            repo: null,
            coverUrl: 'https://example.test/cover.png',
            createdAt: '2026-11-01T05:00:00Z',
          },
        ],
      },
    }),
  );
  await page.goto('/all?test', { waitUntil: 'domcontentloaded' });
  await page.locator('[data-game-id="g_1"] .game-tile').evaluate((element: HTMLElement) => element.click());
  const ambient = page.locator('[data-game-id="g_1"] .showcase-ambient');
  await expect(ambient).toBeVisible();
  await expect(ambient.locator('img')).toHaveAttribute('src', 'https://example.test/cover.png');
  await expect(ambient).toHaveCSS('filter', 'blur(18px) saturate(1.3)');
  await expect(ambient).toHaveCSS('opacity', '0.22');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(ambient).toHaveCSS('animation-name', 'none');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(ambient).toBeHidden();
  await page.getByRole('button', { name: 'Close game' }).click();
  await expect(ambient).toHaveCount(0, { timeout: 10_000 });
});

test('keeps the cover moving through selection and browser Back', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    const original = Element.prototype.animate;
    Element.prototype.animate = function (...args: Parameters<Element['animate']>) {
      if (this.classList.contains('game-cover-host')) {
        const state = window as Window & { coverGlides?: number };
        state.coverGlides = (state.coverGlides ?? 0) + 1;
      }
      const animation = original.apply(this, args);
      if (this.classList.contains('game-cover-host') || this.hasAttribute('data-game-id')) {
        animation.pause();
        animation.currentTime = 0;
      }
      return animation;
    };
  });
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/v1/me/commands', (route) => route.fulfill({ json: { commands: [] } }));
  // A dismissed entry keeps any game from opening by itself: this is an opening from the grid, not a switch.
  await page.addInitScript(() => history.replaceState({ usr: { spotlightDismissed: true }, key: 'grid', idx: 0 }, ''));
  await page.goto('/all?test', { waitUntil: 'domcontentloaded' });
  const tile = page.locator('[data-game-id="g_2"] .game-tile');
  await expect(tile).toBeVisible();
  const cover = page.locator('[data-game-id="g_2"] .game-cover-host [data-parallax-art]');
  const rect = (open = false) =>
    cover.evaluate((element, open) => {
      const r = element.getBoundingClientRect();
      // A landscape panel is fixed (#1639), so its cover keeps its place on screen while the page scrolls.
      const panel = element.closest('.game-cell-spotlight');
      const fixed = panel !== null && getComputedStyle(panel).position === 'fixed';
      const [sx, sy] = fixed ? [0, 0] : [window.scrollX, window.scrollY];
      const geometry = { x: r.x + sx, y: r.y + sy, width: r.width, height: r.height };
      if (open) element.closest('button')!.click();
      return geometry;
    }, open);
  // Sample and open in the same frame so a pending scroll transform can't change the starting geometry.
  const before = await rect(true);
  await expect(page).toHaveURL(/spotlight=g_2/);
  await expect(page.getByRole('button', { name: 'Close game' })).toBeVisible();
  // A portrait cover keeps its size and place in its cell (#1639), so only a landscape opening needs a glide.
  if (testInfo.project.name === 'desktop')
    await expect
      .poll(() => page.evaluate(() => (window as Window & { coverGlides?: number }).coverGlides ?? 0))
      .toBeGreaterThan(0);
  // The page scroll is tested separately; stop it here so this check isolates cover continuity.
  await page.evaluate(() => window.scrollTo({ top: window.scrollY, behavior: 'instant' }));
  const opening = await rect();
  const expanded = await page.locator('[data-game-id="g_2"]').boundingBox();
  expect(expanded).not.toBeNull();
  for (const key of ['x', 'y', 'width', 'height'] as const)
    expect(Math.abs(opening[key] - before[key])).toBeLessThan(3);
  // Hold the 300 ms exit layer long enough to inspect its geometry on slow browser runners.
  await page.evaluate(() => {
    const original = window.setTimeout.bind(window);
    window.setTimeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) =>
      original(callback, delay === 300 ? 10_000 : delay, ...args)) as typeof window.setTimeout;
  });
  const beforeBack = await rect();
  await page.goBack();
  await expect(tile).toBeVisible();
  const closing = await rect();
  const exiting = await page.locator('[data-game-id="g_2"] .game-cell-exiting').boundingBox();
  expect(exiting).not.toBeNull();
  expect(Math.abs(exiting!.width - expanded!.width)).toBeLessThan(3);
  expect(Math.abs(exiting!.height - expanded!.height)).toBeLessThan(3);
  for (const key of ['x', 'y', 'width', 'height'] as const)
    expect(Math.abs(closing[key] - beforeBack[key]), JSON.stringify({ key, closing, beforeBack })).toBeLessThan(3);
});

test('keeps the old art over the next panel while switching games in landscape', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/v1/me/commands', (route) => route.fulfill({ json: { commands: [] } }));
  await page.goto('/all?test', { waitUntil: 'domcontentloaded' });
  await page.locator('[data-game-id="g_1"] .game-tile').evaluate((element: HTMLElement) => element.click());
  await expect(page).toHaveURL(/spotlight=g_1/);
  // Hold the 300 ms exit layer long enough to inspect it on slow browser runners.
  await page.evaluate(() => {
    const original = window.setTimeout.bind(window);
    window.setTimeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) =>
      original(callback, delay === 300 ? 60_000 : delay, ...args)) as typeof window.setTimeout;
  });
  await page.locator('[data-game-id="g_2"] .game-tile').evaluate((element: HTMLElement) => element.click());
  const outgoing = page.locator('[data-game-id="g_1"] .game-cell-exiting');
  const incoming = page.locator('[data-game-id="g_2"] .game-cell-spotlight');
  await expect(outgoing.locator('[data-cover-still] > *').first()).toBeAttached();
  const depth = (element: Element) => Number(getComputedStyle(element).zIndex);
  expect(await outgoing.evaluate(depth)).toBeGreaterThan(await incoming.evaluate(depth));
  expect(await outgoing.boundingBox()).toEqual(await incoming.boundingBox());
});

test('hides the old tile when reduced motion is enabled', async ({ page }) => {
  // In portrait the opened game replaces its tile; landscape keeps the tile as the rail tab.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/v1/me/commands', (route) => route.fulfill({ json: { commands: [] } }));
  await page.goto('/all?test', { waitUntil: 'domcontentloaded' });
  await page.locator('[data-game-id="g_2"] .game-tile').click();
  await expect(page).toHaveURL(/spotlight=g_2/);
  await expect(page.getByRole('button', { name: 'Close game' })).toBeVisible();
  await expect(page.locator('[data-game-id="g_2"]')).toHaveClass(/is-selected/);
  await expect(page.locator('[data-game-id="g_2"] .game-cell-tile')).toHaveCSS('opacity', '0');
});

test('hides the outgoing tile immediately during phone expansion', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    const original = Element.prototype.animate;
    Element.prototype.animate = function (...args: Parameters<Element['animate']>) {
      const animation = original.apply(this, args);
      if (this.hasAttribute('data-game-id') && this.classList.contains('is-selected')) {
        animation.pause();
        animation.currentTime = 0;
        Element.prototype.animate = original;
      }
      return animation;
    };
  });
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.goto('/all?test', { waitUntil: 'domcontentloaded' });
  const tile = page.locator('[data-game-id="g_2"] .game-tile');
  await expect(tile).toBeVisible();
  const closed = await tile.boundingBox();
  await tile.evaluate((element: HTMLElement) => element.click());
  const outgoing = page.locator('[data-game-id="g_2"] .game-cell-tile');
  await expect(outgoing).toHaveCSS('animation-name', 'none');
  await expect(outgoing).toHaveCSS('opacity', '0');
  const cell = page.locator('[data-game-id="g_2"]');
  await expect(cell).toHaveClass(/is-selected/);
  const opening = await cell.boundingBox();
  // The opened unit is capped so the next cover peeks (#1639), so it grows by its details, not to twice a tile.
  expect(opening!.height).toBeGreaterThan(closed!.height * 1.5);
  await cell.evaluate((element) => element.getAnimations().forEach((animation) => animation.cancel()));
  const heading = page.getByRole('heading', { name: 'Goblin Cellar' });
  await expect(heading).toBeVisible();
  const settled = await cell.boundingBox();
  const title = await heading.boundingBox();
  await page.goto('/all?test&spotlight=g_2', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Goblin Cellar' })).toBeVisible();
  const direct = await page.locator('[data-game-id="g_2"]').boundingBox();
  const directTitle = await page.getByRole('heading', { name: 'Goblin Cellar' }).boundingBox();
  expect(settled).not.toBeNull();
  expect(direct).not.toBeNull();
  expect(title).not.toBeNull();
  expect(directTitle).not.toBeNull();
  expect(Math.abs(settled!.height - direct!.height)).toBeLessThan(2);
  expect(Math.abs(title!.height - directTitle!.height)).toBeLessThan(2);
});
