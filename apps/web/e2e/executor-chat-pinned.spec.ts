import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

// Kevin, 2026-12-22: "pin message chats to the bottom in all contexts". The Executor's window is taller than the
// shared message list's cap, so on a computer a short conversation stood far above its message box.
test('a short Executor chat keeps its newest message right above the message box', async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await installAuthRoutes(page, { signedIn: true });
  const text = 'Live: Endless at Normal speed.';
  const answers: Record<string, unknown> = {
    '/api/v1/me': { user: { id: 'u1' }, platformRole: 'admin', capability: 'creator' },
    '/api/v1/me/executor/thread': { conversation_id: 'c', executor: { attached: true, live: true }, can_send: true },
    '/api/v1/me/executor/thread/messages': {
      messages: [{ id: 'p', pos: 1, role: 'executor', text, attachments: [], delivery: null }],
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
  const newest = chat.getByText(text);
  await expect(newest).toBeVisible();
  await expect
    .poll(async () => {
      const [field, last] = [await chat.locator('aiur-composer').boundingBox(), await newest.boundingBox()];
      return field!.y - (last!.y + last!.height);
    })
    .toBeLessThan(70);
});
