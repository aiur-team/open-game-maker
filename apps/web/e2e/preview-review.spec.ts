import { expect, test } from '@playwright/test';

import { gameId, first, second, installPreviewReview } from './support/preview-review-fixture';

test('plays a preview, sends a verdict and shows a newer push', async ({ page }, testInfo) => {
  const state = await installPreviewReview(page);
  await page.clock.install();
  await page.goto('/blobs/review');
  const card = page.getByRole('region', { name: 'Preview for task 42' });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Play', exact: true }).click();
  const viewer = page.getByRole('dialog');
  await expect(viewer.locator('iframe')).toBeVisible();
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
  // The message box floats over the viewer, so the game ends above it.
  const game = (await viewer.locator('iframe').boundingBox())!;
  const bar = await page.locator('.executor-chat-bar').boundingBox();
  if (bar) expect(game.y + game.height).toBeLessThanOrEqual(bar.y);
  const still = testInfo.outputPath('preview-review.png');
  await page.screenshot({ path: still });
  await testInfo.attach('preview-review', { path: still, contentType: 'image/png' });
  await viewer.getByRole('button', { name: 'Close' }).click();
  await expect(viewer).toHaveCount(0);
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
  await expect(viewer.locator('iframe')).not.toHaveAttribute('src');
  await expect
    .poll(() => page.frames().some((frame) => frame.url().includes(`/frame-bootstrap/${gameId}/${second}/index.html`)))
    .toBe(true);
  await viewer.getByRole('button', { name: 'Close' }).click();
  const review = page.getByRole('article', { name: 'Which look?' });
  await review.getByRole('button', { name: 'B, thumbs up' }).click();
  await review.getByRole('button', { name: 'Send review' }).click();
  await expect.poll(() => state.choice).toMatchObject({ option_id: 'blue', version: 1 });
});
