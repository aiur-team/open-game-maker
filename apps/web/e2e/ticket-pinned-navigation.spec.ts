import { expect, test, type Locator, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { installGameApi } from './support/mock-game-api';
import { bridgeState } from './support/visibility';

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/**', (route) => route.fulfill({ json: {} }));
  await page.route('**/api/v1/jobs?*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/v1/me/commands**', (route) => route.fulfill({ json: { commands: [], sessions: [] } }));
  await page.route('**/api/v1/me/core-commands', (route) => route.fulfill({ json: { commands: [], targets: [] } }));
  await page.route('**/api/v1/budget/status', (route) => route.fulfill({ json: { unitLabel: 'coins' } }));
});

test('ticket chat messages scroll beneath the pinned title and its controls', async ({ page }, info) => {
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 900 });
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/games/*/tickets/completed', (route) => route.fulfill({ json: { tickets: [] } }));
  await page.route('**/api/v1/games/*/tickets/*/detail?activity=1', (route) => route.fulfill({ json: { media: [] } }));
  await page.route('**/api/v1/games/*/review-rounds?*', (route) => route.fulfill({ json: { rounds: [] } }));
  await page.route('**/api/v1/games/g_1/workers?activity=1', (route) =>
    route.fulfill({
      json: { workers: [{ ticket: '1', title: 'Forest task', state: 'in-progress', percent: 50 }] },
    }),
  );
  await page.route('**/api/v1/games/*/tickets/*/conversation', (route) =>
    route.fulfill({
      json: {
        workerState: 'running',
        workerUnavailable: false,
        messages: Array.from({ length: 20 }, (_, index) => ({ id: String(index), text: `Ticket message ${index}` })),
      },
    }),
  );
  await page.route('**/api/v1/games/*/tickets/*/workflow?activity=1', (route) =>
    route.fulfill({ json: { workflow: null } }),
  );
  await page.route('**/api/v1/games/*/tickets/*/timeline?activity=1', (route) =>
    route.fulfill({ json: { timeline: [] } }),
  );
  await page.goto('/all/activity?game=g_1');
  await page.getByText('Forest task', { exact: true }).first().click();
  const dialog = page.getByRole('dialog').first();
  const header = dialog.locator('.conversation-dialog-head');
  const log = dialog.getByRole('log');
  await expect(dialog.getByText('Ticket message 19')).toBeVisible();
  await log.evaluate((el) => (el.scrollTop = 180));
  await expectOpaqueNav(header);
  expect(
    await log.evaluate((el) => {
      const header = el.querySelector('.conversation-dialog-head')!.getBoundingClientRect();
      return [...el.querySelectorAll('.build-chat-row')].some((message) => {
        const row = message.getBoundingClientRect();
        return row.top < header.bottom && row.bottom > header.top;
      });
    }),
  ).toBe(true);
  await dialog.getByRole('button', { name: 'Ticket', exact: true }).click();
  await expect(dialog.getByLabel('Ticket details')).toBeVisible();
  await dialog.getByRole('button', { name: 'Reviews', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Back to ticket' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('editor chat keeps its controls above scrolling messages', async ({ page }, info) => {
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 900 });
  await installEditorChat(page);
  await page.goto('/g/game?mode=edit&test', { waitUntil: 'domcontentloaded' });
  if (info.project.name === 'phone') {
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--safe-t', '44px');
      document.documentElement.style.setProperty('--safe-b', '34px');
    });
  }
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  await page.getByRole('button', { name: 'Chat', exact: true }).last().click();
  const chat = page.locator('.edit-workspace-chat');
  await expect(chat.getByText('Editor message 17')).toBeVisible();
  const header = chat.locator('.build-chat-tabs');
  await expect(header.getByRole('heading', { name: 'Forest path' })).toBeVisible();
  await expect(header.getByRole('progressbar', { name: 'Ticket progress' })).toHaveAttribute('aria-valuenow', '50');
  const sheet = (await chat.boundingBox())!;
  expect(sheet.y).toBeLessThanOrEqual(14);
  expect(sheet.y).toBeLessThanOrEqual((await page.getByRole('group', { name: 'Mode' }).boundingBox())!.y);
  expect(sheet.y + sheet.height).toBeGreaterThanOrEqual((await page.evaluate(() => window.innerHeight)) - 14);
  if (info.project.name === 'phone') {
    expect((await header.boundingBox())!.y).toBeGreaterThanOrEqual(44);
    const composer = (await chat.locator('aiur-composer').boundingBox())!;
    expect(composer.y + composer.height).toBeLessThanOrEqual(844 - 34);
  }
  const toastLayer = await page.locator('.notify-stack').evaluate((stack) => ({
    toast: Number(getComputedStyle(stack).zIndex),
    main: Number(getComputedStyle(document.querySelector('.app-chrome main')!).zIndex),
  }));
  expect(toastLayer.toast).toBeGreaterThan(toastLayer.main);
  const log = chat.getByRole('log');
  await log.evaluate((el) => (el.scrollTop = 100));
  expect(await log.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect((await log.boundingBox())!.y).toBeGreaterThanOrEqual(
    (await header.boundingBox())!.y + (await header.boundingBox())!.height,
  );
  for (const element of [
    header.getByRole('heading', { name: 'Forest path' }),
    header.locator('.build-chat-ticket-heading b'),
  ]) {
    expect(
      await element.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return !hit?.closest('.editor-play-zone, .studio-menu-control');
      }),
    ).toBe(true);
  }
  const close = page.getByRole('button', { name: 'Chat', exact: true }).last();
  const percent = (await header.locator('.build-chat-ticket-heading b').boundingBox())!;
  expect(percent.x + percent.width).toBeLessThanOrEqual((await close.boundingBox())!.x);
  expect(
    await close.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return hit === el || el.contains(hit);
    }),
  ).toBe(true);
  const bounds = await chat.evaluate((el) => {
    const nav = el.querySelector('.build-chat-tabs')!.getBoundingClientRect();
    const rows = [...el.querySelectorAll('.build-chat-row')].map((row) => row.getBoundingClientRect());
    return {
      left: nav.left,
      right: nav.right,
      first: Math.min(...rows.map((row) => row.left)),
      last: Math.max(...rows.map((row) => row.right)),
    };
  });
  expect(bounds.left).toBeLessThanOrEqual(bounds.first);
  expect(bounds.right).toBeGreaterThanOrEqual(bounds.last);
  await expectOpaqueNav(header);
  if (info.project.name === 'desktop') {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--safe-l', '44px');
      document.documentElement.style.setProperty('--safe-r', '44px');
    });
    const landscape = (await chat.boundingBox())!;
    expect(landscape.x).toBeGreaterThanOrEqual(44);
    expect(landscape.x + landscape.width).toBeLessThanOrEqual(844 - 44);
  }
});

