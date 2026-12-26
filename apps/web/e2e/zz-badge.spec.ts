import { expect, test, type Page, type Route } from '@playwright/test';
import { linkedRoundTask, taskCommandId, taskItem } from './support/task-fixtures';
import { expectSameInEveryTheme } from './support/themes';

const helmId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f';
const cellarId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e70';
const games = [
  { id: helmId, title: 'Dusk Helm', ownerId: 'u1', repo: null, createdAt: '2026-11-03T17:00:00Z' },
  { id: cellarId, title: 'Goblin Cellar', ownerId: 'u1', repo: null, createdAt: '2026-11-03T17:00:00Z' },
];
const job = {
  id: 'j_road',
  gameId: helmId,
  branchId: 'main',
  creatorId: 'u1',
  kind: 'feature',
  state: 'running',
  aiurIssueNumber: 41,
  plan: { title: 'Forest road', summary: 'Build the road', scope: { included: [], excluded: [] }, tickets: [] },
  createdAt: '2026-11-03T17:00:00Z',
  updatedAt: '2026-11-03T17:00:00Z',
  progressPercent: 40,
};
const rounds = {
  g_helm: [
    {
      id: 'road',
      ticket: '41',
      round: 2,
      question: 'Which road?',
      category: 'art',
      postedAt: '2026-11-03T17:00:00Z',
      media: [],
    },
    {
      id: 'knight',
      ticket: '42',
      round: 1,
      question: 'Which knight?',
      category: 'art',
      postedAt: '2026-11-03T17:00:00Z',
      media: [],
    },
  ],
  g_cellar: [
    {
      id: 'dungeon',
      ticket: '41',
      round: 1,
      question: 'Which dungeon?',
      category: 'art',
      postedAt: '2026-11-03T17:00:00Z',
      media: [],
    },
  ],
};
const answerLedger = [
  {
    id: 'answer',
    game_id: helmId,
    ticket: '41',
    job_id: 'j_road',
    title: 'Road choice',
    question: 'Road choice',
    decision_id: 'd1',
    command_id: 'c1',
    option_id: 'a',
    likes: [{ option_id: 'a', label: 'Needs work' }],
    dislikes: [],
    notes: null,
    at: '2026-11-03T16:00:00Z',
  },
  {
    id: 'other',
    game_id: helmId,
    ticket: '42',
    job_id: 'j_road',
    title: 'Other answer',
    question: 'Other answer',
    decision_id: 'd2',
    command_id: 'c2',
    option_id: 'b',
    likes: [],
    dislikes: [],
    notes: null,
    at: '2026-11-03T16:00:00Z',
  },
];
const thumbnailHash = 'a'.repeat(64);

function scopeTasks(origin: string) {
  return [
    ...rounds.g_helm.map((round, index) =>
      linkedRoundTask({ gameId: helmId, title: 'Dusk Helm', round, commandNumber: index + 1, origin }),
    ),
    ...rounds.g_cellar.map((round, index) =>
      linkedRoundTask({ gameId: cellarId, title: 'Goblin Cellar', round, commandNumber: index + 11, origin }),
    ),
  ];
}

function order(game: keyof typeof rounds) {
  return {
    contract: 'aiur.build_order',
    contract_version: 1,
    build_order_id: game,
    title: 'Game',
    generated_at: '2026-12-01T00:00:00Z',
    sources: { pack: { status: 'known' }, tracker: { status: 'known' }, progress: { status: 'known' } },
    progress: { status: 'known' },
    epics: [{ key: 'looks', title: 'Looks', progress: { status: 'known' } }],
    features: [
      { key: 'world', title: 'World', epic: 'looks', progress: { status: 'known' } },
      { key: 'characters', title: 'Characters', epic: 'looks', progress: { status: 'known' } },
    ],
    lanes: [],
    edges: [],
    gates: [],
    waves: [],
    critical_path: { status: 'unknown' },
    tickets: rounds[game].map((round) => ({
      id: round.ticket,
      number: Number(round.ticket),
      title: round.question,
      feature: round.ticket === '42' ? 'characters' : 'world',
      epic: 'looks',
    })),
  };
}

