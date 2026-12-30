import { expect, test, type Locator } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installVersioningRoutes } from './fixtures/versioning-routes';

test.use({ serviceWorkers: 'block' });

test('shows derived versions and disables creation at five active versions', async ({ page }) => {
  const api = await installVersioningRoutes(page);
  await installAuthRoutes(page, { signedIn: true });
  await page.goto('/g/game/versions?open=main');

  const others = page.getByRole('list', { name: 'Other versions' });
  await others.getByRole('button', { name: /^Other versions/ }).click();
  const ae3 = others.getByRole('button', { name: /^ae3/ });
  await expect(ae3).toBeFocused();
  await expect(others.getByRole('button', { name: /^quiet/ })).toBeVisible();
  await ae3.click();
  await expect(others.getByText('0.3.0 · tested')).toBeVisible();
  await expect(others.getByRole('link', { name: 'Play ae3' })).toHaveAttribute('href', '/g/game?v=ae3&mode=play');
  await expect(others.getByRole('button', { name: 'New version from here' })).toBeEnabled();
  await expectTarget(others.getByRole('button', { name: 'Archive ae3' }), 44);
  await expect(page.getByRole('button', { name: 'New version', exact: true })).toBeEnabled();

  api.useFiveActiveVersions();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: 'New version', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('publishes edited preview text from main', async ({ page }) => {
  const api = await installVersioningRoutes(page);
  await installAuthRoutes(page, { signedIn: true });
  await page.goto('/g/game/releases?v=main');

  await expect(page).toHaveURL(/\/g\/game\/versions\?v=main&open=main$/);
  const publish = page.getByRole('button', { name: 'Publish', exact: true });
  await expectTarget(publish, 44);
  await publish.click();
  await expect(page.getByRole('heading', { name: 'Publish v2.2.0' })).toBeVisible();
  const changelog = page.getByRole('textbox', { name: 'What changed' });
  await expect(changelog).toHaveValue('Door puzzles\n\nA locked cellar door');
  await changelog.fill('A sharper release note');
  await publish.click();
  await expect
    .poll(() => api.publishes)
    .toEqual([{ buildId: 'build_main', changelog: { summary: 'A sharper release note', items: [] } }]);

  await expect(page.getByRole('heading', { name: 'Versions' })).toBeVisible();
  await expect(page).toHaveURL(/\/g\/game\/versions\?v=main$/);
});

test('previews affected saves before rollback', async ({ page }) => {
  const api = await installVersioningRoutes(page);
  await installAuthRoutes(page, { signedIn: true });
  await page.goto('/g/game/releases?action=rollback');

  await page.getByRole('button', { name: 'Roll back to v2.0.0' }).click();
  await expect(page.getByText('3 saves stop loading until you publish again.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Back to v2.0.0' })).toBeVisible();
  await page.getByRole('button', { name: 'Roll back', exact: true }).click();
  await expect.poll(() => api.rollbacks).toEqual([{ releaseId: 'release_200' }]);
  await expect(page.getByRole('heading', { name: 'Versions' })).toBeVisible();
});

test('resolves the AE3 conflict, builds it, and lands with one target lease', async ({ page }) => {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.hostname === '127.0.0.1' || url.hostname === 'localhost' ? route.fallback() : route.abort();
  });
  const api = await installVersioningRoutes(page);
  await installAuthRoutes(page, { signedIn: true });
  await page.goto('/g/game/merge/plan_ae3?target=main');

  await expect(page.getByRole('heading', { name: 'Merge ae3' })).toBeVisible();
  const merge = page.getByRole('button', { name: 'Merge', exact: true });
  const sides = page.getByRole('group', { name: 'Locked' });
  const theirs = sides.getByRole('button', { name: /Main$/ });
  await expect(sides.getByRole('button', { name: /Ae3$/ })).toContainText('false');
  await expect(theirs).toContainText('true');
  await expect(page.getByRole('button', { name: 'Both' })).toHaveCount(0);
  await expect(merge).toHaveAttribute('aria-disabled', 'true');
  await expectTarget(merge, 44);
  await expectTarget(page.getByRole('button', { name: 'Abandon' }), 44);
  await page.getByRole('button', { name: 'Keep all of Main' }).click();
  await expect.poll(() => api.resolveAll).toEqual([{ resolution: 'theirs' }]);
  await expect(theirs).toHaveAttribute('aria-pressed', 'true');
  await expect(merge).not.toHaveAttribute('aria-disabled');
  await merge.click();
  await expect(page.getByRole('heading', { name: 'Versions' })).toBeVisible();

  expect(api.leases).toHaveLength(2);
  expect(api.leases[0]).toMatchObject({ method: 'POST', body: { sessionId: expect.any(String) } });
  const sessionId = api.leases[0]!.body.sessionId;
  expect(api.lands).toEqual([{ sessionId, token: 8 }]);
  expect(api.leases[1]).toEqual({ method: 'DELETE', body: { sessionId, token: 8 } });
});

