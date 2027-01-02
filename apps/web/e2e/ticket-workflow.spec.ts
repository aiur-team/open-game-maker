import { expect, test, type Locator, type Page } from '@playwright/test';

import { openChat } from '../../../packages/gm-cli/src/qa-voice-e2e';
import { installAuthRoutes } from './fixtures/auth-routes';
import { gameId, installApi } from './support/ticket-detail-fixtures';
import { installTicketModel, pickTicketModel } from './support/ticket-model-fixtures';

test.use({ serviceWorkers: 'block' });

async function routeStills(page: Page) {
  const now = Date.now();
  await page.route(`**/api/v1/games/${gameId}/tickets/12/stills*`, (route) =>
    route.fulfill({
      json: {
        pending: 0,
        stills: ['Tree clusters', 'Road layout', 'Camp props'].map((lane, index) => ({
          id: `core-12.${index}`,
          at: new Date(now - (3 + index * 40) * 60_000).toISOString(),
          lane,
          blobId: `sha256:${String(index).repeat(64)}`,
        })),
      },
    }),
  );
  await page.route(/\/blobs\/sha256\/[012]{64}$/, (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"/>',
    }),
  );
}

async function expectStills(details: Locator) {
  const stills = details.getByRole('region', { name: 'Visual updates' });
  await stills.scrollIntoViewIfNeeded();
  // Its three stills, then the three files saved on the task.
  await expect(stills.getByRole('figure')).toHaveCount(6);
  await expect(stills.getByRole('figure').first()).toContainText('min agoTree clusters');
  const first = stills.getByRole('img', { name: 'Tree clusters still' });
  await expect.poll(() => first.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  // The board's two equal columns of 16:10 frames, whatever shape the still is.
  const [left, right] = await Promise.all([0, 1].map((index) => stills.getByRole('img').nth(index).boundingBox()));
  expect(left!.width).toBeCloseTo(right!.width, 0);
  expect(left!.y).toBeCloseTo(right!.y, 0);
  expect(left!.width / left!.height).toBeCloseTo(1.6, 1);
}

test('shows the workflow beside messages at phone, landscape and desktop sizes', async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== 'desktop');
  info.setTimeout(180_000);
  await installAuthRoutes(page, { signedIn: true });
  await installApi(page, { hasFiledJob: false });
  await page.route(`**/api/v1/games/${gameId}/tickets/12/workflow*`, (route) =>
    route.fulfill({
      json: {
        workflow: {
          title: 'Forest backdrop',
          interpretation: null,
          request: 'Widen the bend',
          stages: [
            { id: 'mock', lane: 'request', needs: [], kind: 'work', status: 'completed', round: 1 },
            { id: 'prototype', lane: 'request', needs: ['mock'], kind: 'work', status: 'completed', round: 1 },
            { id: 'implementation', lane: 'request', needs: ['prototype'], kind: 'work', status: 'running', round: 1 },
            {
              id: 'verification',
              lane: 'request',
              needs: ['implementation'],
              kind: 'work',
              status: 'pending',
              round: null,
            },
          ],
        },
      },
    }),
  );
  await page.route(`**/api/v1/games/${gameId}/tickets/12/timeline*`, (route) =>
    route.fulfill({
      json: {
        timeline: [{ at: '2026-12-16T10:00:00Z', kind: 'round_started', label: 'Build started', quote: null }],
      },
    }),
  );
  await routeStills(page);
  const picked = await installTicketModel(page);
  // Keep the preview and every fixture local, including redirects and fonts.
  await page.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === '127.0.0.1' || host === 'localhost' ? route.fallback() : route.abort('blockedbyclient');
  });
  for (const size of [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(size);
    await openChat(page, baseURL!, 'Forest backdrop');
    const dialog = page.getByRole('dialog', { name: 'Forest backdrop' });
    await expect(dialog.getByText('The first forest still is ready.')).toBeVisible();
    if (size.width >= 1000) {
      // The task window keeps the task and its requests beside the chat, with no tabs.
      await expect(dialog.getByRole('button', { name: 'Task', exact: true })).toHaveCount(0);
      await expect(dialog.getByLabel('Build: in progress')).toBeVisible();
      await expect(dialog.getByText('Build started')).toBeVisible();
      await page.screenshot({ path: info.outputPath(`workflow-${size.width}x${size.height}.png`) });
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      continue;
    }
    await dialog.getByRole('button', { name: 'Task', exact: true }).click();
    await expect(dialog.getByLabel('Build: in progress')).toBeVisible();
    await expect(dialog.getByText('Build started')).toBeVisible();
    // The effort may already be max here: the first size changes it, and the mock keeps it.
    await expect(dialog.locator('[data-part="ticket-summary"]')).toContainText('runs on Claude opus-5-5 · ');
    await expect(dialog.getByText('The first forest still is ready.')).toHaveCount(0);
    await dialog.evaluate(async (element) => {
      await Promise.all(element.getAnimations().map((animation) => animation.finished));
    });
    const bounds = await dialog.boundingBox();
    expect(bounds).not.toBeNull();
    // The task window fills the viewport below its 1000px desktop breakpoint.
    expect(bounds!.x).toBeCloseTo(0, 2);
    expect(bounds!.y).toBeCloseTo(0, 2);
    expect(bounds!.width).toBeCloseTo(size.width, 2);
    expect(bounds!.height).toBeCloseTo(size.height, 2);
    const details = dialog.locator('.task-details');
    expect(await details.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: info.outputPath(`workflow-${size.width}x${size.height}.png`) });
    await expectStills(details);
    await page.screenshot({ path: info.outputPath(`stills-${size.width}x${size.height}.png`) });
    if (size.width === 390) await pickTicketModel(dialog, picked);
    await dialog.getByRole('button', { name: 'Messages' }).click();
    await expect(dialog.getByText('The first forest still is ready.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Back', exact: true }).click();
  }
});
