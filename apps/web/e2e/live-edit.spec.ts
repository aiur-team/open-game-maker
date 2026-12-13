import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';

type HostWindow = Window & { __ogmHost?: { game?: { bridgeState: string } } };
test.use({ serviceWorkers: 'block' });

test('play and edit keep the same running frame without a pause overlay', async ({ page, baseURL }) => {
  test.slow();
  if (!baseURL) throw new Error('The live edit fixture requires the Playwright base URL');
  await installAuthRoutes(page, { signedIn: true });
  const api = await installGameApi(page);
  const fixture = readFileSync(new URL('./fixtures/live-edit-game.html', import.meta.url), 'utf8');
  const manifest = JSON.parse(readFileSync(new URL('./fixtures/bridge-game/manifest.json', import.meta.url), 'utf8'));
  manifest.capabilities.push('live-edit');
  const config = JSON.stringify({ hostOrigin: new URL(baseURL).origin, manifest }).replaceAll('<', '\\u003c');
  await page.route(
    ({ pathname }) => pathname.startsWith('/d/game/') && pathname.endsWith('/index.html'),
    (route) => route.fulfill({ contentType: 'text/html', body: fixture.replace('__FIXTURE_CONFIG__', () => config) }),
  );

  await page.goto('/g/game?mode=play&test&fresh');
  const game = page.frameLocator('.game-frame iframe').locator('body');
  await expect(game, 'the private game document starts the live edit fixture').toHaveAttribute(
    'data-live-edit-instance',
    /\d+-\d+/u,
    { timeout: 30_000 },
  );
  const instance = (await game.getAttribute('data-live-edit-instance'))!;
  await expect
    .poll(() => page.evaluate(() => (window as HostWindow).__ogmHost?.game?.bridgeState), { timeout: 30_000 })
    .toBe('ready');
  const loading = page.getByRole('progressbar', { name: 'Loading' });
  await expect(loading).toHaveCount(0);
  const mode = page.getByRole('group', { name: 'Mode' });
  await expect(mode.getByRole('button', { name: 'Play' })).toHaveAttribute('aria-pressed', 'true');
  const gameBack = page.getByRole('button', { name: 'In-game Back' });
  await expect(gameBack).toBeVisible();
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    const back = await gameBack.boundingBox();
    const gameExit = await page.getByRole('button', { name: 'Back to games' }).boundingBox();
    expect(back).not.toBeNull();
    expect(gameExit).not.toBeNull();
    expect(
      back!.x < gameExit!.x + gameExit!.width &&
        back!.x + back!.width > gameExit!.x &&
        back!.y < gameExit!.y + gameExit!.height &&
        back!.y + back!.height > gameExit!.y,
    ).toBe(false);
    expect(
      await gameBack.evaluate((button) => {
        const rect = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });

  const sentModes: string[] = [];
  for (const next of ['Edit', 'Play', 'Edit']) {
    const button = mode.getByRole('button', { name: next });
    await button.click();
    sentModes.push(next.toLowerCase());
    await expect(game).toHaveAttribute('data-live-edit-modes', sentModes.join(' '));
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(game).toHaveAttribute('data-live-edit-instance', instance);
    await expect(game).toHaveAttribute('data-pause-requests', '0');
    await expect(page.getByRole('dialog', { name: 'Paused' })).toHaveCount(0);
    await expect(loading).toHaveCount(0);
    if (sentModes.length === 1) {
      await api.transactionStreamReady;
      await page.getByRole('toolbar', { name: 'Tools' }).getByRole('button', { name: 'Place' }).click();
      await page.getByRole('button', { name: 'Skeleton' }).click();
      await page.getByLabel('Editor canvas').click({ position: { x: 180, y: 120 } });
      await expect.poll(() => api.transactions.length).toBe(1);
      await expect(game).toHaveAttribute('data-live-edit-design', /"prefab":"skeleton"/u);
    } else {
      await expect(game).toHaveAttribute('data-live-edit-design', /"prefab":"skeleton"/u);
    }
  }

  await page.setViewportSize({ width: 844, height: 390 });
  const compactMode = page.locator('.ogm-editor-compact-mode');
  await expect(compactMode).toHaveAccessibleName('Play');
  await compactMode.click();
  await expect(game).toHaveAttribute('data-live-edit-modes', 'edit play edit play');
  await expect(compactMode).toHaveAccessibleName('Edit');
  await compactMode.click();
  await expect(game).toHaveAttribute('data-live-edit-modes', 'edit play edit play edit');
  await expect(compactMode).toHaveAccessibleName('Play');
  await expect(game).toHaveAttribute('data-live-edit-instance', instance);
  await expect(game).toHaveAttribute('data-live-edit-design', /"prefab":"skeleton"/u);
});