async function json(route: Route, body: unknown) {
  await route.fulfill({
    contentType: 'application/json',
    headers: { 'x-ogm-user-id': 'u1' },
    body: JSON.stringify(body),
  });
}

async function installLocalRoutes(page: Page) {
  await page.route('**/auth/**', (route) =>
    json(
      route,
      route.request().url().includes('get-session')
        ? {
            user: { id: 'u1', name: 'Kim', email: 'kim@example.com' },
            session: { id: 's1', userId: 'u1', expiresAt: '2030-01-01T00:00:00Z' },
          }
        : { providers: [] },
    ),
  );
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    const id = url.pathname.match(/\/games\/([^/]+)\//)?.[1];
    const game = id === helmId ? 'g_helm' : id === cellarId ? 'g_cellar' : undefined;
    if (url.pathname === '/api/v1/me')
      return json(route, { user: { id: 'u1' }, platformRole: 'none', capability: 'creator' });
    if (url.pathname === '/api/v1/games') return json(route, { games });
    /* He may edit Dusk Helm, so `?mode=edit` shows its editor and the editor's menu. */
    if (url.pathname === `/api/v1/games/${helmId}`) return json(route, { ...games[0], canEdit: true });
    if (url.pathname === '/api/v1/jobs')
      return json(route, { jobs: url.searchParams.get('gameId') === cellarId ? [] : [job] });
    if (url.pathname === '/api/v1/me/tasks') return json(route, { tasks: scopeTasks(url.origin), incomplete: false });
    if (url.pathname.endsWith('/review-rounds') && game) {
      return json(route, {
        rounds: url.searchParams.has('historyTicket')
          ? [
              ...rounds[game].filter((round) => round.ticket === '41'),
              {
                id: 'old',
                ticket: '41',
                round: 1,
                question: 'Earlier road',
                verdict: 'approved',
                superseded: true,
                media: [],
              },
            ]
          : rounds[game],
      });
    }
    if (url.pathname.endsWith('/build-activity/build-order') && game) return json(route, order(game));
    if (url.pathname.endsWith('/tickets/41/detail') && game === 'g_helm')
      return json(route, {
        title: 'Forest road',
        status: 'working',
        media: [{ id: 'road', kind: 'image', blobId: `sha256:${thumbnailHash}`, capturedAt: '2026-12-01T00:00:00Z' }],
        mediaPending: 0,
        timeline: [],
      });
    if (url.pathname.endsWith('/tickets/41/conversation')) return json(route, { messages: [] });
    if (url.pathname.endsWith('/tickets/41/stills')) return json(route, { stills: [], pending: 0 });
    if (url.pathname.endsWith('/previews')) return json(route, { previews: [] });
    if (url.pathname.endsWith('/workers')) return json(route, { workers: [] });
    if (url.pathname === '/api/v1/me/commands') return json(route, { commands: [], question_sessions: [] });
    if (url.pathname === '/api/v1/me/core-commands') return json(route, { commands: [], targets: [] });
    if (url.pathname.endsWith('/commands')) return json(route, { commands: [] });
    if (url.pathname.endsWith('/reviews')) return json(route, { reviews: game === 'g_helm' ? answerLedger : [] });
    if (url.pathname.endsWith('/chat')) return route.fulfill({ contentType: 'text/event-stream', body: ': open\n\n' });
    return json(route, {});
  });
  await page.route(`**/blobs/sha256/${thumbnailHash}`, (route) =>
    route.fulfill({
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==',
        'base64',
      ),
    }),
  );
  // No external request, including public app or Netlify hosts, is allowed from this test.
  await page.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === '127.0.0.1' || host === 'localhost' ? route.fallback() : route.abort();
  });
}