async function expectOpaqueNav(nav: Locator) {
  for (const theme of ['dark', 'light', 'prism'] as const) {
    await nav.page().evaluate((value) => (document.documentElement.dataset.ogmTheme = value), theme);
    const alpha = await nav.evaluate((el) => {
      const context = document.createElement('canvas').getContext('2d')!;
      context.fillStyle = getComputedStyle(el).backgroundColor;
      context.fillRect(0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data[3];
    });
    expect(alpha, `${theme} header hides scrolling messages`).toBe(255);
  }
}

async function installEditorChat(page: Page) {
  await installGameApi(page);
  await installAuthRoutes(page, { signedIn: true });
  const job = {
    id: 'j_editor',
    gameId: 'game',
    branchId: 'main',
    creatorId: 'u1',
    aiurIssueNumber: 57,
    state: 'running',
    plan: { title: 'Forest path', summary: '', scope: { included: [], excluded: [] }, tickets: [] },
    updatedAt: '2026-11-01T09:01:00Z',
  };
  await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [job] } }));
  await page.route('**/api/v1/games/game/tickets/57/workflow*', (route) =>
    route.fulfill({
      json: {
        workflow: {
          title: 'Forest path',
          interpretation: null,
          stages: [
            { id: 'mock', lane: 'request', kind: 'work', status: 'completed', needs: [], round: 1 },
            { id: 'build', lane: 'request', kind: 'work', status: 'running', needs: [], round: 1 },
          ],
        },
      },
    }),
  );
  await page.route('**/api/v1/jobs/j_editor/chat*', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body:
        Array.from(
          { length: 18 },
          (_, index) =>
            `id: ${index + 1}\nevent: message\ndata: ${JSON.stringify({ id: `m_${index}`, job_id: job.id, at: '2026-11-01T09:12:30Z', actor: 'agent', kind: 'text', text: `Editor message ${index}` })}\n`,
        ).join('\n') + '\n',
    }),
  );
}
