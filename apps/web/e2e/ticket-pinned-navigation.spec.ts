import { expect, test, type Locator, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { installGameApi } from './support/mock-game-api';
import { expectSameInEveryTheme } from './support/themes';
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
  await page.route('**/api/v1/games/*/tickets/*/detail?activity=1', (route) =>
    route.fulfill({ json: { title: 'Forest task', status: 'working', media: [], timeline: [] } }),
  );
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
  await page.route('**/api/v1/games/*/tickets/*/stills?activity=1', (route) =>
    route.fulfill({ json: { stills: [], pending: 0 } }),
  );
  await page.goto('/all/activity?game=g_1');
  await page.getByText('Forest task', { exact: true }).first().click();
  const dialog = page.getByRole('dialog').first();
  const desktop = info.project.name === 'desktop';
  const header = dialog.locator(desktop ? '.tkm-h' : '.ticket-chat-header');
  const log = dialog.getByRole('log');
  const details = dialog.getByRole('region', { name: 'Task', exact: true });
  await expect(dialog.getByText('Ticket message 19')).toBeVisible();
  await log.evaluate((el) => (el.scrollTop = 180));
  expect(await log.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expectMenuOverChat(page, dialog);
  if (info.project.name === 'desktop') {
    // The task window keeps the thread below its header, with the task's details beside it.
    await expectBelow(log, header);
    await expect(details).toBeVisible();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    return;
  }
  // PR 3149 board: the thread starts under the header and the Messages/Task switch, so nothing scrolls behind them.
  await expectBelow(log, desktop ? header : dialog.locator('.ticket-chat-tabs'));
  if (!desktop) {
    await expectBelow(dialog.locator('.ticket-chat-tabs'), header);
    await dialog.getByRole('button', { name: 'Task', exact: true }).click();
    await expect(details).toBeVisible();
  }
  await expect(dialog.getByRole('button', { name: 'Reviews', exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: desktop ? 'Close' : 'Back', exact: true }).click();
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
  const header = chat.locator('.ticket-chat-header');
  const tabs = chat.locator('.ticket-chat-tabs');
  await expect(header.getByRole('heading', { name: 'Forest path' })).toBeVisible();
  const sheet = (await chat.boundingBox())!;
  expect(sheet.y).toBeLessThanOrEqual(14);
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
  const covered = page.locator('.editor-play-zone, .replay-viewer-toggle');
  await expect(covered).toHaveCount(2);
  await expect(covered.filter({ visible: true })).toHaveCount(0);
  const log = chat.getByRole('log');
  await log.evaluate((el) => (el.scrollTop = 100));
  expect(await log.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expectBelow(log, tabs);
  await expectBelow(tabs, header);
  expect(
    await header.getByRole('heading', { name: 'Forest path' }).evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return !hit?.closest('.editor-play-zone, .studio-menu-control');
    }),
  ).toBe(true);
  // Kevin 2026-12-22: "replace message button with menu top right". The pane covers the page's own menu.
  await expectMenuOverChat(page, chat);
  await expectSameInEveryTheme(page, chat);
  // The board's Back closes the pane; no chat bubble or X floats over the open ticket chat.
  await expect(page.locator('.edit-workspace-chat-bubble')).toHaveCount(0);
  const bounds = await chat.evaluate((el) => {
    const nav = el.querySelector('.ticket-chat-tabs')!.getBoundingClientRect();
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
  // On a phone the messages start where the switch does, as in the task's window.
  if (info.project.name === 'phone') expect(bounds.first).toBeCloseTo(bounds.left, 0);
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
  await header.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(chat).toBeHidden();
  await expect(page.getByRole('button', { name: 'Chat', exact: true }).last()).toBeVisible();
});

for (const state of [
  { name: '0%', title: 'Forest path', statuses: ['pending', 'pending'], percent: '0' },
  { name: '50%', title: 'Forest path', statuses: ['completed', 'running'], percent: '50' },
  { name: '100%', title: 'Forest path', statuses: ['completed', 'completed'], percent: '100' },
  {
    name: 'long title',
    title: 'Widen the forest road near the camp and add trees along the entire winding path to the old bridge',
    statuses: ['completed', 'completed'],
    percent: '100',
  },
]) {
  test(`editor chat keeps its title clear of Back and the edge, and its percent by the bar, at ${state.name}`, async ({
    page,
  }, info) => {
    if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 900 });
    await installEditorChat(page, state.title, state.statuses);
    await page.goto('/g/game?mode=edit&test', { waitUntil: 'domcontentloaded' });
    await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
    await page.getByRole('button', { name: 'Chat', exact: true }).last().click();
    const chat = page.locator('.edit-workspace-chat');
    const header = chat.locator('.ticket-chat-header');
    const title = header.getByRole('heading', { name: state.title });
    const back = header.getByRole('button', { name: 'Back', exact: true });
    await expect(title).toBeVisible();
    // A long title stops at its second line.
    expect(await title.locator('span').evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(
      state.name === 'long title',
    );
    for (const safeTop of info.project.name === 'phone' ? ['0px', '44px'] : ['0px']) {
      await page.evaluate((value) => document.documentElement.style.setProperty('--safe-t', value), safeTop);
      const backBox = (await back.boundingBox())!;
      const headerBox = (await header.boundingBox())!;
      const box = (await title.boundingBox())!;
      expect(box.x, `${state.name}, safe top ${safeTop}`).toBeGreaterThanOrEqual(backBox.x + backBox.width + 8);
      expect(box.x + box.width, `${state.name}, safe top ${safeTop}`).toBeLessThanOrEqual(
        headerBox.x + headerBox.width - 14,
      );
      expect(box.y + box.height, `${state.name}, safe top ${safeTop}`).toBeLessThanOrEqual(
        headerBox.y + headerBox.height,
      );
    }
    // Kevin 2026-12-22: "let's move that percent next to the blue progress bar." It is said nowhere else.
    await chat.getByRole('button', { name: 'Task', exact: true }).click();
    const progress = chat.getByRole('progressbar', { name: 'Task progress' });
    await expect(progress).toHaveAttribute('aria-valuenow', state.percent);
    const bar = (await progress.boundingBox())!;
    const percent = (await chat.getByText(`${state.percent}%`, { exact: true }).boundingBox())!;
    expect(percent.x).toBeGreaterThanOrEqual(bar.x + bar.width);
    expect(Math.abs(percent.y + percent.height / 2 - bar.y - bar.height / 2)).toBeLessThanOrEqual(2);
  });
}

/** Menu opens the app's own menu with nothing of the chat on top of it, and Escape leads back to the chat. */
async function expectMenuOverChat(page: Page, chat: Locator) {
  const link = chat.getByRole('link', { name: /^Menu/ });
  await link.click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await expect(menu).toBeVisible();
  const onTop = () =>
    menu.evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    });
  await expect.poll(onTop).toBe(true);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(link).toBeFocused();
}

