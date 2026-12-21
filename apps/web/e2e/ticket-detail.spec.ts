import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { gameId, installApi } from './support/ticket-detail-fixtures';
import { openClosedTicket, openRunningTicket, openTicketBuilds } from '../../../packages/gm-cli/src/qa-review-checks';
import { openChat } from '../../../packages/gm-cli/src/qa-voice-e2e';

// Kevin opens the hammer, taps a running ticket and a closed one, and sees each one's summary, status, media and
// timeline on his phone (#873). The API's ticket detail is mocked in the shape services/api answers.
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 820, height: 1180 },
  { width: 1180, height: 820 },
];

test.use({ serviceWorkers: 'block' });

test('opens a build conversation through the voice check path', async ({ page, baseURL }, testInfo) => {
  testInfo.setTimeout(180_000);
  await installAuthRoutes(page, { signedIn: true });
  await installApi(page);
  await page.route('**/api/v1/jobs/j_12/chat*', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body:
        Array.from(
          { length: 20 },
          (_, index) =>
            `id: ${index + 1}\nevent: message\ndata: ${JSON.stringify({ id: `m_${index}`, job_id: 'j_12', at: '2026-11-01T09:12:30Z', actor: 'agent', kind: 'text', text: `Build message ${index}` })}\n`,
        ).join('\n') + '\n',
    }),
  );
  await openChat(page, baseURL!, 'Forest backdrop');
  const conversation = page.getByRole('dialog', { name: 'Forest backdrop' });
  const header = conversation.locator('.conversation-dialog-head');
  await expect(header).toHaveClass(/ogm-pinned-nav/);
  await expect(conversation.getByText('Build message 19')).toBeVisible();
  const log = conversation.getByRole('log');
  await log.evaluate((el) => (el.scrollTop = 150));
  expect(
    await log.evaluate((el) => {
      const nav = document.querySelector('.job-conversation-models .conversation-dialog-head')!.getBoundingClientRect();
      return [...el.querySelectorAll('.build-chat-row')].some((message) => {
        const row = message.getBoundingClientRect();
        return row.top < nav.bottom && row.bottom > nav.top;
      });
    }),
  ).toBe(true);
  await expect(conversation.getByRole('button', { name: 'Model and effort settings' })).toBeVisible();
  await expect(conversation.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
  await expect(page.locator('.ticket-detail-dialog')).toHaveCount(0);
});

test('opens a running and a closed ticket’s detail from Activity', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the test sets each acceptance viewport itself');
  testInfo.setTimeout(240_000);
  await installAuthRoutes(page, { signedIn: true });
  await installApi(page);
  await page.goto('/all');
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await openTicketBuilds(page);
    const close = page.getByRole('button', { name: 'Close activity' });
    await expect(close).toBeInViewport();
    await openRunningTicket(page, 'Forest backdrop');
    let dialog = page.getByRole('dialog', { name: 'Forest backdrop' });
    await expect(dialog.getByText('Painting the forest behind the blobs; the first stills are in.')).toBeVisible();
    await expect(dialog.getByText('Capturing stills')).toBeVisible();
    await expectMedia(dialog);
    await fits(page);
    await dialog.getByRole('button', { name: 'Close' }).click();
    await openClosedTicket(page, 'Blob trailer');
    dialog = page.getByRole('dialog', { name: 'Blob trailer' });
    await expect(dialog.getByText('#66 Merged')).toBeVisible();
    await expect(dialog.getByText('make it loop')).toBeVisible();
    await expectMedia(dialog);
    await fits(page);
    await dialog.getByRole('button', { name: 'Close' }).click();
    await close.click();
    await expect(page.getByRole('region', { name: 'Activity' })).toBeHidden();
  }
});