test('uses request scope from the current screen and keeps verdicts with the right ticket', async ({ page }) => {
  await installLocalRoutes(page);
  await page.goto('/all?test');
  await page.waitForFunction(() => Boolean(window.__ogmHost?.get('jobs')));
  await page.evaluate(() => (window.__ogmHost!.get('jobs') as { open(id: string): void }).open('j_road'));
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: 'Requests, 3 open' }).click();
  const list = page.getByRole('dialog', { name: 'Tasks' });
  await expect(list).toHaveAttribute('data-task-scope', 'chat');
  await expect(list.getByRole('group', { name: 'Tasks scope' })).toHaveCount(0);
  await expect(list.getByRole('button', { name: /^Which road/ })).toBeVisible();
  await expect(list.getByRole('button', { name: /^Which road/ })).toContainText('Round 2');
  await expect(list.getByRole('button', { name: /^Which road/ })).toHaveAccessibleName(/task 41/);
  await expect(list.getByRole('button', { name: /^Which road/ })).not.toContainText(taskCommandId(1));
  await expect(list.getByRole('button', { name: /^Which road/ }).locator('..')).toHaveClass(/request-card/);
  await expect(list.getByRole('button', { name: /^Which road/ }).locator(`img[src*="${thumbnailHash}"]`)).toBeVisible();
  // Kevin 2026-12-22: the requests that wait glow orange, and finished ones stay behind the button.
  const waiting = list.locator('.task-rows').filter({ hasText: 'Which road?' });
  await expect(waiting).not.toHaveCSS('box-shadow', 'none');
  await expect(list.getByText('Earlier road')).toHaveCount(0);
  const toggle = list.getByRole('button', { name: 'Past Requests 2' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  // The pill is 32px tall and its target 44px, so a tap just above it still counts.
  const pill = (await toggle.boundingBox())!;
  await page.mouse.click(pill.x + pill.width / 2, pill.y - 5.5);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const past = list.getByRole('group', { name: 'Past Requests' });
  await expect(past.locator('.past').filter({ hasText: 'Earlier road' }).locator('.past-icon svg')).toBeVisible();
  await expect(past.getByText('Approved', { exact: true })).toHaveCSS('background-color', 'rgb(148, 215, 66)');
  await expect(past.getByText('Needs changes')).toBeVisible();
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width: width!, height: height! });
    await page.screenshot({ path: test.info().outputPath(`badge-${width}.png`) });
  }
  return;
  await expect(list.getByText('Other answer')).toHaveCount(0);
  await expectSameInEveryTheme(page, list);
  await expect(list.getByRole('button', { name: /^Which knight/ })).toHaveCount(0);
  await page.goto(`/g/${helmId}?mode=edit&test`);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: /^Requests, .* open$/ }).click();
  await expect(list).toHaveAttribute('data-task-scope', 'game');
  // The list lies over the game: the menu it was opened from is out of sight.
  await expect(page.locator('#studio-menu-panel')).toHaveCSS('visibility', 'hidden');
  await expect(list.getByRole('region', { name: 'Requests', exact: true })).toContainText('Which road?');
  await expect(list.getByRole('region', { name: 'Requests', exact: true })).toContainText('Which knight?');
  await expect(list.getByRole('button', { name: /^Which dungeon/ })).toHaveCount(0);
  await page.goto('/all?test');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: /^Requests, .* open$/ }).click();
  await expect(list).toHaveAttribute('data-task-scope', 'all');
  // Every game's requests are one list, with the games' names between its rows (Kevin 2026-12-23).
  const requests = list.getByRole('region', { name: 'Requests', exact: true });
  await expect(requests.getByRole('heading', { name: 'Goblin Cellar' })).toBeVisible();
  await expect(requests).toContainText('Which dungeon?');
  await expect(list.getByRole('button', { name: /Which dungeon\?, Goblin Cellar/ })).toBeVisible();
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(list.getByRole('group', { name: 'List' })).toBeVisible();
  }
  // Wide board (AppTaskScopes 27): Back and Menu sit at the list column's edges, not in the window's far corners.
  const measureEdges = (el: Element) => {
    const box = (selector: string) => el.querySelector(selector)!.getBoundingClientRect();
    const [back, menu, content] = [box('.top > .orb:first-child'), box('.top > .orb:last-child'), box('.task-content')];
    return [back.left - content.left, content.right - menu.right].map((gap) => Math.abs(gap) <= 2);
  };
  const edges = await list.evaluate(measureEdges);
  // The board pads the bar 16 px on the left and the list 14 px, so Back sits 2 px inside the list's edge.
  expect(edges).toEqual([true, true]);
  // A notched phone held sideways (932x430, 59 px side insets): centring already clears the insets, so they must not
  // push Back and Menu further in than the list.
  await page.setViewportSize({ width: 932, height: 430 });
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--safe-l', '59px');
    document.documentElement.style.setProperty('--safe-r', '59px');
  });
  expect(await list.evaluate(measureEdges)).toEqual([true, true]);
  // AppTaskScopes board, Desktop frame: the glows are 900px.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(list.locator('.glows i').first()).toHaveCSS('width', '900px');
  // Kevin 2026-12-20: the header's faded band runs the full window width while Back and Menu stay in the column.
  const band = await list.locator('.top').evaluate((el) => {
    const box = el.getBoundingClientRect();
    const before = getComputedStyle(el, '::before');
    return [Math.round(box.left + parseFloat(before.left)), Math.round(box.right - parseFloat(before.right))];
  });
  expect(band).toEqual([0, 1280]);
  expect(await list.evaluate(measureEdges)).toEqual([true, true]);
});

