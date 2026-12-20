import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

// #3518: a finished task with several runs and no creator messages opens at its newest line on a phone, scrolls back
// to the start a page at a time, and a running task adds lines without a reload.
test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' });

type Line = { id: string; at: string; text: string; kind?: 'step' };

// Three runs of 50 lines: a start step, agent messages with a step between each, and a finish step.
function story(): Line[] {
  const lines: Line[] = [];
  for (const run of [1, 2, 3]) {
    const at = (minute: number) => `2026-12-18T1${run}:${String(minute).padStart(2, '0')}:00.000Z`;
    lines.push({
      id: `r${run}-start`,
      at: at(0),
      kind: 'step',
      text: run === 1 ? 'Started work' : 'Picked up the work again',
    });
    for (let index = 1; index <= 48; index += 1)
      lines.push(
        index % 3 === 0
          ? { id: `r${run}-${index}`, at: at(index), kind: 'step', text: `Read src/jump-${index}.ts` }
          : { id: `r${run}-${index}`, at: at(index), text: `Run ${run}: message ${index}` },
      );
    lines.push({ id: `r${run}-end`, at: at(59), kind: 'step', text: 'Finished this run' });
  }
  return lines;
}

test('a finished task opens at its newest line and scrolls back to the start', async ({ page }, info) => {
  info.setTimeout(180_000);
  const lines = story();
  let live: Line[] = [];
  await page.route('**/api/v1/**', (route) => route.fulfill({ json: {} }));
  await page.route('**/api/v1/jobs?*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/v1/me/commands**', (route) => route.fulfill({ json: { commands: [], sessions: [] } }));
  await page.route('**/api/v1/me/core-commands', (route) => route.fulfill({ json: { commands: [], targets: [] } }));
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/games/*/tickets/completed', (route) => route.fulfill({ json: { tickets: [] } }));
  await page.route('**/api/v1/games/*/tickets/*/detail?activity=1', (route) => route.fulfill({ json: { media: [] } }));
  await page.route('**/api/v1/games/*/review-rounds?*', (route) => route.fulfill({ json: { rounds: [] } }));
  await page.route('**/api/v1/games/g_1/workers?activity=1', (route) =>
    route.fulfill({ json: { workers: [{ ticket: '1', title: 'Jump task', state: 'in-progress', percent: 50 }] } }),
  );
  await page.route('**/api/v1/games/*/tickets/*/conversation*', (route) => {
    const all = [...lines, ...live];
    const before = new URL(route.request().url()).searchParams.get('before');
    const end = before ? all.findIndex(({ id }) => id === before) : all.length;
    const start = Math.max(0, end - 60);
    route.fulfill({
      json: {
        messages: all.slice(start, end),
        ...(start > 0 ? { older: all[start]!.id } : {}),
        workerUnavailable: false,
      },
    });
  });
  await page.route('**/api/v1/games/*/tickets/*/workflow?activity=1', (route) =>
    route.fulfill({ json: { workflow: null } }),
  );
  await page.route('**/api/v1/games/*/tickets/*/timeline?activity=1', (route) =>
    route.fulfill({ json: { timeline: [] } }),
  );
  await page.goto('/all/activity?game=g_1');
  await page.getByText('Jump task', { exact: true }).first().click();
  const dialog = page.getByRole('dialog').first();
  const log = dialog.getByRole('log');
  await expect(dialog.getByText('Run 3: message 47')).toBeInViewport();
  await page.screenshot({ path: info.outputPath('history-newest.png') });

  // Scrolling to the top reads the page before it and keeps the reader on the line they were reading.
  const reading = dialog.getByText('Run 3: message 1', { exact: true });
  await reading.scrollIntoViewIfNeeded();
  await log.evaluate((element) => (element.scrollTop = 0));
  await expect(dialog.getByText('Run 2: message 1', { exact: true })).toHaveCount(1);
  expect(await log.evaluate((element) => element.scrollTop)).toBeGreaterThan(200);
  await page.screenshot({ path: info.outputPath('history-kept-place.png') });
  for (let page = 0; page < 3; page += 1) await log.evaluate((element) => (element.scrollTop = 0));
  await expect(dialog.getByText('Started work')).toHaveCount(1);
  await log.evaluate((element) => (element.scrollTop = 0));
  await expect(dialog.getByText('Started work')).toBeInViewport();
  await expect(dialog.getByText('Run 1: message 1', { exact: true })).toBeInViewport();
  await page.screenshot({ path: info.outputPath('history-start.png') });
  // Every line once, in order.
  const texts = await log.locator('.ogm-glass-chat-step, .ogm-glass-message').allTextContents();
  expect(texts).toHaveLength(lines.length);
  expect(new Set(texts.filter((text) => text.startsWith('Run'))).size).toBe(96);

  // While the agent works, a new line arrives without a reload and the reader stays where they are.
  const top = await log.evaluate((element) => element.scrollTop);
  live = [{ id: 'r4-1', at: '2026-12-18T14:00:00.000Z', text: 'Picking up the review notes.' }];
  await expect(dialog.getByText('Picking up the review notes.')).toHaveCount(1, { timeout: 30_000 });
  expect(await log.evaluate((element) => element.scrollTop)).toBe(top);
});
