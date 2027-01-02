import { expect, test, type Locator, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

// Kevin on #2598, December 22: "queued and parked at bottom left like working, title in same position. always show
// progress bars and percent. N/A if an error occurred". Build order's wave labels stand above the first task, and its
// head has only two numbers.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const sizes = [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 1440, height: 900 },
];
const task = (id: string, title: string, status: string, waitsOn?: string) => ({ id, title, status, waitsOn });
const waves = [
  [task('9', 'Roadside camp', 'done'), task('1012', 'Warmer torches', 'running')],
  [task('41', 'Forest road', 'running', '9'), task('22', 'First half playable', 'running', '9')],
  [task('51', 'Cave entrance', 'queued', '22'), task('44', 'Merchant stall', 'queued', '41')],
];
const known = { status: 'known' };
const plan = {
  contract: 'aiur.build_order',
  contract_version: 1,
  build_order_id: 'plan',
  title: 'First half playable',
  generated_at: '2026-12-22T09:00:00Z',
  sources: { pack: known, tracker: known, progress: known },
  progress: { ...known, total: 6, done: 1, open: 5, failed: 0, percent: 38, by_status: { running: 3 } },
  epics: [],
  features: [],
  lanes: [],
  gates: [],
  critical_path: { ...known, hours: 6, tickets: ['9', '22', '51'] },
  waves: waves.map((tasks, index) => ({ index: index + 1, tickets: tasks.map(({ id }) => id) })),
  edges: waves
    .flat()
    .flatMap(({ id, waitsOn }) =>
      waitsOn ? [{ kind: 'depends_on', from: id, to: waitsOn, state: waitsOn === '9' ? 'cleared' : 'blocking' }] : [],
    ),
  tickets: waves.flat().map(({ id, title, status }) => ({
    id,
    number: Number(id),
    title,
    status,
    estimate_hours: 2,
    progress_percent: 0,
    started_at: '2026-12-22T09:00:00Z',
    ended_at: '2026-12-22T12:00:00Z',
  })),
};

async function openActivity(page: Page, view: 'list' | 'kanban' | 'build' | 'gantt') {
  await page.setViewportSize(sizes[0]!);
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  const game = '**/api/v1/games/dusk-helm';
  const answers: [string, object][] = [
    ['**/api/v1/games', { games: [{ id: 'dusk-helm', title: 'Dusk Helm', ownerId: 'u1' }] }],
    ['**/api/v1/jobs?*', { jobs: [] }],
    [
      `${game}/workers?activity=1`,
      {
        workers: [
          { ticket: '41', title: 'Forest road', state: 'in-progress', percent: 55, last: 'Placing tree clusters' },
          {
            ...{ ticket: '1012', title: 'Warmer torches', state: 'in-progress', percent: null, source: 'unknown' },
            activeAt: new Date(Date.now() - 130_000).toISOString(),
          },
          { ticket: '22', title: 'First half playable', state: 'in-progress', percent: null, source: 'failed' },
          { ticket: '969', title: 'Dusk and torch', state: 'human-review', percent: 80 },
          { ticket: '51', title: 'Cave entrance', state: 'queued', percent: null },
          { ticket: '44', title: 'Merchant stall', state: 'queued', percent: null },
          { ticket: '60', title: 'Old bridge', state: 'parked', percent: 40 },
          { ticket: '61', title: 'Rope ladder', state: 'parked', percent: null },
        ],
      },
    ],
    [`${game}/tickets/completed`, { tickets: [] }],
    [`${game}/tickets/*/detail?activity=1`, { media: [] }],
    [`${game}/review-rounds?*`, { rounds: [] }],
    [`${game}/build-order`, view === 'build' || view === 'gantt' ? { features: ['plan'] } : { features: [] }],
    [`${game}/build-order/plan`, plan],
  ];
  for (const [url, json] of answers) await page.route(url, (route) => route.fulfill({ json }));
  await page.goto(`/all/activity?game=dusk-helm&view=${view}`);
}

/** Where the parts of a task's card stand inside it, in tenths of a pixel. The Board centres its titles and labels. */
const places = (card: Locator, centred: boolean) =>
  card.evaluate((element, centred) => {
    const outer = element.getBoundingClientRect();
    const place = (selector: string, from: 'left' | 'middle' | 'right') => {
      const part = element.querySelector(selector);
      if (!part) return null;
      const box = part.getBoundingClientRect();
      const along = {
        left: box.left - outer.left,
        middle: (box.left + box.right) / 2 - outer.left,
        right: outer.right - box.right,
      };
      const gaps = [along[from], box.top - outer.top, outer.bottom - box.bottom];
      return [...gaps.map((gap) => Math.round(gap * 10) / 10), getComputedStyle(part).font];
    };
    return {
      title: place('.ogm-work-card-title', 'left'),
      state: place('.ogm-glass-status', centred ? 'middle' : 'left'),
      bar: place('.ogm-glass-progress', 'left'),
      percent: place('.ogm-work-card-percent, .activity-number', 'right'),
    };
  }, centred);

// The pages of the Board on a narrow screen, with their open tasks.
const pages = [
  [
    'In progress and In review',
    ['Forest road', 'Working', '55%', '55'],
    ['Warmer torches', 'Working', '0%', '0', 'Active 2 min. ago'],
    ['First half playable', 'Working', 'N/A', '0'],
    ['Dusk and torch', 'Waiting on you', '80%', '80'],
  ],
  [
    'Backlog and Todo',
    ['Cave entrance', 'Queued', '0%', '0'],
    ['Merchant stall', 'Queued', '0%', '0'],
    ['Rope ladder', 'Parked', '0%', '0'],
    ['Old bridge', 'Parked', '40%', '40'],
  ],
] as const;

