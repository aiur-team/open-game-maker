import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

test('keeps logos centered while badges overlay them', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'sets each viewport explicitly');
  test.setTimeout(180_000);
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
    games: Array<Record<string, unknown>>;
  };
  fixture.games.push({ ...fixture.games[1], id: 'g_4', title: 'Fourth' });
  fixture.games.push({ ...fixture.games[1], id: 'g_5', title: 'Fifth' });
  fixture.games[4]!.releaseState = 'coming_soon';
  for (const game of fixture.games) {
    game.logoUrl = 'https://example.test/cover.png';
    game.choices = { genre: ['adventure', 'rpg'], vibe: ['cozy'] };
    game.demo = true;
  }
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games: fixture.games } }));
  await page.goto('/all?test', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.game-tile .game-logo').first()).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.game-building-chip')).toHaveCount(0);
  await expect(page.locator('.game-new-badge').first()).toBeVisible();
  await expect(page.getByText('Coming soon').first()).toBeVisible();
  await expect(page.locator('.game-demo-pill').first()).toBeVisible();
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 1180, height: 820 },
  ]) {
    await page.setViewportSize(viewport);
    const close = page.getByRole('button', { name: 'Close game' });
    if (await close.isVisible()) await close.click();
    await expect.poll(async () => page.locator('.game-tile .game-logo').count()).toBe(5);
    if (viewport.width === 844) {
      await page.locator('.game-tile').last().click();
      await expect(close).toBeVisible();
    }
    await expect
      .poll(
        async () =>
          page.locator('.game-tile, .games-spotlight-media').evaluateAll((tiles) => {
            const failures: string[] = [];
            // On a phone held sideways the opened game fills the screen and the other cards are not drawn.
            const visible = tiles.filter((item) => item.checkVisibility() && item.querySelector('.game-logo'));
            if (visible.length === 0) failures.push('no visible logo was checked');
            for (const tile of visible) {
              const logo = tile.querySelector('.game-logo')!;
              const cover = tile.querySelector('.game-cover')!.getBoundingClientRect();
              const rect = logo.getBoundingClientRect();
              if (
                rect.width <= 0 ||
                rect.height <= 0 ||
                rect.left < cover.left ||
                rect.right > cover.right ||
                rect.top < cover.top ||
                rect.bottom > cover.bottom
              )
                failures.push('logo outside card or empty');
              for (const control of tile.querySelectorAll<HTMLElement>(
                '.game-new-badge, .game-building-chip, .game-demo-pill',
              )) {
                if (Number(getComputedStyle(control).zIndex) <= Number(getComputedStyle(logo).zIndex))
                  failures.push(`badge is behind logo: ${control.className}`);
                const parent = control.parentNode!;
                const next = control.nextSibling;
                parent.removeChild(control);
                const without = logo.getBoundingClientRect();
                if (
                  without.x !== rect.x ||
                  without.y !== rect.y ||
                  without.width !== rect.width ||
                  without.height !== rect.height
                )
                  failures.push(`badge shifts logo: ${control.className}`);
                parent.insertBefore(control, next);
              }
              if (getComputedStyle(logo).objectFit !== 'contain') failures.push('logo does not preserve aspect ratio');
            }
            return failures;
          }),
        { message: JSON.stringify(viewport), timeout: 15_000 },
      )
      .toEqual([]);
  }
});
