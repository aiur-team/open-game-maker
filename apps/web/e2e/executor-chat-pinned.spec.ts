import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const NEWEST = 'Live: Endless at Normal speed.';

async function openExecutorChat(page: Page) {
  await installAuthRoutes(page, { signedIn: true });
  const answers: Record<string, unknown> = {
    '/api/v1/me': { user: { id: 'u1' }, platformRole: 'admin', capability: 'creator' },
    '/api/v1/me/executor/thread': { conversation_id: 'c', executor: { attached: true, live: true }, can_send: true },
    '/api/v1/me/executor/thread/messages': {
      messages: [{ id: 'p', pos: 1, role: 'executor', text: NEWEST, attachments: [], delivery: null }],
      next_after: 1,
      queued: [],
    },
  };
  await page.route('**/api/v1/**', (route) =>
    route.fulfill({ json: answers[new URL(route.request().url()).pathname] ?? {} }),
  );
  await page.goto('/all?test');
  await page.locator('.executor-chat-bar').click();
  const chat = page.locator('.executor-thread');
  await expect(chat.getByText(NEWEST)).toBeVisible();
  return chat;
}

// Kevin, 2026-12-22: "pin message chats to the bottom in all contexts". The Executor's window is taller than the
// shared message list's cap, so on a computer a short conversation stood far above its message box.
test('a short Executor chat keeps its newest message right above the message box', async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  const chat = await openExecutorChat(page);
  const newest = chat.getByText(NEWEST);
  await expect
    .poll(async () => {
      const [field, last] = [await chat.locator('aiur-composer').boundingBox(), await newest.boundingBox()];
      return field!.y - (last!.y + last!.height);
    })
    .toBeLessThan(70);
});

// The page behind a chat gets shorter when its Retry line clears or a task leaves its group. On Android Chrome that
// moved the part of the page above the keyboard, and the message box slid under the keyboard while someone typed.
test('the message box stays above the keyboard when the page behind it gets shorter', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'A computer has no on-screen keyboard.');
  const chat = await openExecutorChat(page);
  await page.evaluate(() => {
    const above = document.createElement('div');
    above.id = 'above';
    above.style.height = '600px';
    document.body.prepend(above);
  });
  await chat.locator('aiur-composer').click();
  // Zooming in leaves a visible part lower than the page, as an open keyboard does.
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1.6 });
  await expect.poll(() => page.evaluate(() => window.innerHeight - window.visualViewport!.height)).toBeGreaterThan(200);
  const box = chat.locator('.ogm-glass-composer');
  const hidden = () =>
    box.evaluate((element) => {
      const { offsetTop, height } = window.visualViewport!;
      return Math.round(element.getBoundingClientRect().bottom - offsetTop - height);
    });
  await box.evaluate((element) => {
    window.scrollTo(0, 150);
    element.scrollIntoView({ block: 'end' });
  });
  await expect.poll(hidden).toBeLessThanOrEqual(0);

  await page.evaluate(async () => {
    document.querySelector('#above')!.remove();
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
  expect(await hidden()).toBeLessThanOrEqual(0);
});

// The rule is for the keyboard only. Everywhere else a page that changes above what someone reads keeps their place.
test('a page keeps its own place unless someone types in a chat on a touch screen', async ({ page, isMobile }) => {
  const chat = await openExecutorChat(page);
  const anchoring = () => page.evaluate(() => getComputedStyle(document.documentElement).overflowAnchor);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  expect(await anchoring()).toBe('auto');
  await chat.locator('aiur-composer').click();
  expect(await anchoring()).toBe(isMobile ? 'none' : 'auto');
});
