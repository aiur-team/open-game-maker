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
  await installGameApi(page);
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
  }
});
