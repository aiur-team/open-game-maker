import { expect, test, type Locator, type Page } from '@playwright/test';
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

async function openVersions(page: Page): Promise<Locator> {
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
  return menu;
}

/** What a finger meets this far from the middle of the row's right edge. */
const pressed = (row: Locator, fromRight: number, down = 0) =>
  row.evaluate(
    (button, [left, below]) => {
      const { right, top, height } = button.getBoundingClientRect();
      const hit = document.elementFromPoint(right - left!, top + height / 2 + below!)!;
      return button.contains(hit) ? 'arrow' : (hit.closest('a')?.getAttribute('aria-label') ?? hit.tagName);
    },
    [fromRight, down],
  );

for (const viewport of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'landscape', width: 844, height: 390 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'tablet-landscape', width: 1180, height: 820 },
  { name: 'desktop', width: 1280, height: 800 },
])
  test(`shows a major release changelog on ${viewport.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const menu = await openVersions(page);
    await menu.getByRole('button', { name: /^v3\.0\.0/ }).click();
    const panel = await menu.locator('.mf-panel').boundingBox();
    expect(panel).not.toBeNull();
    expect(panel!.width).toBeCloseTo(Math.min(viewport.height <= 500 ? 560 : 380, viewport.width - 20), 0);
    expect(panel!.height).toBeCloseTo(Math.min(492, viewport.height - 20), 0);
    expect(panel!.y).toBeCloseTo(Math.max(10, (viewport.height - 492) / 2), 0);
    if (viewport.height <= 500) {
      const visibility = await menu.getByRole('group', { name: 'Who can play' }).boundingBox();
      /* The board's 8 px ends at the card's edge; the list inside it starts 1 px lower, under that edge. */
      const versions = await menu.locator('.mf-versions-list').boundingBox();
      expect(versions!.y - (visibility!.y + visibility!.height)).toBeCloseTo(8, 0);
    }
    await artifactShot(page, { path: testInfo.outputPath('versions.png'), scale: 'css' });
    await expect(menu.getByText('Added the boss arena', { exact: true })).toBeVisible();
    await expect(menu.getByText('Fixed the forest gate', { exact: true })).toBeVisible();
    await expect(menu.getByText('Added forest levels', { exact: true })).toBeVisible();
    await expect(menu.getByText('Added the cellar', { exact: true })).toHaveCount(0);
    await expect(menu.getByRole('link', { name: 'Play v3.0.0' })).toHaveAttribute('href', /build=build_4/);
    // The arrow and the circle beside it can each be pressed on 44 px.
    const live = menu.getByRole('button', { name: /^v3\.0\.0/ });
    for (const fromRight of [1, 22, 43]) expect(await pressed(live, fromRight)).toBe('arrow');
    for (const [fromRight, down] of [[45], [87], [66, -21], [66, 21]] as const)
      expect(await pressed(live, fromRight, down)).toBe('Play v3.0.0');
    expect(await pressed(live, 90)).toBe('arrow');
    if (viewport.name === 'phone') {
      const older = menu.getByRole('button', { name: /^v2\.2\.1/ });
      await older.focus();
      await page.keyboard.press('Enter');
      await expect(menu.getByText('Fixed the forest gate', { exact: true })).toBeVisible();
      await expect(menu.getByText('Added the boss arena', { exact: true })).toHaveCount(0);
      await expect(menu.getByText('Added forest levels', { exact: true })).toHaveCount(0);
      const rollBack = menu.getByRole('button', { name: 'Roll back to v2.2.1' });
      await expect(rollBack).toHaveText('Roll back');
      const note = await menu.getByText('Fixed the forest gate', { exact: true }).boundingBox();
      expect((await rollBack.boundingBox())!.y).toBeLessThan(note!.y);
      await older.focus();
      await page.keyboard.press('ArrowRight');
      const play = menu.getByRole('link', { name: 'Play v2.2.1' });
      await expect(play).toBeFocused();
      await expect(play).toHaveAttribute('href', /build=build_3/);
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('Enter');
      await expect(menu.getByText('Fixed the forest gate', { exact: true })).toHaveCount(0);
      await page.keyboard.press('ArrowDown');
      await expect(menu.getByRole('button', { name: /^v2\.2\.0/ })).toBeFocused();
      await play.click();
      await expect(page).toHaveURL(/build=build_3/);
    }
  });

// A clear button is pressed by mistake more easily, and this one changes what every player gets.
test('two quick taps on Roll back only open its question', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await context.newPage();
  await openVersions(page);
  let rolledBack = 0;
  await page.route('**/api/v1/games/game/rollback-preview?*', (route) => route.fulfill({ json: { affectedSaves: 0 } }));
  await page.route('**/api/v1/games/game/rollback', (route) => {
    rolledBack += 1;
    return route.fulfill({ status: 500 });
  });
  await page.getByRole('button', { name: /^v2\.2\.1/ }).tap();
  const { x, y, width, height } = (await page.getByRole('button', { name: 'Roll back to v2.2.1' }).boundingBox())!;
  const tap = () => page.touchscreen.tap(x + width / 2, y + height / 2);
  const question = page.getByRole('dialog', { name: 'Restore 2.2.1?' });
  const answer = question.getByRole('button', { name: 'Roll back to 2.2.1' });
  await tap();
  await expect(answer).toBeEnabled();
  // The answer stands right where the first tap was, and the second time its saves are counted already.
  const box = (await answer.boundingBox())!;
  expect(x + width / 2).toBeGreaterThan(box.x);
  expect(y + height / 2).toBeGreaterThan(box.y);
  expect(y + height / 2).toBeLessThan(box.y + box.height);
  await question.getByRole('button', { name: 'Cancel' }).tap();
  await expect(question).toHaveCount(0);
  await tap();
  await tap();
  await expect(answer).toBeEnabled();
  expect(rolledBack).toBe(0);
  await context.close();
});