async function expectTarget(locator: Locator, minimum: number): Promise<void> {
  /* Rounded: the end of the window's opening leaves a button a millionth of a pixel short. */
  const box = (await locator.boundingBox())!;
  expect(Math.round(box.width)).toBeGreaterThanOrEqual(minimum);
  expect(Math.round(box.height)).toBeGreaterThanOrEqual(minimum);
}

for (const viewport of [{ width: 390, height: 844 }]) {
  test(`wraps publish check hashes at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await installVersioningRoutes(page);
    await installAuthRoutes(page, { signedIn: true });
    await page.route('**/api/v1/games/game/publish-checks', (route) =>
      route.fulfill({
        json: {
          records: [
            {
              id: 'check',
              gitSha: 'a'.repeat(40),
              artifactSha256: 'b'.repeat(64),
              testArtifactSha256: 'c'.repeat(64),
              buildId: 'build_main',
              surface: 'game',
              sizes: [],
              checks: [],
              result: 'passed',
              publishResult: 'published',
              createdAt: '2026-11-01T00:00:00.000Z',
            },
          ],
        },
      }),
    );
    await page.goto('/g/game/releases?v=ae3', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Publish checks' }).click();
    const checks = page.getByRole('region', { name: /^Publish check / });
    await expect(checks).toContainText('b'.repeat(64));
    const overflow = await checks.evaluate((element) => element.scrollWidth > element.clientWidth);
    expect(overflow).toBe(false);
    const box = (await checks.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  });
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
]) {
  test(`keeps the game Assets header clear of navigation and the browser at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await installVersioningRoutes(page);
    await installAuthRoutes(page, { signedIn: true });
    await page.route('**/api/v1/games/game/assets/allowlist', (route) => route.fulfill({ json: { assets: [] } }));
    await page.route('**/api/catalog/style-families', (route) => route.fulfill({ json: [] }));
    await page.route('**/api/catalog/browser', (route) =>
      route.fulfill({ json: { trail: [], categories: [], packs: {}, assets: [], nextCursor: null } }),
    );
    await page.goto('/g/game/assets', { waitUntil: 'domcontentloaded' });
    const header = page.locator('.allowlist-head');
    const back = header.getByRole('button', { name: 'Back' });
    const heading = header.getByRole('heading', { name: 'Allowed assets' });
    const scope = header.getByRole('button', { name: 'Asset scope' });
    const assetScope = page.getByRole('group', { name: 'Which assets' });
    const ordered = [back, heading, scope];

    await expect(page.locator('.studio-logo')).toBeHidden();
    await expect(page.locator('.studio-menu-control')).toBeHidden();
    for (const element of [...ordered, assetScope]) await expect(element).toBeVisible();

    const headerBoxes = await Promise.all(ordered.map(async (element) => (await element.boundingBox())!));
    for (let index = 1; index < headerBoxes.length; index++) {
      const previous = headerBoxes[index - 1]!;
      expect(headerBoxes[index]!.x).toBeGreaterThanOrEqual(previous.x + previous.width);
    }
    const lowestHeaderEdge = Math.max(...headerBoxes.map((box) => box.y + box.height));
    expect((await assetScope.boundingBox())!.y).toBeGreaterThanOrEqual(lowestHeaderEdge);
    expect(await page.locator('.allowlist-screen').boundingBox()).toMatchObject({ x: 0, y: 0, ...viewport });
  });
}
