import { existsSync } from 'node:fs';
import { devices, expect, test, webkit, type Page, type TestInfo } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

// #3518: a finished task with several runs and no creator messages opens at its newest line on a phone, scrolls back
// to the start a page at a time, and a running task adds lines without a reload.
const phoneViewport = { width: 390, height: 844 };
test.use({ viewport: phoneViewport, serviceWorkers: 'block', reducedMotion: 'reduce' });

/** An open task shows only its own message box, and nothing lies over it. */
async function ownMessageBox(page: Page) {
  const composer = page.getByRole('dialog').first().locator('aiur-composer');
  await expect(composer).toBeVisible();
  await expect(page.locator('.executor-chat-bar')).toBeHidden();
  const uncovered = () =>
    composer.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === element;
    });
  await expect.poll(uncovered).toBe(true);
}

type Line = { id: string; at: string; text: string; kind?: 'step' };

const pageSize = 60;

// Four full pages with wrapped, multi-line replies like a real task history.
function story(): Line[] {
  const lines: Line[] = [];
  for (const run of [1, 2, 3, 4]) {
    const at = (minute: number) => `2026-12-18T1${run}:${String(minute).padStart(2, '0')}:00.000Z`;
    lines.push({
      id: `r${run}-start`,
      at: at(0),
      kind: 'step',
      text: run === 1 ? 'Started work' : 'Picked up the work again',
    });
    for (let index = 1; index <= 58; index += 1)
      lines.push(
        index % 3 === 0
          ? { id: `r${run}-${index}`, at: at(index), kind: 'step', text: `Read the jump settings (${index})` }
          : {
              id: `r${run}-${index}`,
              at: at(index),
              text: `Run ${run}: message ${index}. I checked the jump controls on the smaller phone.\n${
                index % 3 === 1
                  ? 'The player can now jump again immediately after landing.'
                  : 'The next step is to replay the same level and check that the controls still respond.'
              }`,
            },
      );
    lines.push({ id: `r${run}-end`, at: at(59), kind: 'step', text: 'Finished this run' });
  }
  return lines;
}

async function mockTask(page: Page, detail: Record<string, string> = {}) {
  await page.route('**/api/v1/**', (route) => route.fulfill({ json: {} }));
  await page.route('**/api/v1/jobs?*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/v1/me/commands**', (route) => route.fulfill({ json: { commands: [], sessions: [] } }));
  await page.route('**/api/v1/me/core-commands', (route) => route.fulfill({ json: { commands: [], targets: [] } }));
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/games/*/tickets/completed', (route) => route.fulfill({ json: { tickets: [] } }));
  await page.route('**/api/v1/games/*/tickets/*/detail?activity=1', (route) =>
    route.fulfill({ json: { title: 'Jump task', status: 'working', media: [], timeline: [], ...detail } }),
  );
  await page.route('**/api/v1/games/*/review-rounds?*', (route) => route.fulfill({ json: { rounds: [] } }));
  await page.route('**/api/v1/games/g_1/workers?activity=1', (route) =>
    route.fulfill({ json: { workers: [{ ticket: '1', title: 'Jump task', state: 'in-progress', percent: 50 }] } }),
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
}

