import { expect, test, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';

// The map page follows CatMap.dc.html line 18: the zoom group at the right edge, the summary card 24 px above the
// bottom. In the production bundle the board's base `.gf` rule loaded after those positions and put both back into the
// page flow, which only a built app shows (#3945).
const MAP = {
  id: 'maps:town-hall',
  title: 'Town hall',
  kind: 'map',
  pack: { id: 'maps', title: 'Maps' },
  license: 'CC0',
  rights: { uses: ['game'], attribution: null },
  aiGenerated: false,
  usedIn: [],
  previews: { thumb: '/api/catalog/media/map.svg' },
};
const IMAGE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="520" height="600"><rect width="520" height="600" fill="#a33"/></svg>';
const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

test('the map page keeps the zoom group at the right and the card at the bottom', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'The viewport is set here; one browser covers it');
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true });
  await page.route('**/api/catalog/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/catalog/media/map.svg') return route.fulfill({ contentType: 'image/svg+xml', body: IMAGE });
    if (path === `/api/catalog/assets/${encodeURIComponent(MAP.id)}`) return json(route, MAP);
    if (path === '/api/catalog/assets') return json(route, { assets: [MAP], facets: {}, nextCursor: null });
    return json(route, { error: 'not_found' }, 404);
  });
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    if (path === '/me') return json(route, { user: { id: 'u1' }, platformRole: 'none', capability: 'creator' });
    if (path === '/games') return json(route, { games: [] });
    return json(route, {});
  });

  await page.goto(`/all/catalogue/asset/${encodeURIComponent(MAP.id)}`);
  const zoom = page.locator('.ogm-map-controls');
  await expect(zoom).toBeVisible();
  const controls = (await zoom.boundingBox())!;
  const card = (await page.locator('.ogm-map-summary').boundingBox())!;
  expect(controls.x + controls.width).toBeCloseTo(390 - 14, 0);
  expect(controls.width).toBeLessThan(60);
  expect(card.x).toBeCloseTo(14, 0);
  expect(card.width).toBeCloseTo(390 - 28, 0);
  expect(card.y + card.height).toBeCloseTo(844 - 24, 0);
  // The board's inline 72 px header, not the 96 px of its shared `[data-over]` rule.
  expect((await page.locator('.ogm-catalogue-detail-header').boundingBox())!.height).toBeCloseTo(72, 0);
});
