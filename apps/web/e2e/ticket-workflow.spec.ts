import { expect, test } from '@playwright/test';

import { openChat } from '../../../packages/gm-cli/src/qa-voice-e2e';
import { installAuthRoutes } from './fixtures/auth-routes';
import { gameId, installApi } from './support/ticket-detail-fixtures';
import { installTicketModel, pickTicketModel } from './support/ticket-model-fixtures';

test.use({ serviceWorkers: 'block' });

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
      // The shared review window keeps the task and its requests beside the chat, with no tabs.
      await expect(dialog.getByRole('button', { name: 'Ticket' })).toHaveCount(0);
      const phases = dialog.getByRole('list', { name: 'Work phases' });
      await expect(phases).toHaveCount(0);
      await dialog.getByRole('button', { name: /^Forest backdrop/ }).click();
      await expect(phases).toBeVisible();
      await expect(phases.locator('[aria-current="step"]')).toContainText('Build');
      await expect(dialog.getByText('The first forest still is ready.')).toBeVisible();
      await page.screenshot({ path: info.outputPath(`workflow-${size.width}x${size.height}.png`) });
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      continue;
    }
    await dialog.getByRole('button', { name: 'Ticket' }).click();
    await expect(dialog.getByLabel('Ticket details', { exact: true })).toHaveCount(0);
    await dialog.getByRole('button', { name: /^Forest backdrop/ }).click();
    await expect(dialog.getByText('Widen the bend')).toBeVisible();
    await expect(dialog.getByLabel('Build: in progress')).toBeVisible();
    await expect(dialog.getByText('Build started')).toBeVisible();
    await expect(dialog.locator('[data-part="ticket-summary"]')).toContainText(
      'Your Settings default is Codex gpt-6.1-terra · medium.',
    );
    await expect(dialog.getByText('The first forest still is ready.')).toHaveCount(0);
    await dialog.evaluate(async (element) => {
      await Promise.all(element.getAnimations().map((animation) => animation.finished));
    });
    const bounds = await dialog.boundingBox();
    expect(bounds).not.toBeNull();
    // The approved round-2 shared review screen fills the viewport below its 1000px desktop breakpoint.
    expect(bounds!.x).toBeCloseTo(0, 2);
    expect(bounds!.y).toBeCloseTo(0, 2);
    expect(bounds!.width).toBeCloseTo(size.width, 2);
    expect(bounds!.height).toBeCloseTo(size.height, 2);
    const ticket = dialog.getByLabel('Ticket details', { exact: true });
    expect(await ticket.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: info.outputPath(`workflow-${size.width}x${size.height}.png`) });
    if (size.width === 390) await pickTicketModel(dialog, picked);
    await dialog.getByRole('button', { name: 'Messages' }).click();
    await expect(dialog.getByText('The first forest still is ready.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Back', exact: true }).click();
  }
});