async function checkHistory(page: Page, info: TestInfo) {
  info.setTimeout(300_000);
  const lines = story();
  let live: Line[] = [];
  let olderPageGate = Promise.resolve();
  await mockTask(page);
  await page.route('**/api/v1/games/*/tickets/*/conversation*', async (route) => {
    const all = [...lines, ...live];
    const before = new URL(route.request().url()).searchParams.get('before');
    const end = before ? all.findIndex(({ id }) => id === before) : all.length;
    const start = Math.max(0, end - pageSize);
    if (before) await olderPageGate;
    await route.fulfill({
      json: {
        messages: all.slice(start, end),
        ...(start > 0 ? { older: all[start]!.id } : {}),
        workerUnavailable: false,
      },
    });
  });
  await page.goto('/all/activity?game=g_1');
  await page.getByText('Jump task', { exact: true }).first().click();
  const dialog = page.getByRole('dialog').first();
  const log = dialog.getByRole('log');
  await ownMessageBox(page);
  await expect(dialog.getByText(lines.at(-2)!.text, { exact: true })).toBeInViewport();
  // A short mock never exercised the full-page jumps seen in production.
  expect(await log.evaluate((element) => element.scrollHeight)).toBeGreaterThan(2000);
  await page.screenshot({ path: info.outputPath('history-newest.png') });
  await log.evaluate((element) => (element.scrollTop = element.scrollHeight / 2));
  await expect(log.getByRole('button', { name: 'Scroll to latest message' })).toBeVisible();

  // Measure the line that is being read before and after each of three older pages arrives.
  for (let start = lines.length - pageSize; start > 0; start -= pageSize) {
    const reading = dialog.getByText(lines[start + 1]!.text, { exact: true });
    let releaseOlderPage!: () => void;
    olderPageGate = new Promise<void>((resolve) => (releaseOlderPage = resolve));
    let before: number;
    try {
      before = await reading.evaluate((line) => {
        line.closest('[role="log"]')!.scrollTop = 0;
        return line.getBoundingClientRect().top;
      });
      // Let the loading row lay out while the request is in flight, as it does with real history.
      await expect(dialog.getByText('Loading earlier messages…')).toHaveCount(1);
    } finally {
      releaseOlderPage();
    }
    await expect(dialog.getByText(lines[start - pageSize + 1]!.text, { exact: true })).toHaveCount(1);
    const after = await reading.evaluate(async (line) => {
      // Scroll anchoring may run during the next layout; sample after the browser has painted.
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      return line.getBoundingClientRect().top;
    });
    const drift = Math.abs(after - before);
    await info.attach(`drift-before-${start + 1}`, { body: String(drift), contentType: 'text/plain' });
    expect(drift, `page before line ${start + 1} should keep the reader's place`).toBeLessThan(2);
    await expect(reading).toBeInViewport();
  }
  await page.screenshot({ path: info.outputPath('history-kept-place.png') });
  await log.evaluate((element) => (element.scrollTop = 0));
  await expect(dialog.getByText('Started work')).toBeInViewport();
  await expect(dialog.getByText(lines[1]!.text, { exact: true })).toBeInViewport();
  await page.screenshot({ path: info.outputPath('history-start.png') });
  // Every line once, in order.
  const texts = await log.locator('.ogm-glass-chat-step, .ogm-glass-message').allTextContents();
  expect(texts).toHaveLength(lines.length);
  expect(texts).toEqual(lines.map(({ text }) => text));

  // While the agent works, a new line arrives without a reload and the reader stays where they are.
  const top = await log.evaluate((element) => element.scrollTop);
  live = [{ id: 'r5-1', at: '2026-12-18T15:00:00.000Z', text: 'Picking up the review notes.' }];
  await expect(dialog.getByText('Picking up the review notes.')).toHaveCount(1, { timeout: 30_000 });
  expect(await log.evaluate((element) => element.scrollTop)).toBe(top);
}

/** Scrolls back by wheel and measures one line from the request for each older page until it has arrived. */
async function keepsPlace(page: Page) {
  const lines = story();
  let gate = Promise.resolve();
  await mockTask(page);
  await page.route('**/api/v1/games/*/tickets/*/conversation*', async (route) => {
    const before = new URL(route.request().url()).searchParams.get('before');
    const end = before ? lines.findIndex(({ id }) => id === before) : lines.length;
    const start = Math.max(0, end - pageSize);
    const messages = lines.slice(start, end);
    const older = start > 0 ? { older: lines[start]!.id } : {};
    if (before) await gate;
    await route.fulfill({ json: { messages, ...older, workerUnavailable: false } });
  });
  await page.goto('/all/activity?game=g_1');
  await page.getByText('Jump task', { exact: true }).first().click();
  const dialog = page.getByRole('dialog').first();
  const log = dialog.getByRole('log');
  await expect(dialog.getByText(lines.at(-2)!.text, { exact: true })).toBeInViewport();
  await log.hover();
  const first = lines.length - pageSize;
  for (const [index, start] of [first, first - pageSize, first - 2 * pageSize].entries()) {
    let release!: () => void;
    gate = new Promise<void>((resolve) => (release = resolve));
    const loading = dialog.getByText('Loading earlier messages…');
    await expect(async () => {
      await page.mouse.wheel(0, -400);
      await expect(loading).toHaveCount(1, { timeout: 100 });
    }).toPass({ timeout: 30_000 });
    const top = () =>
      log.evaluate(
        async (element, held) => {
          await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          const row = [...element.querySelectorAll('.ogm-glass-message')].find(
            ({ textContent }) => textContent === held,
          );
          return row!.getBoundingClientRect().top;
        },
        lines[start + 1]!.text,
      );
    // The wheel's own movement ends first.
    let before = await top();
    await expect(async () => {
      const last = before;
      before = await top();
      expect(before).toBe(last);
    }).toPass();
    if (index === 1) {
      const text = 'Picking up the review notes.';
      lines.push({ id: 'r5-1', at: '2026-12-18T15:00:00.000Z', text });
      await expect(dialog.getByText(text)).toHaveCount(1, { timeout: 30_000 });
      expect(Math.abs((await top()) - before), 'a new line below').toBeLessThanOrEqual(1);
    }
    release();
    await expect(dialog.getByText(lines[start - pageSize + 1]!.text, { exact: true })).toHaveCount(1);
    await expect(loading).toHaveCount(0);
    expect(Math.abs((await top()) - before), `earlier page ${index + 1}`).toBeLessThanOrEqual(1);
  }
}

