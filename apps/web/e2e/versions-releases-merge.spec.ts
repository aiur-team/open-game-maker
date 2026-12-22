import { expect, test, type Locator } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installVersioningRoutes } from './fixtures/versioning-routes';
import { artifactShot } from './support/artifact-shot';

test.use({ serviceWorkers: 'block' });

test('shows derived versions and disables creation at five active versions', async ({ page }, testInfo) => {
  test.slow(); // this case reloads the shell after the cross-origin game frame has connected
  const api = await installVersioningRoutes(page);
  await installAuthRoutes(page, { signedIn: true });
  await page.goto('/g/game/versions?v=main');

  await expect(page.getByRole('article', { name: /version$/ })).toHaveCount(3);
  await expect(page.getByRole('article', { name: 'main version' })).toContainText('2.1.0');
  await expect(page.getByRole('article', { name: 'ae3 version' })).toContainText('0.3.0');
  await expect(page.getByRole('button', { name: 'New version from here' })).toBeEnabled();
  if (testInfo.project.name === 'phone') {
    await expectTarget(page.getByRole('button', { name: 'Switch to main' }), 64);
    const main = page.getByRole('article', { name: 'main version' });
    await expectTarget(main.getByRole('button', { name: 'Play', exact: true }), 64);
  }

  api.useFiveActiveVersions();
  await page.reload({ waitUntil: 'domcontentloaded' });
  const create = page.getByRole('button', { name: 'New version from here' });
  await expect(page.getByText('5 of 5')).toBeVisible({ timeout: 15_000 });
  await expect(create).toBeDisabled();

  if (testInfo.project.name === 'phone') {
    await expectTarget(create, 64);
    await expectTarget(page.getByRole('button', { name: 'Archive ae3' }), 44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

test('publishes edited preview text from main', async ({ page }, testInfo) => {
  const api = await installVersioningRoutes(page);
  await installAuthRoutes(page, { signedIn: true });
  await page.goto('/g/game/releases?v=main');

  const publish = page.getByRole('button', { name: 'Publish' });
  if (testInfo.project.name === 'phone') await expectTarget(publish, 64);
  await publish.click();
  const changelog = page.getByRole('textbox', { name: 'What changed' });
  await expect(changelog).toHaveValue('Door puzzles\n\nA locked cellar door');
  await changelog.fill('A sharper release note');
  await page.getByRole('button', { name: 'Publish 2.2.0' }).click();
  await expect
    .poll(() => api.publishes)
    .toEqual([{ buildId: 'build_main', changelog: { summary: 'A sharper release note', items: [] } }]);

  await expect(page).toHaveURL(/\/g\/game\?v=main$/);
});

test('says in the publish window that new scenes wait, and still fits a phone in landscape', async ({ page }) => {
  await installVersioningRoutes(page);
  await installAuthRoutes(page, { signedIn: true });
  const preview = { version: '2.2.0', changelog: { summary: 'Door puzzles', items: [] }, scenesWaiting: true };
  await page.route('**/api/v1/games/game/publish-preview?*', (route) => route.fulfill({ json: preview }));
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/g/game/releases?v=main');
  await page.getByRole('button', { name: 'Publish' }).click();

  const dialog = page.getByRole('dialog', { name: 'Publish 2.2.0' });
  await expect(dialog.getByText('New scenes reach players with the next build, not this one.')).toBeVisible();
  for (const part of [dialog.getByRole('heading'), dialog.getByRole('button', { name: 'Publish 2.2.0' })])
    await expect(part).toBeInViewport({ ratio: 1 });
});

test('does not offer publishing on a derived version', async ({ page }) => {
  await installVersioningRoutes(page);
  await installAuthRoutes(page, { signedIn: true });
  await page.goto('/g/game/releases?v=ae3');

  await expect(page).toHaveURL(/\/g\/game\/releases\?v=ae3$/);
  await expect(page.getByRole('heading', { name: 'Releases' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Published release' })).toContainText('2.1.0');
  await expect(page.getByText('Loading releases…', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toHaveCount(0);
});

test('previews affected saves before rollback', async ({ page }) => {
  const api = await installVersioningRoutes(page);
  await installAuthRoutes(page, { signedIn: true });
  await page.goto('/g/game/releases?v=main');

  await page.getByRole('button', { name: 'Roll back to 2.0.0' }).click();
  await expect(page.getByText('3 saves will stop loading until you publish again.')).toBeVisible();
  await page.getByRole('button', { name: 'Roll back to 2.0.0' }).last().click();
  await expect.poll(() => api.rollbacks).toEqual([{ releaseId: 'release_200' }]);
});

// Kevin 2026-11-26 (core #1453): the live release and the one before it stay playable; older ones are history only.
test('plays the live and kept releases, older ones are history only', async ({ page }, testInfo) => {
  await installVersioningRoutes(page);
  await installAuthRoutes(page, { signedIn: true });
  await page.goto('/g/game/releases?v=main');

  await expect(page.getByRole('article', { name: '2.1.0 release' })).toContainText('Live');
  const kept = page.getByRole('article', { name: '2.0.0 release' });
  const history = page.getByRole('article', { name: '1.9.0 release' });
  await expect(kept).toContainText('Kept');
  await expect(history).toContainText('History only');
  await expect(history.getByRole('button', { name: /^Play\b/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Roll back to 1.9.0' })).toHaveCount(0);
  const play = kept.getByRole('button', { name: 'Play', exact: true });
  if (testInfo.project.name === 'phone') await expectTarget(play, 44);
  await artifactShot(page, { path: testInfo.outputPath('releases-live.png') });
  await history.scrollIntoViewIfNeeded();
  await artifactShot(page, { path: testInfo.outputPath('releases-history.png') });

  await play.click();
  await expect(page).toHaveURL(/\/g\/game\?build=build_old$/);
});

test('resolves the AE3 conflict, previews, and lands with one target lease', async ({ page }, testInfo) => {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.hostname === '127.0.0.1' || url.hostname === 'localhost' ? route.fallback() : route.abort();
  });
  const api = await installVersioningRoutes(page);
  await installAuthRoutes(page, { signedIn: true });
  await page.goto('/g/game/merge/plan_ae3?target=main');

  await expect(page.getByText('Mine:')).toContainText('true');
  await expect(page.getByText('Theirs:')).toContainText('false');
  await expect(page.getByLabel('Mine')).toBeVisible();
  await expect(page.getByLabel('Theirs')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Both' })).toHaveCount(0);
  if (testInfo.project.name === 'phone') {
    await expectTarget(page.getByRole('button', { name: 'Land' }), 64);
    await expectTarget(page.getByRole('button', { name: 'Abandon' }), 44);
  }
  await page.getByRole('button', { name: 'Keep all of mine' }).click();
  await expect.poll(() => api.resolveAll).toEqual([{ resolution: 'theirs' }]);

  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(page.getByRole('heading', { name: 'Preview ready' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mine', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Land' })).toBeEnabled();
  await page.getByRole('button', { name: 'Land' }).click();
  await expect(page).toHaveURL(/\/g\/game\?v=main$/);

  expect(api.leases).toHaveLength(2);
  expect(api.leases[0]).toMatchObject({ method: 'POST', body: { sessionId: expect.any(String) } });
  const sessionId = api.leases[0]!.body.sessionId;
  expect(api.lands).toEqual([{ sessionId, token: 8 }]);
  expect(api.leases[1]).toEqual({ method: 'DELETE', body: { sessionId, token: 8 } });
});

async function expectTarget(locator: Locator, minimum: number): Promise<void> {
  const box = await locator.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(minimum);
  expect(box?.height).toBeGreaterThanOrEqual(minimum);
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
    await page.goto('/g/game/releases?v=main', { waitUntil: 'domcontentloaded' });
    const checks = page.getByRole('region', { name: 'Publish checks' });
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
    const menu = header.getByRole('button', { name: 'Menu' });
    const assetScope = page.getByRole('group', { name: 'Which assets' });
    const ordered = [back, heading, scope, menu];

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
