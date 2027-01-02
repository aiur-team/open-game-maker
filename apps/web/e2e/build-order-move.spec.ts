import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';

// #4852, board build-order-move: the pencil shows a handle at each step of the plan, and dragging one moves its step.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const titles: Record<number, [title: string, status: string, percent?: number]> = {
  8: ['Hero base bodies', 'done'],
  9: ['Roadside camp', 'done'],
  22: ['First half playable', 'running', 40],
  41: ['Forest road', 'running', 55],
  1012: ['Warmer torches', 'running', 30],
  51: ['Cave entrance', 'queued'],
  52: ['Boss door', 'queued'],
  44: ['Merchant stall', 'queued'],
};
const known = { status: 'known' };

async function openPlan(page: Page) {
  let steps = [8, 9, 22, 41, 1012, 51, 52, 44];
  const plan = () => ({
    contract: 'aiur.build_order',
    contract_version: 1,
    build_order_id: 'plan',
    title: 'Dusk Helm',
    generated_at: '2027-01-02T09:00:00Z',
    sources: { pack: known, tracker: known, progress: known },
    progress: { ...known, total: 8, done: 2, open: 6, failed: 0, percent: 25, by_status: { running: 3 } },
    epics: [],
    features: [],
    lanes: [],
    gates: [],
    edges: [],
    critical_path: { status: 'unknown' },
    waves: [{ index: 1, tickets: steps.map(String) }],
    tickets: steps.map((number) => {
      const [title, status, progress_percent] = titles[number]!;
      return { id: String(number), number, title, status, progress_percent, wave: 1 };
    }),
  });
  const answers: Record<string, () => unknown> = {
    '/games': () => ({ games: [{ id: 'dusk-helm', title: 'Dusk Helm', ownerId: 'u1' }] }),
    '/games/dusk-helm/build-order': () => ({ features: [], plan: 'plan', source: 'off', access_generation: 'a' }),
    '/games/dusk-helm/build-order/plan': plan,
    '/games/dusk-helm/workers': () => ({ workers: [] }),
    '/jobs': () => ({ jobs: [] }),
  };
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    if (path === '/games/dusk-helm/build-order/plan/move') {
      const { step, before } = route.request().postDataJSON() as { step: number; before: number | null };
      const rest = steps.filter((each) => each !== step);
      rest.splice(before === null ? rest.length : rest.indexOf(before), 0, step);
      steps = rest;
      return route.fulfill({ json: { steps } });
    }
    if (path.endsWith('/tickets/completed')) return route.fulfill({ json: { tickets: [] } });
    if (path.endsWith('/detail')) return route.fulfill({ json: { media: [], timeline: [] } });
    if (path.endsWith('/review-rounds')) return route.fulfill({ json: { rounds: [] } });
    return route.fulfill({ json: answers[path]?.() ?? {} });
  });
  await installAuthRoutes(page, { signedIn: true });
  await page.goto('/all/activity?game=dusk-helm&view=build');
  return () => steps;
}

for (const size of [
  { width: 390, height: 844, columns: 1 },
  { width: 844, height: 390, columns: 3 },
  { width: 1440, height: 900, columns: 3 },
])
  test(`a maker moves a step of the plan at ${size.width}x${size.height}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'this case sets its own viewport sizes');
    await page.setViewportSize(size);
    const kept = await openPlan(page);
    const pencil = page.getByRole('button', { name: 'Change the order' });
    await expect(pencil).toBeVisible();
    await page.screenshot({ path: info.outputPath('order.png') });
    await pencil.click();
    const handle = page.getByRole('button', { name: 'Move Cave entrance' });
    const { x: left } = (await page.getByRole('button', { name: 'Move Hero base bodies' }).boundingBox())!;
    const places = await page
      .locator('.ogm-glass-grip')
      .evaluateAll((all) => all.map((each) => each.getBoundingClientRect().left));
    expect(new Set(places).size).toBe(size.columns);
    expect(left).toBeGreaterThanOrEqual(0);

    await handle.scrollIntoViewIfNeeded();
    const from = (await handle.boundingBox())!;
    const target = (await page.getByRole('button', { name: 'Move Forest road' }).boundingBox())!;
    await page.mouse.move(from.x + 22, from.y + 22);
    await page.mouse.down();
    await page.mouse.move(target.x + 30, target.y + 22, { steps: 12 });
    await expect(handle).toHaveAttribute('aria-pressed', 'true');
    await page.screenshot({ path: info.outputPath('moving.png') });
    await page.mouse.up();

    await expect.poll(kept).toEqual([8, 9, 22, 51, 41, 1012, 52, 44]);
    await page.reload();
    await expect(page.locator('.ogm-work-card-title')).toHaveText(kept().map((step) => titles[step]![0]));
  });