for (const view of ['list', 'kanban'] as const)
  test(`every open task has its title, bar, percent and state where a working one has them: ${view}`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'this case sets its own viewport sizes');
    await openActivity(page, view);
    for (const size of sizes) {
      await test.step(`${size.width}x${size.height}`, async () => {
        await page.setViewportSize(size);
        const narrow = size.width < 1000;
        const table = view === 'list' && !narrow;
        const first: Record<string, Awaited<ReturnType<typeof places>>> = {};
        for (const [columns, ...tasks] of pages) {
          if (view === 'kanban' && narrow) await page.getByRole('button', { name: columns }).click();
          for (const [title, state, percent, filled, active] of tasks) {
            const task = page.getByRole(table ? 'row' : 'button', { name: new RegExp(title) });
            // The board's columns name these two states, so its cards don't (ActivityBoard.dc.html).
            const named = view === 'kanban' && (state === 'Working' || state === 'Waiting on you');
            await expect(task.locator('.ogm-glass-status')).toHaveText(named ? [] : [table && active ? active : state]);
            // A card says it beside its state (#5195). The board's cards have no place for it.
            if (active) await (view === 'list' ? expect(task) : expect(task).not).toContainText(active);
            await expect(task.locator('.ogm-work-card-percent, .activity-number')).toHaveText(percent);
            await expect(task.locator('.ogm-glass-progress')).toHaveAttribute('aria-valuenow', filled);
            const group = named ? 'named' : 'labelled';
            first[group] ??= await places(task, view === 'kanban');
            expect(await places(task, view === 'kanban'), title).toEqual(first[group]);
          }
        }
        // An empty bar shows only by its edge.
        const empty = page.getByRole('progressbar', { name: 'Cave entrance progress', includeHidden: true });
        await expect(empty).toHaveCSS('box-shadow', /inset/);
      });
    }
  });

for (const [view, name] of [
  ['list', 'Completed work'],
  ['gantt', 'Unscheduled progress'],
] as const)
  test(`the bar over all tasks shows by its edge too: ${view}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one browser is enough for a style');
    await openActivity(page, view);
    await expect(page.getByRole('progressbar', { name })).toHaveCSS('box-shadow', /inset/);
  });

test('the stripes of a waiting task begin at its edge, as on the board of the Timeline', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one browser is enough for a style');
  await openActivity(page, 'gantt');
  await expect(page.locator('.ogm-glass-timeline-span[data-blocked]')).toHaveCount(2);
  await expect(page.locator('.ogm-glass-timeline-span[data-blocked]').first()).toHaveCSS(
    'background-origin',
    'border-box',
  );
});

test('the game picker has the arrow of its board', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'this case sets its own viewport sizes');
  await openActivity(page, 'list');
  for (const size of sizes) {
    await page.setViewportSize(size);
    const arrow = await page.locator('.activity-toolbar .ogm-glass-select').evaluate((picker) => {
      const { width, height, right, maskImage } = getComputedStyle(picker, '::before');
      return { width, height, right, drawn: maskImage.includes('M6 9l6 6 6-6') };
    });
    expect(arrow).toEqual({ width: '18px', height: '18px', right: size.width < 1000 ? '12px' : '14px', drawn: true });
  }
});

test('Build order heads its waves with two bare numbers and a centred label above the first task', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'this case sets its own viewport sizes');
  await openActivity(page, 'build');
  for (const size of sizes) {
    await test.step(`${size.width}x${size.height}`, async () => {
      await page.setViewportSize(size);
      await expect(
        page.locator('.activity-build-metrics dl > div:visible, dl.activity-build-metrics > div'),
      ).toHaveText(['Complete38%', 'Total6']);
      await expect(page.locator('.ogm-glass-pane dl')).toHaveCount(0);

      for (const name of ['Wave 1', 'Wave 2', 'Wave 3']) {
        const gaps = await page.getByRole('region', { name }).evaluate((wave) => {
          const label = wave.querySelector('h3')!;
          const words = document.createRange();
          words.selectNodeContents(label.firstChild!);
          const pill = label.getBoundingClientRect();
          const text = words.getBoundingClientRect();
          const count = label.querySelector('.ogm-glass-tag')!.getBoundingClientRect();
          const parts = [...label.children]
            .map((part) => part.getBoundingClientRect())
            .filter(({ width }) => width > 0);
          const card = wave.querySelector('.ogm-work-card')!.getBoundingClientRect();
          const middle = ({ top, bottom }: DOMRect) => (top + bottom) / 2;
          return {
            start: pill.left - card.left,
            above: card.top - pill.bottom,
            sides: text.left - pill.left - (pill.right - parts.at(-1)!.right),
            words: middle(text) - middle(pill),
            count: middle(count) - middle(pill),
          };
        });
        expect(gaps.start).toBeCloseTo(0, 1);
        expect(gaps.above).toBeGreaterThanOrEqual(10);
        for (const off of [gaps.sides, gaps.words, gaps.count]) expect(Math.abs(off)).toBeLessThanOrEqual(0.5);
      }
    });
  }
});