test('switches Activity views and opens a scheduled ticket’s conversation', async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  if (!isMobile) {
    await page.addInitScript(() => {
      let confirm = false;
      window.addEventListener('test:gamepad-confirm', () => {
        confirm = true;
        requestAnimationFrame(() => requestAnimationFrame(() => (confirm = false)));
      });
      Object.defineProperty(navigator, 'getGamepads', {
        value: () => [{ index: 0, axes: [0, 0, 0, 0], buttons: [{ pressed: confirm, value: Number(confirm) }] }],
      });
    });
  }
  await installAuthRoutes(page, { signedIn: true });
  // Exercise the ticket conversation. The filed-job chat is covered by the voice-check journey.
  await installApi(page, { hasFiledJob: false });
  await page.goto(`/all/activity?game=${gameId}`);

  const view = page.getByRole('group', { name: 'View' });
  const list = view.getByRole('button', { name: 'List' });
  const board = view.getByRole('button', { name: 'Board' });
  const timeline = view.getByRole('button', { name: 'Timeline' });
  const buildOrder = view.getByRole('button', { name: 'Build order' });
  const scope = page.getByRole('combobox', { name: 'Game', exact: true });
  const details = page.getByRole('complementary', { name: 'Ticket details' });
  await expect(list).toHaveAttribute('aria-pressed', 'true');
  await expect(scope).toHaveValue(gameId);
  await expect(page.getByText('Forest backdrop', { exact: true }).first()).toBeVisible();
  const card = page.getByRole('button', { name: /^Forest backdrop/ });
  const cardImage = (isMobile ? card : page.getByRole('row').filter({ has: card })).locator('img');
  await cardImage.scrollIntoViewIfNeeded();
  await expect
    .poll(() => cardImage.evaluate((element: HTMLImageElement) => element.naturalWidth), { timeout: 15_000 })
    .toBe(480);

  if (isMobile) {
    await board.tap();
  } else {
    const table = page.getByRole('table', { name: 'Blobs activity' });
    await expect(table.getByRole('columnheader', { name: 'Progress' })).toBeVisible();
    await expect(table.getByRole('columnheader', { name: 'Waits on' })).toHaveCount(0);
    const progress = table.getByRole('progressbar', { name: 'Forest backdrop progress' });
    await expect(progress).toHaveCSS('height', '10px');
    await page.getByRole('button', { name: /^Blob trailer/ }).click();
    const closed = page.getByRole('dialog', { name: 'Blob trailer' });
    await expect(closed).toBeVisible();
    await closed.getByRole('button', { name: 'Close', exact: true }).click();
    await board.focus();
    await page.evaluate(() => window.dispatchEvent(new Event('test:gamepad-confirm')));
  }
  await expect(board).toHaveAttribute('aria-pressed', 'true');
  const boardRegion = page.getByRole('region', { name: 'Activity board' });
  const columns = boardRegion.locator(':scope > .activity-board-column');
  const columnPages = page.getByRole('group', { name: 'Board columns' });
  if (isMobile) {
    const activeColumns = columnPages.getByRole('button', { name: 'In progress and In review' });
    await expect(columns).toHaveCount(2);
    await expect(activeColumns).toHaveAttribute('aria-pressed', 'true');
    await columnPages.getByRole('button', { name: 'Backlog and Todo' }).click();
    await expect(boardRegion.getByRole('region', { name: 'Todo', exact: true })).toBeVisible();
    await columnPages.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(columns).toHaveCount(1);
    await expect(boardRegion.getByRole('button', { name: /^Blob trailer/ })).toBeVisible();
    await activeColumns.click();
    await expect(columns).toHaveCount(2);
  } else {
    await expect(columns).toHaveCount(5);
    await expect(columnPages).toHaveCount(0);
    await expect(boardRegion.getByRole('region', { name: 'Done', exact: true })).toContainText('Blob trailer');
  }
  const [firstColumn, secondColumn] = await columns.evaluateAll((elements) =>
    elements.map((element) => ({
      top: element.getBoundingClientRect().top,
      left: element.getBoundingClientRect().left,
    })),
  );
  expect(firstColumn!.top).toBe(secondColumn!.top);
  expect(firstColumn!.left).toBeLessThan(secondColumn!.left);
  const working = boardRegion.getByRole('region', { name: 'In progress' });
  await expect(working).toContainText('Forest backdrop');
  if (!isMobile) {
    await working.getByRole('button', { name: /^Forest backdrop/ }).click();
    const focused = page.getByRole('dialog', { name: 'Forest backdrop' });
    await expect(focused).toBeVisible();
    await focused.getByRole('button', { name: 'Close', exact: true }).click();
  }

  await timeline.focus();
  await expect(timeline).toBeFocused();
  await timeline.press('Enter');
  await expect(timeline).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/view=gantt/);
  await expect(page.getByText('Phase 2', { exact: true })).toBeVisible();
  if (!isMobile) await expect(details.getByRole('heading', { name: 'Forest backdrop' })).toBeVisible();
  await page.getByRole('button', { name: /^Forest backdrop,/ }).click();
  if (!isMobile) {
    await page.setViewportSize({ width: 1024, height: 768 });
    const [headingBox, toolbarBox] = await Promise.all([
      page.getByRole('heading', { name: 'Activity', exact: true }).boundingBox(),
      view.boundingBox(),
    ]);
    expect(headingBox!.y + headingBox!.height).toBeLessThanOrEqual(toolbarBox!.y);
    await expect(details).toContainText('Blob trailer');
    await expect(details.getByRole('link', { name: 'Open the issue' })).toHaveAttribute(
      'href',
      'https://github.com/owner/blobs/issues/12',
    );
    await details.getByRole('button', { name: 'Open chat' }).click();
  }
  const conversation = page.getByRole('dialog', { name: 'Forest backdrop' });
  await expect(conversation.getByText('The first forest still is ready.')).toBeVisible();
  if (isMobile) await conversation.getByRole('button', { name: 'Ticket' }).click();
  await conversation.getByRole('button', { name: /^Forest backdrop/ }).click();
  await expect(conversation.getByRole('region', { name: 'Ticket timeline' })).toBeVisible();
  await expect(conversation.getByRole('button', { name: 'Reviews' })).toHaveCount(0);
  await conversation.getByRole('button', { name: isMobile ? 'Back' : 'Close', exact: true }).click();
  await expect(timeline).toHaveAttribute('aria-pressed', 'true');
  await buildOrder.click();
  await expect(buildOrder).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/view=build/);
  const buildOrderTicket = page.getByRole('region', { name: 'Wave 2' }).getByRole('button', {
    name: /^Forest backdrop/,
  });
  await expect(buildOrderTicket).toBeVisible();
  await expect(buildOrderTicket).toHaveCSS('color', 'rgb(242, 234, 214)');
  await expect(page.locator('.activity-build-graph svg > path[data-state="cleared"]')).toHaveAttribute(
    'marker-end',
    /-cleared\)$/,
  );
  await buildOrderTicket.click();
  await expect(conversation).toBeVisible();
  await conversation.getByRole('button', { name: isMobile ? 'Back' : 'Close', exact: true }).click();
  await list.click();
  await scope.selectOption('all');
  await expect(list).toHaveAttribute('aria-pressed', 'true');
  await expect(scope).toHaveValue('all');
  await expect(page.getByText('Forest backdrop', { exact: true }).first()).toBeVisible();
});

async function expectMedia(dialog: ReturnType<Page['getByRole']>) {
  const still = dialog.getByRole('img', { name: 'Forest still' });
  await expect.poll(() => still.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBe(480);
  await expect(dialog.locator('video')).toHaveAttribute(
    'src',
    '/blobs/sha256/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  );
  await expect(dialog.locator('audio')).toHaveAttribute(
    'src',
    '/blobs/sha256/cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
  );
}

async function fits(page: Page) {
  const body = page.locator('.ticket-detail-body');
  expect(await body.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
}
