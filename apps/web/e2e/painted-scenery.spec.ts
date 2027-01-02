import { expect, test } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';
import { artifactShot } from './support/artifact-shot';

test.use({ serviceWorkers: 'block' });

/* A game without a build shows its scene. A tap on it does nothing: the message bar asks for the change. */
test('shows a painted scene, and only the message bar asks for a change', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await installAuthRoutes(page, { signedIn: true });
  const api = await installGameApi(page);
  const rule = { fit: 'cover', anchor: [0.5, 0.5] };
  const assets = ['forest', 'clearing', 'tree'].map((id, index) => ({
    id,
    path: `${id}.png`,
    sha256: `hash${index}`,
    url: `/api/v1/games/game/scenery/assets/${index}/hash/${id}.png`,
  }));
  const jobs: unknown[] = [];
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/jobs' && route.request().method() === 'POST') {
      jobs.push(route.request().postDataJSON());
      return route.fulfill({ status: 202, json: { jobId: 'job' } });
    }
    if (path === '/api/v1/games/game/editor/previews') return route.fulfill({ json: { previews: [] } });
    if (path === '/api/v1/games/game/editor/stage') return route.fulfill({ json: { stage: null } });
    if (path === '/api/v1/games/game/branches') return route.fulfill({ json: [] });
    if (path === '/api/v1/games/game/branches/main/design')
      return route.fulfill({ json: { rev: 0, buildId: null, doc: { schemaVersion: 1, globals: {}, entities: {} } } });
    if (path === '/api/v1/games/game/scenery/source')
      return route.fulfill({
        json: {
          scene: {
            version: 1,
            dimension: '2d',
            backdrop: { assetId: 'forest', landscape: rule, portrait: rule },
            items: [
              {
                id: 'tree-1',
                assetId: 'tree',
                position: [200, 250, 0],
                rotation: [0, 0, 0],
                scale: [1, 1, 1],
                layer: 'mid',
              },
            ],
            terrain: [],
            lighting: 'night',
            camera: { position: [0, 0, 1], target: [0, 0, 0], zoom: 1 },
          },
          assets,
        },
      });
    const asset = assets.find((entry) => entry.url === path);
    if (asset) {
      const svg =
        asset.id === 'tree'
          ? '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="100"><rect x="35" y="55" width="10" height="45" fill="#69432c"/><circle cx="40" cy="38" r="35" fill="#225e35"/></svg>'
          : `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="${asset.id === 'forest' ? '#90c878' : '#b8dce4'}"/><path d="M0 270 Q320 180 640 270 V360 H0Z" fill="#507a43"/></svg>`;
      return route.fulfill({ contentType: 'image/svg+xml', body: svg });
    }
    return route.fallback();
  });
  await page.goto('/g/game?mode=edit&test');
  const canvas = page.locator('.game-frame canvas');
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.ev [data-editor-nav]')).toHaveCount(0);
  await artifactShot(page, { path: testInfo.outputPath('painted-scene.png') });
  const { x, y, width, height } = (await canvas.boundingBox())!;
  await page.mouse.click(x + width / 2, y + height / 2);
  await page.waitForTimeout(500);
  expect(jobs).toEqual([]);

  const composer = page.locator('#edit-chat aiur-composer textarea');
  await composer.fill('Move the tree to the left');
  await composer.press('Enter');
  await expect.poll(() => JSON.stringify(jobs)).toContain('Move the tree to the left');
  expect(jobs).toHaveLength(1);
  expect(api.transactions).toHaveLength(0);
});
