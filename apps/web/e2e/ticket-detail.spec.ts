import { readFileSync } from 'node:fs';

import { expect, test, type Page, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { openClosedTicket, openRunningTicket, openTicketBuilds } from '../../../packages/gm-cli/src/qa-review-checks';
import { openChat } from '../../../packages/gm-cli/src/qa-voice-e2e';

// Kevin opens the hammer, taps a running ticket and a closed one, and sees each one's summary, status, media and
// timeline on his phone (#873). The API's ticket detail is mocked in the shape services/api answers.
const gameId = 'g_87300000-0000-4000-8000-000000000001';
const MP4 = readFileSync(new URL('./fixtures/tiny.mp4', import.meta.url));
const STILL = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270" viewBox="0 0 480 270">
  <rect width="480" height="270" fill="#3c3836"/><ellipse cx="240" cy="190" rx="150" ry="46" fill="#689d6a"/>
</svg>`;
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 820, height: 1180 },
  { width: 1180, height: 820 },
];

const detail = (ticket: string, running: boolean) => ({
  ticket,
  title: running ? 'Forest backdrop' : 'Blob trailer',
  status: running ? 'working' : 'done',
  phase: running ? 'work' : null,
  running,
  activity: running ? 'Capturing stills' : null,
  summary: running
    ? 'Painting the forest behind the blobs; the first stills are in.'
    : 'The trailer loops now and shipped after your second look.',
  issueUrl: `https://github.com/owner/blobs/issues/${ticket}`,
  pr: running ? null : { number: 66, url: 'https://github.com/owner/blobs/pull/66', state: 'merged', ci: 'passed' },
  mediaPending: 0,
  media: [
    {
      id: 's',
      kind: 'image',
      blobId: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      caption: 'Forest still',
    },
    {
      id: 'c',
      kind: 'video',
      blobId: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      caption: 'Opening cut',
    },
    {
      id: 'a',
      kind: 'audio',
      blobId: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
      caption: null,
    },
  ],
  timeline: [
    { at: '2026-11-17T09:00:00Z', kind: 'round_started', label: 'Round 1 started', quote: null },
    { at: '2026-11-17T10:00:00Z', kind: 'creator_verdict', label: 'Needs changes', quote: 'make it loop' },
    ...(running ? [] : [{ at: '2026-11-17T12:00:00Z', kind: 'pr_merged', label: null, quote: null }]),
  ],
});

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
    await closed.getByRole('button', { name: 'Close' }).click();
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
    await focused.getByRole('button', { name: 'Close' }).click();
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
  await conversation.getByRole('button', { name: 'Reviews' }).click();
  await expectMedia(conversation);
  await conversation.getByRole('button', { name: 'Close' }).click();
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
  await conversation.getByRole('button', { name: 'Close' }).click();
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

async function installApi(page: Page, { hasFiledJob = true } = {}) {
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/notifications/stream')
      return route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
    if (path === '/api/v1/me') return json(route, { user: { id: 'u1' }, platformRole: 'none', capability: 'creator' });
    if (path === '/api/v1/games')
      return json(route, {
        games: [{ id: gameId, ownerId: 'u1', title: 'Blobs', repo: null, createdAt: '2026-11-01' }],
      });
    if (path === `/api/v1/games/${gameId}/workers`)
      return json(route, { workers: [{ ticket: '12', title: 'Forest backdrop', percent: 40, etaSeconds: null }] });
    if (path === `/api/v1/games/${gameId}/build-order`) return json(route, { features: ['forest'] });
    if (path === `/api/v1/games/${gameId}/build-order/forest`)
      return json(route, {
        contract: 'aiur.build_order',
        contract_version: 1,
        build_order_id: 'forest',
        title: 'Forest',
        generated_at: '2026-11-17T12:00:00Z',
        sources: { pack: { status: 'known' }, tracker: { status: 'known' }, progress: { status: 'known' } },
        progress: { status: 'known', total: 2, done: 1, percent: 50 },
        epics: [],
        features: [],
        lanes: [],
        gates: [],
        waves: [
          { index: 1, label: 'Wave 1', tickets: ['11'] },
          { index: 2, label: 'Wave 2', tickets: ['12'] },
        ],
        critical_path: { status: 'known', hours: 2, tickets: ['11', '12'] },
        edges: [{ kind: 'depends_on', from: '12', to: '11', state: 'cleared' }],
        tickets: [
          {
            id: '11',
            number: 11,
            title: 'Blob trailer',
            phase: 1,
            status: 'done',
            progress_percent: 100,
            started_at: '2026-11-17T08:00:00Z',
            ended_at: '2026-11-17T09:00:00Z',
          },
          {
            id: '12',
            number: 12,
            title: 'Forest backdrop',
            phase: 2,
            status: 'running',
            progress_percent: 40,
            started_at: '2026-11-17T09:00:00Z',
            estimate_hours: 2,
          },
        ],
      });
    if (path === `/api/v1/games/${gameId}/tickets/12/conversation`)
      return json(route, {
        workerState: 'running',
        workerUnavailable: false,
        messages: [{ text: 'The first forest still is ready.' }],
      });
    if (path === `/api/v1/games/${gameId}/tickets/completed`)
      return json(route, {
        tickets: [
          {
            ticket: '11',
            title: 'Blob trailer',
            outcome: 'Completed',
            closedAt: '2026-11-17T12:00:00Z',
            url: 'https://github.com/owner/blobs/issues/11',
            jobId: null,
          },
        ],
      });
    if (path === `/api/v1/games/${gameId}/tickets/12/detail`) return json(route, detail('12', true));
    if (path === `/api/v1/games/${gameId}/tickets/11/detail`) return json(route, detail('11', false));
    if (/\/(commands|previews|review-rounds)$/.test(path))
      return json(route, { commands: [], previews: [], rounds: [] });
    if (path === '/api/v1/jobs')
      return json(route, {
        jobs: hasFiledJob
          ? [
              {
                id: 'j_12',
                gameId,
                creatorId: 'u1',
                aiurIssueNumber: 12,
                state: 'filed',
                plan: { title: 'Forest backdrop', summary: '', scope: { included: [], excluded: [] }, tickets: [] },
                updatedAt: '2026-11-17T12:00:00Z',
              },
            ]
          : [],
      });
    if (path.startsWith('/api/v1/jobs')) return json(route, { messages: [] });
    return json(route, { error: 'not_mocked', path }, 404);
  });
  await page.route('**/blobs/sha256/*', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
      return route.fulfill({ contentType: 'image/svg+xml', body: STILL });
    if (name === 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')
      return route.fulfill({ contentType: 'video/mp4', body: MP4 });
    return route.fulfill({ contentType: 'audio/mpeg', body: Buffer.alloc(0) });
  });
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}
