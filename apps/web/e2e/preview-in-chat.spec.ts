import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { first } from './support/preview-review-fixture';
import { gameId as taskGame, installApi } from './support/ticket-detail-fixtures';

test('plays a preview over a task’s chat and closes back to it', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installApi(page, { hasFiledJob: false });
  const api = `**/api/v1/games/${taskGame}`;
  await page.route(`${api}/review-play-check*`, (route) => route.fulfill({ json: { state: 'pass' } }));
  await page.route(`${api}/previews/12/design*`, (route) =>
    route.fulfill({ json: { rev: 0, doc: { schemaVersion: 1, globals: {}, entities: {} } } }),
  );
  await page.route(`${api}/previews`, (route) =>
    route.fulfill({
      json: {
        previews: [
          {
            ticket: '12',
            buildId: first,
            createdAt: '2026-11-17T10:00:00.000Z',
            question: 'Does the jump feel right?',
          },
        ],
      },
    }),
  );
  await page.goto(`/all/activity?game=${taskGame}&ticket=${encodeURIComponent(`${taskGame}#12`)}`);
  const card = page.getByRole('article', { name: 'Does the jump feel right?' });
  await card.getByRole('button', { name: 'Play', exact: true }).click();
  const viewer = page.getByRole('dialog', { name: 'Does the jump feel right?' }).last();
  const { width, height } = page.viewportSize()!;
  const frame = (await viewer.locator('.review-deck-playable-frame').boundingBox())!;
  expect(frame.height).toBeGreaterThan(height * 0.7);
  expect(frame.width).toBeGreaterThan(width * 0.8);
  await viewer.getByRole('button', { name: 'Close' }).click();
  await expect(viewer.locator('.review-play-stage')).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Play', exact: true })).toBeInViewport();
});
