import { expect, test } from '@playwright/test';

import { gameId, first, second, installPreviewReview } from './support/preview-review-fixture';

test('plays a preview, sends a verdict and shows a newer push', async ({ page }, testInfo) => {
  const state = await installPreviewReview(page);
  await page.clock.install();
  await page.goto('/blobs/review');
  const card = page.getByRole('region', { name: 'Preview for ticket 42' });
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
  expect(state.answer).toEqual({
    buildId: first,
    verdict: 'looks right',
    note: 'The jump feels good',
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