async function expectBelow(lower: Locator, upper: Locator) {
  const top = (await lower.boundingBox())!.y;
  const above = (await upper.boundingBox())!;
  expect(top).toBeGreaterThanOrEqual(above.y + above.height);
}

async function installEditorChat(page: Page, title = 'Forest path', statuses = ['completed', 'running']) {
  await installGameApi(page);
  await installAuthRoutes(page, { signedIn: true });
  const job = {
    id: 'j_editor',
    gameId: 'game',
    branchId: 'main',
    creatorId: 'u1',
    aiurIssueNumber: 57,
    state: 'running',
    plan: { title, summary: '', scope: { included: [], excluded: [] }, tickets: [] },
    updatedAt: '2026-11-01T09:01:00Z',
  };
  await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [job] } }));
  await page.route('**/api/v1/games/game/tickets/57/detail*', (route) =>
    route.fulfill({ json: { title, status: 'working', media: [], timeline: [] } }),
  );
  await page.route('**/api/v1/games/game/tickets/57/workflow*', (route) =>
    route.fulfill({
      json: {
        workflow: {
          title,
          interpretation: null,
          stages: [
            { id: 'mock', lane: 'request', kind: 'work', status: statuses[0], needs: [], round: 1 },
            { id: 'build', lane: 'request', kind: 'work', status: statuses[1], needs: [], round: 1 },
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