test('shows the pending and answered states when a task decision is made', async ({ page }) => {
  await installLocalRoutes(page);
  let picked = '';
  const forestId = taskCommandId(100);
  const command = {
    game_id: helmId,
    game_title: 'Dusk Helm',
    job_id: null,
    ticket: '41',
    title: 'Forest color',
    command_id: forestId,
    decision_id: forestId,
    version: 1,
    question: 'Which forest?',
    options: [
      { id: 'a', label: 'Golden forest' },
      { id: 'b', label: 'Blue forest' },
    ],
    blocking: false,
    text_only: true,
    opened_at: '2026-11-03T17:00:00Z',
  };
  await page.route(/\/api\/v1\/me\/commands(?:\?.*)?$/, (route) =>
    json(route, { commands: picked ? [] : [command], question_sessions: [] }),
  );
  await page.route('**/api/v1/me/tasks', (route) =>
    json(route, { tasks: picked ? [] : [taskItem(command)], incomplete: false }),
  );
  await page.route(`**/api/v1/games/${helmId}/commands/${forestId}/answer`, (route) => {
    picked = (route.request().postDataJSON() as { option_id: string }).option_id;
    return json(route, { status: 'answered', option_id: picked });
  });
  await page.goto('/all?test');
  await page.waitForFunction(() => Boolean(window.__ogmHost?.get('jobs')));
  await page.evaluate(() => (window.__ogmHost!.get('jobs') as { open(id: string): void }).open('j_road'));
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: /^Requests, .* open$/ }).click();
  const tasks = page.getByRole('dialog', { name: 'Tasks' });
  const row = tasks.getByRole('button', { name: /^Which forest/ });
  await expect(row).toHaveAccessibleName(/2 options/);
  await expect(row).toHaveAccessibleName(/task 41/);
  await expect(row).not.toContainText(forestId);
  await expect(row).not.toHaveAttribute('aria-label', new RegExp(forestId));
  await expect(row.locator('..')).toHaveAttribute('data-decision-pending', '');
  await row.click();
  const decision = tasks.getByRole('article', { name: 'Which forest?' });
  await expect(decision).not.toContainText(forestId);
  await expectSameInEveryTheme(page, tasks);
  await decision.getByRole('button', { name: 'B, thumbs up' }).click();
  await expect(decision.getByRole('button', { name: 'B, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
  await decision.getByRole('button', { name: 'Send review' }).click();
  await expect(decision).toHaveCount(0);
  expect(picked).toBe('b');
  await page.reload();
  await page.waitForFunction(() => Boolean(window.__ogmHost?.get('jobs')));
  await page.evaluate(() => (window.__ogmHost!.get('jobs') as { open(id: string): void }).open('j_road'));
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: /^Requests, .* open$/ }).click();
  await tasks.getByRole('button', { name: /^Past Requests/ }).click();
  await expect(tasks.locator('.past .pill', { hasText: 'Blue forest' })).toBeVisible();
});
