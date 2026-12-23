import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { gameId, first, second, installPreviewReview } from './support/preview-review-fixture';
import { gameId as taskGame, installApi } from './support/ticket-detail-fixtures';

test('plays a preview, sends a verdict and shows a newer push', async ({ page }, testInfo) => {
  const state = await installPreviewReview(page);
  await page.clock.install();
  await page.goto('/blobs/review');
  const card = page.getByRole('region', { name: 'Preview for task 42' });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(card.locator('iframe')).toBeVisible();
  await expect(page.frameLocator('iframe').getByText('Bridge fixture')).toBeVisible();
  await expect(page.frameLocator('iframe').locator('body')).toHaveAttribute('data-cache', 'blocked');
  await expect(page.frameLocator('iframe').locator('body')).toHaveAttribute('data-locks', 'undefined');
  await expect(page.frameLocator('iframe').locator('body')).toHaveAttribute('data-fetch', 'bound');
  await expect
    .poll(() =>
      page
        .frameLocator('iframe')
        .locator('body')
        .evaluate(() => (window as unknown as { __fixture?: { applies: unknown[] } }).__fixture?.applies.length ?? 0),
    )
    .toBeGreaterThan(0);
  const still = testInfo.outputPath('preview-review.png');
  await page.screenshot({ path: still });
  await testInfo.attach('preview-review', { path: still, contentType: 'image/png' });
  await card.getByLabel('Review note').fill('  The jump feels good  ');
  await card.getByRole('button', { name: 'A, thumbs up' }).click();
  await card.getByRole('button', { name: 'Send review' }).click();
  await expect(card).toHaveCount(0);
  // The server counts a thumbs up with a note as a change request, so the note says what the thumbs up was for.
  expect(state.answer).toEqual({
    buildId: first,
    verdict: 'looks right',
    note: 'The jump feels good\nPlayable build: Thumbs up',
    reReview: false,
  });
  state.buildId = second;
  // Previews poll every 30 s while awake (#3002): run the page clock to the next poll instead of waiting for it.
  await page.clock.fastForward(30_000);
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(card.locator('iframe')).not.toHaveAttribute('src');
  await expect
    .poll(() => page.frames().some((frame) => frame.url().includes(`/frame-bootstrap/${gameId}/${second}/index.html`)))
    .toBe(true);
  const review = page.getByRole('article', { name: 'Which look?' });
  await review.getByRole('button', { name: 'B, thumbs up' }).click();
  await review.getByRole('button', { name: 'Send review' }).click();
  await expect.poll(() => state.choice).toMatchObject({ option_id: 'blue', version: 1 });
});

test('gives a preview played in a task’s chat the shape of a game', async ({ page }) => {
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
  // The card is as tall as what it holds, so a game that brings no shape of its own shrinks to a strip.
  const game = (await card.locator('.review-deck-playable').boundingBox())!;
  const frame = (await card.locator('.review-deck-playable-frame').boundingBox())!;
  expect(game.width / game.height).toBeCloseTo(16 / 9, 1);
  expect(frame.height).toBeCloseTo(game.height, 0);
});
