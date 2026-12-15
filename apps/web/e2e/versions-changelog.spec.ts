import { expect, test } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { artifactShot } from './support/artifact-shot';
import { installGameApi } from './support/mock-game-api';

const release = (id: string, version: string, seq: number, text: string) => ({
  id,
  version,
  seq,
  buildId: `build_${seq}`,
  gameId: 'game',
  snapshotId: `snapshot_${seq}`,
  gitTag: `v${version}`,
  kind: 'publish',
  publishedBy: 'u1',
  publishedAt: '2026-12-14T12:00:00Z',
  changelog: {
    summary: text,
    items: [
      { kind: 'add', text },
      ...(version === '2.2.0' ? [{ kind: 'change', text: 'Improved torch lighting' }] : []),
    ],
  },
});

for (const viewport of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'landscape', width: 844, height: 390 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'tablet-landscape', width: 1180, height: 820 },
  { name: 'desktop', width: 1280, height: 800 },
])
  test(`shows a major release changelog on ${viewport.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await installAuthRoutes(page, { signedIn: true });
    await installGameApi(page);
    await page.route('**/api/v1/games/game/releases', (route) =>
      route.fulfill({
        json: {
          releases: [
            release('r1', '2.0.0', 1, 'Added the cellar'),
            release('r2', '2.2.0', 2, 'Added forest levels'),
            release('r3', '2.2.1', 3, 'Fixed the forest gate'),
            release('r4', '3.0.0', 4, 'Added the boss arena'),
          ],
        },
      }),
    );
    await page.route('**/api/v1/games/game/branches', (route) =>
      route.fulfill({
        json: {
          branches: [{ id: 'main', name: 'main', status: 'active', version: '3.0.1', latestBuildId: 'build_4' }],
        },
      }),
    );
    await page.route('**/api/v1/games/game/builds', (route) =>
      route.fulfill({ json: { builds: [{ id: 'build_4', branchId: 'main', status: 'tested', artifact: 'present' }] } }),
    );
    await page.route('**/api/v1/games/game', (route) =>
      route.fulfill({
        json: {
          id: 'game',
          ownerId: 'u1',
          title: 'Goblin Cellar',
          canEdit: true,
          canManageRelease: true,
          visibility: 'listed',
          releaseState: 'released',
          repoVisibility: 'private',
        },
      }),
    );
    await page.goto('/g/game?mode=edit');
    await page.getByRole('button', { name: 'Menu' }).click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await menu.getByRole('button', { name: /^Versions/ }).click();
    await menu.getByRole('button', { name: /^v3\.0\.0/ }).click();
    const panel = await menu.locator('.mf-panel').boundingBox();
    expect(panel).not.toBeNull();
    expect(panel!.width).toBeCloseTo(Math.min(viewport.height <= 500 ? 560 : 380, viewport.width - 20), 0);
    expect(panel!.height).toBeCloseTo(Math.min(492, viewport.height - 20), 0);
    expect(panel!.y).toBeCloseTo(Math.max(10, (viewport.height - 492) / 2), 0);
    if (viewport.height <= 500) {
      const visibility = await menu.getByRole('group', { name: 'Who can play' }).boundingBox();
      const versions = await menu.getByRole('list', { name: 'Versions' }).boundingBox();
      expect(versions!.y - (visibility!.y + visibility!.height)).toBeCloseTo(8, 0);
    }
    await artifactShot(page, { path: testInfo.outputPath('versions.png'), scale: 'css' });
    await expect(menu.getByText('Added the boss arena', { exact: true })).toBeVisible();
    await expect(menu.getByText('Fixed the forest gate', { exact: true })).toBeVisible();
    await expect(menu.getByText('Added forest levels', { exact: true })).toBeVisible();
    await expect(menu.getByText('Added the cellar', { exact: true })).toHaveCount(0);
    await expect(menu.getByRole('link', { name: 'Play' })).toHaveAttribute('href', /build=build_4/);
    if (viewport.name === 'phone') {
      const older = menu.getByRole('button', { name: /^v2\.2\.1/ });
      await older.focus();
      await page.keyboard.press('Enter');
      await expect(menu.getByText('Fixed the forest gate', { exact: true })).toBeVisible();
      await expect(menu.getByText('Added the boss arena', { exact: true })).toHaveCount(0);
      await expect(menu.getByText('Added forest levels', { exact: true })).toHaveCount(0);
      await expect(menu.getByRole('link', { name: 'Play' })).toHaveAttribute('href', /build=build_3/);
      await expect(menu.getByRole('button', { name: /Roll back to v2\.2\.1/ })).toBeVisible();
      await older.focus();
      await page.keyboard.press('Enter');
      await expect(menu.getByText('Fixed the forest gate', { exact: true })).toHaveCount(0);
    }
  });