test('a finished task opens at its newest line and scrolls back to the start', async ({ page }, info) => {
  await checkHistory(page, info);
});

// #5021: the line that says earlier messages are loading stands below everything the reader sees, and new lines come in
// there too. Neither may count as added above, or the text jumps by their height at every page.
for (const viewport of [phoneViewport, { width: 844, height: 390 }, { width: 1440, height: 900 }])
  test(`at ${viewport.width}x${viewport.height} the line being read stays put while earlier ones load`, async ({
    page,
  }, info) => {
    info.setTimeout(180_000);
    await page.setViewportSize(viewport);
    await keepsPlace(page);
  });

// #5144: the server takes back a line that is on screen. What stands below it, which the reader has come to, stays.
for (const viewport of [phoneViewport, { width: 844, height: 390 }, { width: 1440, height: 900 }])
  test(`at ${viewport.width}x${viewport.height} the text stays put when a line near it is taken back`, async ({
    page,
    isMobile,
  }, info) => {
    test.skip(!isMobile, 'sets its own size');
    info.setTimeout(120_000);
    await page.setViewportSize(viewport);
    await mockTask(page);
    const lines = Array.from({ length: 40 }, (_, index) => numbered(index + 4));
    await page.route('**/api/v1/games/*/tickets/*/conversation*', (route) =>
      route.fulfill({ json: { messages: lines, workerUnavailable: false } }),
    );
    await page.goto('/all/activity?game=g_1');
    await page.getByText('Jump task', { exact: true }).first().click();
    const log = page.getByRole('dialog').first().getByRole('log');
    const shown = (n: number) => log.getByText(new RegExp(`^Line ${n}\\. `));
    await expect(shown(43)).toBeInViewport();
    /* A scroll without any input right after opening can count as the page's own, so the wheel comes first. */
    await log.hover();
    await expect(async () => {
      await page.mouse.wheel(0, -400);
      await expect(log.getByRole('button', { name: 'Scroll to latest message' })).toBeVisible({ timeout: 500 });
    }).toPass();
    /* Above the line being read, above all that is seen, and below it; each also with an older line added. */
    for (const [step, [reading, gone]] of (
      [
        [20, 19],
        [23, 5],
        [26, 25],
        [29, 6],
        [30, 31],
      ] as const
    ).entries()) {
      const row = shown(reading);
      const taken = shown(gone);
      await log.evaluate((element) => (element.scrollTop = 0));
      await row.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      /* The lowest line seen, where the arrow to the latest message stands over the lines. */
      if (gone > reading)
        await taken.evaluate((element) => {
          const list = element.closest('[role="log"]')!;
          list.scrollTop += element.getBoundingClientRect().top + 20 - list.getBoundingClientRect().bottom;
        });
      const top = () =>
        row.evaluate(async (element) => {
          await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          return element.getBoundingClientRect().top;
        });
      const before = await top();
      if (reading - gone > 5) await expect(taken).not.toBeInViewport();
      else await expect(taken).toBeInViewport();
      lines.splice(
        lines.findIndex(({ id }) => id === `l${gone}`),
        1,
      );
      if (step >= 2) lines.unshift(numbered(5 - step));
      /* Coming back to the page reads the conversation at once, not with the next poll. */
      await expect(async () => {
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));
        await expect(taken).toHaveCount(0, { timeout: 1000 });
      }).toPass({ timeout: 60_000 });
      expect(Math.abs((await top()) - before), `line ${gone} taken back, reading line ${reading}`).toBeLessThanOrEqual(
        1,
      );
    }
  });

test('on a computer an open task shows only its own message box', async ({ page, isMobile }, info) => {
  test.skip(isMobile, 'The wide task window opens on a computer');
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockTask(page);
  const messages = story().slice(0, 12);
  await page.route('**/api/v1/games/*/tickets/*/conversation*', (route) =>
    route.fulfill({ json: { messages, workerUnavailable: false } }),
  );
  await page.goto('/all/activity?game=g_1');
  await expect(page.locator('.executor-chat-bar')).toBeVisible();
  await page.getByText('Jump task', { exact: true }).first().click();
  await expect(page.locator('.ticket-conversation-dialog.tkm')).toBeVisible();
  await page.screenshot({ path: info.outputPath('task-on-a-computer.png') });
  await ownMessageBox(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('.executor-chat-bar')).toBeVisible();
});

