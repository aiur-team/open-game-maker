import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installBuildRoutes, job, json, message, openBuildChat } from './support/build-chat-fixtures';
import { installGameApi } from './support/mock-game-api';

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });

/** A chat longer than the screen. */
async function installLongChat(page: Page) {
  const posts: unknown[] = [];
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await installBuildRoutes(page, { posts });
  const events = Array.from({ length: 24 }, (_, index) => {
    const id = `m_${String(index).padStart(2, '0')}`;
    const text = `Message ${index}: moonlight now falls through the door.`;
    const value = message(id, 'text', { actor: index % 2 ? 'agent' : 'creator', text });
    return `id: ${index + 1}\nevent: message\ndata: ${JSON.stringify(value)}\n\n`;
  });
  await page.route('**/api/v1/jobs/*/chat*', (route) =>
    route.request().method() === 'POST'
      ? route.fallback()
      : route.fulfill({ contentType: 'text/event-stream', body: events.join('') }),
  );
  return posts;
}

/* The page lay over the chat: Playwright called it visible, and a person saw nothing and lost what he typed. */
for (const path of ['versions', 'releases'])
  test(`a chat opened on ${path} while it loads lies over the page, keeps its text and sends it`, async ({ page }) => {
    const posts = await installLongChat(page);
    let load!: () => void;
    const loaded = new Promise<void>((resolve) => (load = resolve));
    await page.route(`**/api/v1/games/game/${path === 'versions' ? 'branches' : 'releases'}`, async (route) => {
      await loaded;
      await route.fallback();
    });
    await page.goto(`/g/game/${path}?mode=play&test`);
    await expect(page.locator('.versioning-screen')).toBeVisible();
    await openBuildChat(page);
    const chat = page.locator('.build-chat-dock');
    const box = chat.locator('aiur-composer').getByRole('textbox');
    // A click fails when something else lies over its target.
    await box.click({ timeout: 10_000 });
    await box.fill('Make the door red');
    const answered = page.waitForResponse((response) =>
      response.url().endsWith(path === 'versions' ? '/branches' : '/releases'),
    );
    load();
    await answered;
    await expect(box).toHaveValue('Make the door red');
    await chat.getByRole('button', { name: 'Send', exact: true }).click();
    await expect.poll(() => posts).toEqual([expect.objectContaining({ text: 'Make the door red' })]);
  });

/** A chat at its newest message: a task's, or one with no task of its own, as the game's chat is. */
async function openAtNewest(page: Page, task = false) {
  await installLongChat(page);
  // A task's chat turns the browser's scroll anchoring off already; one without a ticket does not.
  if (!task)
    await page.route('**/api/v1/jobs?gameId=*', (route) =>
      json(route, { jobs: [{ ...job, aiurIssueNumber: undefined }] }),
    );
  await page.goto('/all?test');
  await openBuildChat(page);
  const log = page.locator('.build-chat-dock').getByRole('log');
  await expect(log.getByText('Message 23:')).toBeInViewport();
  return { log, toLatest: log.getByRole('button', { name: 'Scroll to latest message' }) };
}

const LATE = {
  // The browser keeps a reader's place when a line above him shrinks, by moving the list up.
  'a line above shrinks as a new one arrives': ['shrink', 'add'],
  // The shorter list moves up by itself before the next page lands.
  'a line shrinks, and then a page of messages arrives': ['shrink', 'layout', 'add'],
  // A font or a picture that comes late changes heights and nothing else.
  'a line above grows late': ['grow'],
  'a line shrinks late, and then another grows': ['shrink', 'frame', 'grow'],
} as const;

// Nobody touches the chat in these, so it must go on following.
for (const [what, steps] of Object.entries(LATE))
  test(`a chat at its newest message stays there when ${what}`, async ({ page }) => {
    const { log, toLatest } = await openAtNewest(page);
    const left = await log.evaluate(async (list, steps) => {
      const [first, second] = list.querySelectorAll<HTMLElement>('.build-chat-row');
      const frame = () => new Promise(requestAnimationFrame);
      for (const step of steps) {
        if (step === 'shrink') first!.style.display = 'none';
        if (step === 'grow') second!.style.minHeight = '300px';
        if (step === 'layout') void list.scrollTop;
        if (step === 'frame') await frame();
        if (step === 'add') {
          const line = document.createElement('p');
          line.style.cssText = 'flex: none; height: 200px';
          list.append(line);
        }
      }
      for (let count = 0; count < 4; count++) await frame();
      return list.scrollHeight - list.scrollTop - list.clientHeight;
    }, steps);
    expect(left).toBeLessThanOrEqual(1);
    await expect(toLatest).toHaveCount(0);
  });

test("a task's chat at its newest message stays there when a line above grows late", async ({ page }) => {
  const { log, toLatest } = await openAtNewest(page, true);
  // Its rows stand in a wrapper that has no box of its own.
  const line = log.locator('.conversation-inline-reviews .build-chat-row').first();
  await expect(line).toBeAttached();
  const left = await log.evaluate(async (list) => {
    list.querySelector<HTMLElement>('.conversation-inline-reviews .build-chat-row')!.style.minHeight = '300px';
    for (let count = 0; count < 4; count++) await new Promise(requestAnimationFrame);
    return list.scrollHeight - list.scrollTop - list.clientHeight;
  });
  expect(left).toBeLessThanOrEqual(1);
  await expect(toLatest).toHaveCount(0);

  // A reader who scrolls back stays there, whatever grows or arrives below him.
  await log.hover();
  await page.mouse.wheel(0, -300);
  await expect(toLatest).toBeVisible();
  const settled = () =>
    log.evaluate(async (list) => {
      const from = list.scrollTop;
      for (let count = 0; count < 10; count++) await new Promise(requestAnimationFrame);
      return list.scrollTop === from ? from : undefined;
    });
  await expect.poll(settled).toBeDefined();
  const place = await settled();
  await log
    .locator('.build-chat-row')
    .last()
    .evaluate((row) => (row.style.minHeight = '300px'));
  expect(await settled()).toBe(place);
  await expect(toLatest).toBeVisible();
});
