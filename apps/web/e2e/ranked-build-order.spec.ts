import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';

// #4797, #4809: Build order and the running tasks through Aiur's packages, beside today's view. All steps are invented.
// CI builds without the switches, so this runs where both are set.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const step = (number: number, title: string, status: string, needs: number[] = []) => ({
  id: String(number),
  number,
  title,
  status,
  wave: 1,
  needs: needs.map(String),
  closed: status === 'done' || status === 'closed',
  ...(status === 'done' && { landed: true }),
});
const tickets = [
  step(10, 'Pond', 'done'),
  step(11, 'Jump task', 'running', [10]),
  step(13, 'Ending scene', 'queued', [11, 12]),
  step(12, 'Leaves', 'queued', [11]),
  step(14, 'Sounds', 'closed'),
  step(15, 'Title screen', 'queued', [14]),
];
const notes = ['Waits for Jump task', 'Waits for Leaves', 'Waits for Jump task', 'Sounds was closed, not finished'];

function plan() {
  const known = { status: 'known', observed_at: new Date().toISOString() };
  return {
    contract: 'aiur.build_order',
    contract_version: 1,
    build_order_id: 'plan',
    title: 'Pond',
    generated_at: known.observed_at,
    access_generation: 'a',
    sources: { pack: known, tracker: known, progress: known },
    progress: { ...known, total: 6, done: 1, open: 4, failed: 0, percent: 17, by_status: { running: 1 } },
    epics: [],
    features: [],
    lanes: [],
    gates: [],
    edges: [],
    critical_path: { status: 'unknown' },
    waves: [{ index: 1, tickets: tickets.map(({ id }) => id) }],
    tickets,
  };
}

async function mockGame(page: Page) {
  const worker = (ticket: string, title: string, state: string, percent: number | null) => ({
    ticket,
    title,
    state,
    percent,
    generation: '1',
  });
  const answers: Record<string, () => unknown> = {
    '/jobs': () => ({ jobs: [] }),
    '/games': () => ({ games: [{ id: 'g_1', title: 'Pond', ownerId: 'u1' }] }),
    '/games/g_1/build-order': () => ({ features: [], plan: 'plan', source: 'off', access_generation: 'a' }),
    '/games/g_1/build-order/plan': plan,
    '/games/g_1/workers': () => ({
      access_generation: 'a',
      revision: 'r1',
      workers: [worker('11', 'Jump task', 'in-progress', 40), worker('12', 'Leaves', 'queued', null)],
    }),
  };
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    if (path.endsWith('/tickets/completed')) return route.fulfill({ json: { tickets: [] } });
    if (path.endsWith('/detail')) return route.fulfill({ json: { media: [], timeline: [] } });
    if (path.endsWith('/review-rounds')) return route.fulfill({ json: { rounds: [] } });
    return route.fulfill({ json: answers[path]?.() ?? {}, headers: { date: new Date().toUTCString() } });
  });
  await installAuthRoutes(page, { signedIn: true });
}

test('with Aiur’s packages Build order says what a step waits for, and today’s view stands in when they fail', async ({
  page,
  isMobile,
}, info) => {
  // eslint-disable-next-line no-restricted-properties
  const { VITE_RANKED_BUILD_ORDER, VITE_AIUR_RUNNING_WORK } = process.env;
  test.skip(
    VITE_RANKED_BUILD_ORDER !== '1' || VITE_AIUR_RUNNING_WORK !== '1',
    'requires a build with both switches on',
  );
  test.skip(!isMobile, 'sets its own three sizes');
  await mockGame(page);
  const chunks = /\/(compareOrder|selection)-[^/]*\.js$/;
  const loaded = new Set<string>();
  page.on('requestfinished', (request) => {
    const name = chunks.exec(request.url())?.[1];
    if (name) loaded.add(name);
  });
  const titles = page.locator('.ogm-work-card-title');
  const waits = page.locator('.activity-build-note');
  const order = async () => {
    await page.goto('/all/activity?game=g_1&view=build');
    await expect(titles).toHaveCount(6);
  };
  const ranked = async () => {
    await order();
    await expect(waits).toHaveText(notes);
    await expect(titles).toHaveText(tickets.map(({ title }) => title));
  };
  const running = async () => {
    await page.goto('/all/activity?game=g_1');
    await expect(titles.first()).toBeVisible();
    return page.locator('.ogm-work-card').allInnerTexts();
  };

  for (const [width, height] of [
    [390, 844],
    [844, 390],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    await ranked();
    // Every line fits the screen, and a tap on one brings the step that it names.
    for (const box of await waits.evaluateAll((all) => all.map((note) => note.getBoundingClientRect().toJSON()))) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
    }
    await page.screenshot({ path: info.outputPath(`order-${width}x${height}.png`) });
    await waits.last().click();
    await expect(titles.nth(4)).toBeInViewport();
  }
  const withPackage = await running();
  expect([...loaded].sort()).toEqual(['compareOrder', 'selection']);

  // The packages can't be loaded: today's view, with every step and every running task.
  await page.route(chunks, (route) => route.abort());
  await order();
  await expect(waits).toHaveCount(0);
  expect((await titles.allTextContents()).sort()).toEqual(tickets.map(({ title }) => title).sort());
  expect(await running()).toEqual(withPackage);

  // And back again once they load.
  await page.unroute(chunks);
  await ranked();
});
