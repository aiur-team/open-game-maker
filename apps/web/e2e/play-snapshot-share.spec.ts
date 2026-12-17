import { expect, test } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { buildId, installGameApi } from './support/mock-game-api';
import { artifactShot } from './support/artifact-shot';
import { bridgeState, gameFrame } from './support/visibility';

test.use({ serviceWorkers: 'block' });

test('Play More shares the current moment at phone size', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'covers the phone Play menu');
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);

  const save = { saveSchemaVersion: 1, data: { scene: 'cave' } };
  const id = 'snap_2e9ae26f-7465-496b-9464-e66988956690';
  const shared: string[] = [];
  await page.exposeFunction('recordSnapshotShare', (url: string) => void shared.push(url));
  await page.addInitScript(() => {
    const record = (window as Window & { recordSnapshotShare(url: string): Promise<void> }).recordSnapshotShare;
    Object.defineProperties(navigator, {
      canShare: { value: () => true },
      share: { value: ({ url }: { url: string }) => record(url) },
    });
  });
  let finishCapture!: () => void;
  const capturePending = new Promise<void>((resolve) => (finishCapture = resolve));
  await page.route('**/api/v1/games/game/snapshots', async (route) => {
    await capturePending;
    await route.fulfill({
      status: 201,
      json: {
        id,
        gameId: 'game',
        buildId,
        name: 'Goblin Cellar',
        authorId: 'u1',
        createdAt: '2026-12-15T00:00:00.000Z',
        saveSchemaVersion: 1,
      },
    });
  });
  await page.goto('/g/game?test');
  await expect.poll(() => bridgeState(page), { timeout: 30_000 }).toBe('ready');
  const frame = gameFrame(page);
  if (!frame) throw new Error('Bridge fixture frame is missing');
  await frame.evaluate(() =>
    (window as Window & { __fixture: { send(type: string, payload: object): void } }).__fixture.send('load.frame', {}),
  );
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await expect(menu).toHaveAttribute('data-game-play', 'true');
  await menu.tap();
  await page.getByRole('dialog', { name: 'Paused' }).getByRole('button', { name: 'More', exact: true }).tap();
  const more = page.getByRole('dialog', { name: 'More' });
  const share = more.getByRole('button', { name: 'Share this moment', exact: true });
  await expect(share).toBeEnabled();
  await expect(share).toBeInViewport({ ratio: 1 });
  await artifactShot(page, { path: testInfo.outputPath('share-more-390x844.png'), timeout: 120_000 });

  const captured = page.waitForRequest(
    (request) => request.url().endsWith('/snapshots') && request.method() === 'POST',
  );
  await share.tap();
  try {
    expect((await captured).postDataJSON()).toMatchObject({ buildId, save });
    await expect(share).toBeDisabled();
  } finally {
    finishCapture();
  }
  const expectedLink = new URL(`/g/game?build=${buildId}&snapshot=${id}`, page.url());
  await expect.poll(() => shared).toEqual([expectedLink.href]);
  await expect(share).toBeEnabled();
});
