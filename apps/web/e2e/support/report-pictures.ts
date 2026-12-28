import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { expect, test, type Page } from '@playwright/test';

import {
  FRAME_OBSERVER,
  FRAME_OBSERVER_FILE,
  observeFrameHtml,
} from '../../../../services/games-host/src/frame-observer';
import { mimeForPath } from '../../../../services/games-host/src/mime';
import { installAuthRoutes } from '../fixtures/auth-routes';
import { installGameApi } from './mock-game-api';
import { captureUrlFile } from './shell-capture-files';
import { bridgeState, gameFrame } from './visibility';

const run = promisify(execFile);

/** Builds a game template as a game is published, with relative addresses, and serves it as the games host serves it: its page gets the host's observer. */
async function installBuiltGame(page: Page, template: string, dist: string): Promise<void> {
  const cwd = fileURLToPath(new URL(`../../../../templates/${template}/`, import.meta.url));
  await run(
    process.execPath,
    ['node_modules/vite/bin/vite.js', 'build', '--mode', 'published', '--base', './', '--outDir', dist],
    { cwd },
  );
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/artifacts/bytes/game/**', (route) => {
    const name = /\/bytes\/game\/[^/]+\/(.+)$/u.exec(new URL(route.request().url()).pathname)![1]!;
    const file = captureUrlFile(dist, name);
    const body =
      name === FRAME_OBSERVER_FILE
        ? FRAME_OBSERVER
        : name === 'index.html'
          ? observeFrameHtml(readFileSync(file!, 'utf8'))
          : file && readFileSync(file);
    if (!body) return route.fulfill({ status: 404 });
    return route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'x-ogm-asset-content-type': mimeForPath(name), 'x-ogm-transformed-integrity': 'identity' },
      body,
    });
  });
}

/**
 * A bug report opened from the pause menu shows what the game looks like now (#3977). The app, the frame script, the
 * content policy and the game's build are the real ones; only the API's answers are made up.
 */
export function reportPictureTests(): void {
  test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  for (const template of ['game-2d', 'game-3d']) {
    test(`a report from the pause menu of ${template} holds a picture of now`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'the game takes the picture the same way for every device');
      await installBuiltGame(page, template, testInfo.outputPath('game'));
      await page.goto('/g/game?test');
      await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
      await expect(page.getByRole('progressbar', { name: 'Loading' })).toBeHidden();
      await gameFrame(page)!.locator('canvas').first().waitFor();

      await page.getByRole('button', { name: 'Menu', exact: true }).click();
      const menu = page.getByRole('dialog', { name: /^(Paused|Game menu)$/ });
      await menu.getByRole('button', { name: 'Report a bug' }).click();
      const report = page.getByRole('dialog', { name: 'Report a bug' });
      await expect(report.getByText('Preparing recent screenshots…')).toBeHidden({ timeout: 60_000 });
      const now = report.getByRole('button', { name: 'Screenshot now' }).getByRole('img');
      await expect(now).toBeVisible();
      const colours = await now.evaluate(async (image: HTMLImageElement) => {
        await image.decode();
        const canvas = document.createElement('canvas');
        [canvas.width, canvas.height] = [image.naturalWidth, image.naturalHeight];
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        const pixels = new Uint32Array(context.getImageData(0, 0, canvas.width, canvas.height).data.buffer);
        return new Set(pixels).size;
      });
      /* An empty canvas is one colour. */
      expect(colours).toBeGreaterThan(2);
    });
  }
}
