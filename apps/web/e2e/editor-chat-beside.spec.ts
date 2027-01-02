import { expect, test } from '@playwright/test';

import { openShell } from './support/editor-shell';

/* The creator, 2027-01-02 (#5150): "only on send should it animate a smooth transition to the right. then leave it
   there while chat is active [...] let user X out of chat to move it back to collapsed bottom". */
test.use({ serviceWorkers: 'block' });
test.skip(({ isMobile }) => isMobile, 'a computer, which sets its own viewport');

test('a click leaves the message bar where it is; a sent message glides to the right and stays until its X', async ({
  page,
}, info) => {
  const size = { width: 1440, height: 900 };
  await page.setViewportSize(size);
  /* A message that the server refuses is sent as well, and both builds' chats send one here. */
  const refused = { status: 500, json: { error: 'internal' } };
  await openShell(page, 'Goblin Cellar', {
    routes: async (page) => {
      await page.route('**/api/v1/jobs', (route, request) =>
        request.method() === 'POST' ? route.fulfill(refused) : route.fallback(),
      );
      await page.route('**/api/v1/games/game/conversation/messages*', (route, request) =>
        route.fulfill(
          request.method() === 'POST'
            ? refused
            : { headers: { 'x-ogm-user-id': 'u1' }, json: { messages: [], nextAfter: 0 } },
        ),
      );
    },
  });
  const chat = page.locator('#edit-chat');
  const field = chat.locator('aiur-composer textarea');
  const close = chat.getByRole('button', { name: 'Close the chat' });
  const bar = (await chat.boundingBox())!;
  await field.click();
  await field.fill('Add two torches');
  expect(await chat.boundingBox()).toEqual(bar);
  await expect(close).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('typed.png') });

  /* Where the chat is drawn, frame by frame. */
  await chat.evaluate((sheet) => {
    const seen: number[] = [];
    (window as unknown as { seen: number[] }).seen = seen;
    const look = () => {
      const { x, width } = sheet.getBoundingClientRect();
      seen.push(x + width / 2);
      requestAnimationFrame(look);
    };
    look();
  });
  const seen = () => page.evaluate(() => (window as unknown as { seen: number[] }).seen);
  const moves = () => chat.evaluate((sheet) => sheet.getAnimations().length);
  await field.press('Enter');
  await expect(close).toBeVisible();
  await expect.poll(moves).toBe(0);
  const sheet = (await chat.boundingBox())!;
  const [from, to] = [bar.x + bar.width / 2, sheet.x + sheet.width / 2];
  expect(sheet.x + sheet.width).toBe(size.width - 16);
  const between = (await seen()).filter((x) => x > from + 5 && x < to - 5);
  expect(between.length, 'it is seen on its way').toBeGreaterThan(2);
  expect(between, 'and only moves right').toEqual(between.toSorted((a, b) => a - b));

  /* It stays: the game beside it takes clicks. */
  await page.mouse.click(600, 300);
  expect(await chat.boundingBox()).toEqual(sheet);
  await page.screenshot({ path: info.outputPath('open.png') });
  await close.click();
  await expect.poll(moves).toBe(0);
  /* With the message that was refused it is taller than it was. */
  const again = (await chat.boundingBox())!;
  expect([again.x, again.width, again.y + again.height]).toEqual([bar.x, bar.width, bar.y + bar.height]);
  await page.screenshot({ path: info.outputPath('closed.png') });
});
