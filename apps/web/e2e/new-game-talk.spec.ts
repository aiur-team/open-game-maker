import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installNewRoutes } from './fixtures/new-routes';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

test('Talk uses one composer and offers a plan after the agent has enough information', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  const routes = await installNewRoutes(page);
  await page.goto('/new?step=talk');

  const composer = page.locator('aiur-composer');
  const plan = page.getByRole('button', { name: 'Make the plan' });
  await expect(page.getByText('Three small islands will make a good first version.')).toBeVisible();
  await expect(composer).toHaveCount(1);
  await expect(composer.getByRole('button', { name: 'Add assets', exact: true })).toBeVisible();
  await expect(plan).toHaveCount(0);

  const text = 'Keep the first version small.';
  await composer.getByRole('textbox', { name: 'Type or talk' }).fill(text);
  const send = composer.getByRole('button', { name: 'Send', exact: true });
  await expect(send).toBeEnabled();
  await send.press('Enter');
  await expect(page.getByText(text)).toHaveCount(1);
  await expect(page.getByText('We have enough for the first plan.')).toBeVisible();
  await expect(plan).toBeEnabled();
  expect(routes.scopeMessages).toEqual([text]);
  expect(routes.gameCreations).toBe(0);
});

// Kevin, 2026-12-22: "pin message chats to the bottom in all contexts". His account also has the Executor chat, and its
// bar stood below this chat's own message box. NewGameChat.dc.html has one box.
test('Talk has one message box, at the bottom, for someone who also has the Executor chat', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  await page.route('**/api/v1/me/executor/thread', (route) => route.fulfill({ json: {} }));
  await page.route('**/api/v1/me/executor/thread/messages?*', (route) =>
    route.fulfill({ json: { messages: [], queued: [], next_after: 0 } }),
  );
  // The app asks for these messages once it knows of the Executor chat, so its bar would be there by then.
  const known = page.waitForResponse('**/api/v1/me/executor/thread/messages?*');
  await page.goto('/new?step=talk');
  await known;
  await expect(page.getByText('Three small islands will make a good first version.')).toBeVisible();
  await expect(page.locator('.executor-chat-bar')).toHaveCount(0);
  const box = page.locator('aiur-composer');
  // The board leaves 24px under its last row. A low screen has half of that.
  for (const [size, room] of [
    [page.viewportSize()!, 24],
    [{ width: 844, height: 390 }, 12],
  ] as const) {
    await page.setViewportSize(size);
    await expect.poll(() => box.evaluate((node) => innerHeight - node.getBoundingClientRect().bottom)).toBe(room);
  }
});

test('The finished card leaves the talk, its message box and Make the plan on every screen', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
  await page.addInitScript(() => {
    const thread = (name: string) => ({
      key: JSON.stringify(['New game', null, null]),
      requests: [{ id: 1, requestKey: name, text: name, messages: [name] }],
    });
    const values = { logo: thread('logo'), background: thread('background') };
    localStorage.setItem('ogm.newGame.1', JSON.stringify({ userId: 'u1', at: Date.now(), values }));
  });
  await page.goto('/new?step=talk');
  const composer = page.locator('aiur-composer');
  await composer.getByRole('textbox', { name: 'Type or talk' }).fill('Keep it small.');
  await composer.getByRole('button', { name: 'Send', exact: true }).press('Enter');
  const card = page.getByRole('region', { name: 'Adventure', exact: true });
  await expect(card.getByText('Deliver bread between three floating islands.')).toBeVisible();
  await expect(card.locator('.finished-card-logo')).toHaveCount(1);
  const plan = page.getByRole('button', { name: 'Make the plan' });
  const log = page.getByRole('region', { name: 'Scope conversation' }).getByRole('log');
  for (const [width, height, beside] of [
    [390, 844, false],
    [320, 568, false],
    [768, 1024, false],
    [844, 390, true],
    [667, 375, true],
    [1024, 600, true],
    [1280, 800, true],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(async () => {
        const boxes = await Promise.all([card, log, composer, plan].map((part) => part.boundingBox()));
        const [picture, talk] = boxes;
        return {
          inside: boxes.every((box) => box!.x >= 0 && box!.x + box!.width <= width && box!.y + box!.height <= height),
          talk: talk!.height >= 60,
          beside: talk!.x >= picture!.x + picture!.width,
          apart: talk!.x >= picture!.x + picture!.width || talk!.y >= picture!.y + picture!.height,
        };
      }, `${width}x${height}`)
      .toEqual({ inside: true, talk: true, beside, apart: true });
  }
});
