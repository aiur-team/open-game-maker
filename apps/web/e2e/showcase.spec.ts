import { expect, test } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

test('renders prototype showcase art and opens a detail sheet', async ({ page }) => {
  test.setTimeout(90_000);
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.goto('/all?test');
  const logo = page.getByRole('link', { name: 'Open Game Maker' }).locator('img');
  await expect(logo).toHaveAttribute('src', '/brand/gm.webp');
  await expect.poll(() => logo.evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  for (const asset of ['goblin-fight.webp', 'town.png', 'splats/splat00.png']) {
    const dimensions = await page.evaluate(async (name) => {
      const image = new Image();
      image.src = `/proto/art/${name}`;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    }, asset);
    expect(dimensions[0]).toBeGreaterThan(1);
    expect(dimensions[1]).toBeGreaterThan(1);
  }
  const tile = page.getByRole('button', { name: /^Goblin Cellar:/ });
  await tile.scrollIntoViewIfNeeded();
  await expect(tile.locator('img')).toBeVisible();
  await tile.click();
  await expect(page.getByRole('heading', { name: 'Goblin Cellar' })).toBeVisible();
  const media = page.locator('.game-cell-spotlight:not(.game-cell-exiting) .games-spotlight-media');
  await expect(media.locator('img')).toBeVisible();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/g/g_2' && url.searchParams.get('mode') === 'play');
});
