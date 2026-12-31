import type { AppFixture } from './parity-app-logo.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };
const DAY = Date.parse('2026-12-01T09:00:00Z');
/** The timeline's axis runs from 9:00 to 18:00; the board places everything on it in percent. */
const at = (percent: number) => new Date(DAY + percent * 0.09 * 3_600_000).toISOString();

/** Activity.dc.html: [ticket, title, phase, wave, status, percent, start, width, hours, waits for] */
type Row = [number, string, number, number, string, number, number, number, number, number?];
const ROWS: Row[] = [
  [8, 'Hero base bodies', 1, 1, 'done', 100, 0, 16, 2],
  [9, 'Roadside camp', 1, 1, 'done', 100, 4, 18, 3],
  [1012, 'Warmer torches', 2, 1, 'running', 30, 44, 32, 2],
  [22, 'First half playable', 2, 2, 'running', 40, 30, 46, 6, 8],
  [41, 'Forest road', 2, 2, 'running', 55, 24, 44, 4, 9],
  [969, 'Dusk and torch', 2, 2, 'running', 80, 18, 40, 2, 9],
  [51, 'Cave entrance', 3, 3, 'queued', 0, 78, 22, 3, 22],
  [52, 'Boss door', 3, 3, 'queued', 0, 80, 20, 3, 22],
  [44, 'Merchant stall', 2, 3, 'queued', 0, 70, 18, 2, 41],
];
const known = { status: 'known' };
const plan = (backlog: number[], first?: number) => ({
  contract: 'aiur.build_order',
  contract_version: 1,
  build_order_id: 'plan',
  title: 'First half playable',
  generated_at: '2026-12-01T12:00:00Z',
  sources: { pack: known, tracker: known, progress: known },
  progress: { ...known, total: 9, done: 2, open: 7, failed: 0, percent: 45, by_status: { running: 3 } },
  ...{ epics: [], features: [], lanes: [], gates: [] },
  edges: ROWS.flatMap(([from, , , , , , , , , to]) =>
    to
      ? [{ kind: 'depends_on', from: `${from}`, to: `${to}`, state: to === 8 || to === 9 ? 'cleared' : 'blocking' }]
      : [],
  ),
  waves: [1, 2, 3].map((index) => ({
    index,
    tickets: ROWS.filter((row) => row[3] === index)
      .sort(([a], [b]) => Number(b === first) - Number(a === first))
      .map(([id]) => `${id}`),
  })),
  critical_path: { ...known, tickets: ['8', '22', '51'], hours: 7 },
  tickets: ROWS.map(([number, title, phase, wave, status, percent, start, width, hours]) => ({
    ...{ id: `${number}`, number, title, phase, wave, estimate_hours: hours, progress_percent: percent },
    ...{ kind: 'task', status: backlog.includes(number) ? 'planned' : status },
    ...{ started_at: at(start), ended_at: at(start + width) },
  })),
});

/** The other views of Activity.dc.html, from the list's answers and one plan. */
export function planFixtures(get: Record<string, unknown>): Record<string, AppFixture> {
  const game = '/api/v1/games/activity';
  const { workers } = get[`${game}/workers`] as { workers: { ticket: string }[] };
  const view = (name: string, ready: string, backlog: number[] = [], now?: string, first?: number): AppFixture => ({
    head: 'h1',
    post: {},
    get: {
      ...get,
      [`${game}/workers`]: { workers: workers.filter(({ ticket }) => !backlog.includes(Number(ticket))) },
      [`${game}/build-order/plan`]: plan(backlog, first),
    },
    async arrive(page: Page) {
      await page.getByText('Loading activity…').waitFor({ state: 'hidden', ...timeout });
      await page.waitForLoadState('networkidle', timeout);
      // Pictures come three tasks at a time; the boards show them all.
      const more = page.getByRole('button', { name: 'More artifacts' });
      while (await more.isVisible()) {
        await more.click(timeout);
        await page.waitForLoadState('networkidle', timeout);
      }
      if (now) await page.clock.setFixedTime(now);
      await page.getByRole('button', { name, exact: true }).click(timeout);
      await page.locator(ready).first().waitFor(timeout);
      await page.waitForLoadState('networkidle', timeout);
      await page.mouse.move(0, 0);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    },
  });
  return {
    // The lists' boards queue Merchant stall first; the build order's boards draw it last in its wave.
    activity: view('List', '.activity-list', [], undefined, 44),
    // The board keeps two tasks that nobody has queued yet in its backlog.
    'activity-board': view('Board', '.activity-board', [44, 52]),
    'activity-timeline': view('Timeline', '.activity-timeline-now', [], at(52)),
    'activity-build-order': view('Build order', '.activity-build-graph'),
  };
}