test('a formatted message stays inside its bubble and only its table and code scroll', async ({ page }) => {
  await mockTask(page);
  const wide =
    'pnpm --filter swamp-game run build --mode preview --out-dir dist/preview --report-size --check-every-level';
  const text = [
    '**Ready to play.** Changes in `src/enemies/frog.ts`:',
    '- slower jump',
    '',
    '| Enemy | Old speed | New speed | Where it appears in the game |',
    '| --- | --- | --- | --- |',
    '| Frog | 14 | 9 | Every pond in the second half of the swamp |',
    '',
    '```sh',
    wide,
    '```',
    'See [the build](https://example.org/build).',
  ].join('\n');
  await page.route('**/api/v1/games/*/tickets/*/conversation*', (route) =>
    route.fulfill({
      json: { messages: [{ id: 'm', at: '2026-12-18T12:00:00.000Z', text }], workerUnavailable: false },
    }),
  );
  await page.goto('/all/activity?game=g_1');
  await page.getByText('Jump task', { exact: true }).first().click();
  const log = page.getByRole('dialog').first().getByRole('log');
  await expect(log.getByRole('table')).toBeVisible();
  await expect(log.locator('.ogm-glass-message')).toHaveCount(1);
  const link = log.getByRole('link', { name: 'the build' });
  await expect(link).toHaveAttribute('href', 'https://example.org/build');
  // The creator's own bubble is link blue, so a link keeps the colour of the words around it.
  const words = await log.locator('.ogm-message-text').evaluate((element) => getComputedStyle(element).color);
  await expect(link).toHaveCSS('color', words);
  expect(await log.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  const bubble = (await log.locator('.ogm-glass-message').boundingBox())!;
  for (const part of [log.getByRole('region', { name: 'Table' }), log.locator('pre')]) {
    const box = (await part.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(bubble.x);
    expect(box.x + box.width).toBeLessThanOrEqual(bubble.x + bubble.width);
    expect(await part.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  }
});

test('WebKit phone: a long task history keeps its place through three older pages', async ({
  baseURL,
  isMobile,
}, info) => {
  test.skip(!isMobile, 'WebKit regression uses the 390x844 phone viewport');
  // The browser suite installs Chromium in CI; also exercise Safari's engine wherever installed.
  test.skip(!existsSync(webkit.executablePath()), 'WebKit is not installed');
  const browser = await webkit.launch({ args: [] });
  try {
    const context = await browser.newContext({
      ...devices['iPhone 13'],
      viewport: phoneViewport,
      baseURL,
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
    });
    await checkHistory(await context.newPage(), info);
  } finally {
    await browser.close();
  }
});

const numbered = (n: number): Line => ({
  id: `l${n}`,
  at: new Date(Date.UTC(2026, 11, 18, 10, 0, n)).toISOString(),
  text: `Line ${n}. ${'The jump controls were checked on the smaller phone. '.repeat(1 + (n % 3))}`,
});

/** A task read by Aiur's package. Answers with the lines asked for by exact count, which only the package does. */
async function mockNumberedTask(page: Page, lines: Line[]) {
  const again: string[] = [];
  await mockTask(page, { generation: '1', version: 'v1', issueUrl: 'https://github.com/owner/blobs/issues/1' });
  await page.route('**/api/v1/games/*/tickets/*/conversation*', (route) => {
    const { searchParams } = new URL(route.request().url());
    const before = searchParams.get('before');
    if (searchParams.has('limit')) again.push(before!);
    const end = before ? lines.findIndex(({ id }) => id === before) : lines.length;
    const start = Math.max(0, end - Number(searchParams.get('limit') ?? pageSize));
    return route.fulfill({
      json: {
        messages: lines.slice(start, end),
        ...(start > 0 ? { older: lines[start]!.id } : {}),
        workerUnavailable: false,
        access_generation: 'a',
      },
    });
  });
  return again;
}

// The opening and the access value are made up here. CI builds without the switch, so these run where it is set.
test('with Aiur’s ticket details a reader further up keeps their place through many new lines', async ({
  page,
}, info) => {
  // eslint-disable-next-line no-restricted-properties
  test.skip(process.env.VITE_AIUR_TICKET_DETAILS !== '1', 'requires a build with the ticket details switch on');
  info.setTimeout(240_000);
  const lines = Array.from({ length: 500 }, (_, index) => numbered(index + 1));
  const again = await mockNumberedTask(page, lines);
  await page.goto('/all/activity?game=g_1');
  await page.getByText('Jump task', { exact: true }).first().click();
  const log = page.getByRole('dialog').first().getByRole('log');
  const shown = (n: number) => log.getByText(new RegExp(`^Line ${n}\\. `));
  await expect(shown(500)).toBeInViewport();
  for (const first of [381, 321, 261]) {
    await log.evaluate((element) => (element.scrollTop = 0));
    await expect(shown(first)).toHaveCount(1);
  }
  const reading = shown(300);
  await reading.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const top = () => reading.evaluate((element) => element.getBoundingClientRect().top);
  const before = await top();
  for (const next of [501, 502, 503]) {
    lines.push(numbered(next));
    await expect(shown(next)).toHaveCount(1, { timeout: 30_000 });
    expect(Math.abs((await top()) - before), `line ${next} should not move the reader`).toBeLessThan(2);
    await expect(shown(261)).toHaveCount(1);
  }
  // Only the package's reader asks for exact lines again, so it was in charge.
  expect(again.length).toBeGreaterThan(0);
  const numbers = (await log.locator('.ogm-glass-message').allTextContents()).map((text) =>
    Number(/\d+/u.exec(text)![0]),
  );
  // Touching the top may have loaded one page more. Nothing is missing, doubled or out of order.
  expect(numbers[0]).toBeLessThanOrEqual(261);
  expect(numbers).toEqual(Array.from({ length: 504 - numbers[0]! }, (_, index) => numbers[0]! + index));
  await page.screenshot({ path: info.outputPath('reader-kept-place.png') });
});

test('with Aiur’s ticket details nothing on screen moves or goes, except a line that was taken back (#5092, #5144)', async ({
  page,
  isMobile,
}, info) => {
  // eslint-disable-next-line no-restricted-properties
  test.skip(process.env.VITE_AIUR_TICKET_DETAILS !== '1', 'requires a build with the ticket details switch on');
  test.skip(!isMobile, 'sets its own three sizes');
  info.setTimeout(300_000);
  const lines = Array.from({ length: 100 }, (_, index) => numbered(index + 1));
  const again = await mockNumberedTask(page, lines);
  const log = page.getByRole('dialog').first().getByRole('log');
  const shown = (n: number) => log.getByText(new RegExp(`^Line ${n}\\. `));
  const top = (n: number) => shown(n).evaluate((element) => element.getBoundingClientRect().top);
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
    [844, 390],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/all/activity?game=g_1');
    await page.getByText('Jump task', { exact: true }).first().click();
    const newest = lines.length;
    await expect(shown(newest)).toBeInViewport();
    // A little further up, where no earlier lines load: the newest 60 are all there is.
    await shown(newest - 20).evaluate((element) => element.scrollIntoView({ block: 'center' }));
    const before = await top(newest - 20);
    for (const next of [newest + 1, newest + 2]) {
      lines.push(numbered(next));
      await expect(shown(next)).toHaveCount(1, { timeout: 30_000 });
      expect(Math.abs((await top(newest - 20)) - before), `${width}x${height}: line ${next}`).toBeLessThanOrEqual(1);
      await expect(shown(newest - 59)).toHaveCount(1);
    }
    await page.screenshot({ path: info.outputPath(`reading-${width}x${height}.png`) });
  }
  expect(again.length).toBeGreaterThan(0);

  // Two lines are older than the newest page. The later one is taken back, and nothing new comes.
  const withdrawn = lines.length - 60;
  await expect(shown(withdrawn)).toHaveCount(1);
  const before = await top(lines.length - 22);
  lines.splice(withdrawn - 1, 1);
  await expect(shown(withdrawn)).toHaveCount(0, { timeout: 90_000 });
  await expect(shown(withdrawn - 1)).toHaveCount(1);
  expect(Math.abs((await top(lines.length - 21)) - before), 'the withdrawal').toBeLessThanOrEqual(1);

  // Then one right above the line being read, on screen.
  const reading = log.getByText(lines.at(-20)!.text, { exact: true });
  const above = log.getByText(lines.at(-21)!.text, { exact: true });
  const stands = () => reading.evaluate((element) => element.getBoundingClientRect().top);
  await reading.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await expect(above).toBeInViewport();
  const stood = await stands();
  lines.splice(-21, 1);
  await expect(above).toHaveCount(0, { timeout: 90_000 });
  expect(Math.abs((await stands()) - stood), 'a withdrawal on screen').toBeLessThanOrEqual(1);
});
