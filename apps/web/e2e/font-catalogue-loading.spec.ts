import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installNewRoutes } from './fixtures/new-routes';

test('loads font previews as their tiles enter view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.hostname === '127.0.0.1' ? route.continue() : route.abort();
  });
  await page.route('**/api/**', (route) => route.fulfill({ status: 404, json: {} }));
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  const requested = new Set<string>();
  const pages = new Set<number>();
  await page.route('**/api/catalog/assets/*/media/source', (route) => {
    requested.add(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 404 });
  });
  await page.route('**/api/catalog/assets?kind=font&*', (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('cursor') ?? 0);
    pages.add(offset);
    const assets = Array.from({ length: 100 }, (_, index) => {
      const number = String(offset + index).padStart(4, '0');
      const id = `font-${number}`;
      return {
        id,
        title: `Font ${number}`,
        pack: { id: 'fixture', title: 'Fixture' },
        license: 'OFL-1.1',
        rights: { uses: ['in-game'] },
        font: { family: `{Font ${number}}`, style: 'Regular', weight: 400, categories: ['display'] },
        previews: { source: `/api/catalog/assets/${id}/media/source` },
      };
    });
    return route.fulfill({ json: { assets, nextCursor: offset < 1500 ? String(offset + 100) : null } });
  });
  await page.goto('/new?step=fonts');
  const title = page.getByRole('region', { name: 'Title font' });
  await expect(title.getByRole('button', { name: 'Font 0000', exact: true })).toBeVisible({ timeout: 45_000 });
  await expect.poll(() => requested.has('/api/catalog/assets/font-0000/media/source'), { timeout: 20_000 }).toBe(true);
  await expect.poll(() => pages.size, { timeout: 20_000 }).toBe(16);
  await page.waitForTimeout(1_000);
  expect(requested.size).toBeLessThan(100);
  expect(requested.has('/api/catalog/assets/font-0120/media/source')).toBe(false);
  const titleGrid = title.locator('.new-font-grid');
  expect(await titleGrid.evaluate((grid) => grid.scrollHeight > grid.clientHeight)).toBe(true);
  await page.getByRole('region', { name: 'Game text font' }).scrollIntoViewIfNeeded();
  expect(await title.locator('.new-font-tile').count()).toBeLessThan(100);
  await titleGrid.scrollIntoViewIfNeeded();
  for (let pageNumber = 0; pageNumber < 4; pageNumber++) {
    if (await title.getByRole('button', { name: 'Font 0120', exact: true }).count()) break;
    const prior = await title.locator('.new-font-tile').count();
    await title.locator('[data-font-more]').scrollIntoViewIfNeeded();
    await expect.poll(() => title.locator('.new-font-tile').count(), { timeout: 20_000 }).toBeGreaterThan(prior);
  }
  await title.getByRole('button', { name: 'Font 0120', exact: true }).scrollIntoViewIfNeeded();
  await expect.poll(() => requested.has('/api/catalog/assets/font-0120/media/source'), { timeout: 20_000 }).toBe(true);
});
