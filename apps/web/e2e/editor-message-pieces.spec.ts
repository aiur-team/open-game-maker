import { expect, test, type Page } from '@playwright/test';

import { openArena, openCatalogue } from './support/editor-arena';

/* Pieces of the catalogue in the message: a tag each, from five on one stack, and tags on what was sent (#5151). */

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
// Each test loads the shell and an SDK game.
test.describe.configure({ timeout: 90_000 });

const sizes = {
  desktop: [
    { width: 1440, height: 900 },
    { width: 844, height: 390 },
  ],
  phone: [{ width: 390, height: 844 }],
};
const pieces = ['Goblin scout', 'Goblin brute', 'Goblin chief', 'Orc', 'Ogre'];

async function attach(page: Page, names: string[]) {
  await openCatalogue(page);
  const browser = page.locator('.editor-asset-browser');
  for (const name of names) await browser.getByRole('checkbox', { name: `Select ${name}` }).click();
  await browser.getByRole('button', { name: 'Attach to chat' }).click();
  await expect(browser).toHaveCount(0);
}

/** A conversation that takes each message and answers it. */
async function converse(page: Page) {
  const headers = { 'x-ogm-user-id': 'u1' };
  await page.route('**/api/v1/games/game/conversation/messages*', (route, request) => {
    if (request.method() !== 'POST') return route.fulfill({ headers, json: { messages: [], nextAfter: 0 } });
    const sentAt = new Date().toISOString();
    const turn = { ...request.postDataJSON(), id: 'turn_1', seq: 1, sentAt, reply: 'On it.', repliedAt: sentAt };
    const rest = { proposal: null, jobId: null, admissionError: null, stopJobId: null, attachments: [] };
    return route.fulfill({ headers, json: { ...turn, ...rest } });
  });
}

for (const [name, viewports] of Object.entries(sizes))
  for (const viewport of viewports) {
    const at = `${viewport.width}x${viewport.height}`;
    test(`pieces are tags in the message, and five are one stack, at ${at}`, async ({ page }, info) => {
      test.skip(info.project.name !== name, 'a mouse on wide screens, a finger on the upright one');
      await page.setViewportSize(viewport);
      const shot = (state: string) => page.screenshot({ path: info.outputPath(`${state}-${at}.png`) });
      await openArena(page);
      const message = page.locator('#edit-chat');
      const tag = (label: string | RegExp) => message.getByRole('button', { name: label });
      await attach(page, pieces.slice(0, 2));
      await expect(tag(/^Review /)).toHaveCount(2);
      /* On a computer the bar itself sends pieces without words; a phone's opens first. */
      await expect(message.getByRole('button', { name: 'Send tagged assets' })).toBeVisible({
        visible: viewport.width >= 1024,
      });
      const overflow = () => message.locator('aiur-composer').evaluate((node) => node.scrollWidth - node.clientWidth);
      await shot('message-tags');

      /* A tag opens its review, which stays in view and leaves the message bar where it is. */
      await tag('Review Goblin brute').click();
      const review = page.getByRole('dialog', { name: 'Goblin brute' });
      await review.getByRole('button', { name: /thumbs up/i }).click();
      await shot('message-review');
      await review.getByRole('button', { name: 'Done' }).click();
      await expect(review).toHaveCount(0);
      await expect(message).toHaveClass(/library-composer/);
      await expect(message.getByRole('img', { name: 'Thumbs up' })).toBeVisible();

      await attach(page, pieces.slice(2));
      await expect(tag('Review Goblin scout + 4 more')).toBeVisible();
      await expect(tag(/^Review /)).toHaveCount(1);
      expect(await overflow(), 'the hidden tags take no room').toBeLessThanOrEqual(0);
      await shot('message-stack');
      await tag('Review Goblin scout + 4 more').click();
      const all = page.getByRole('dialog');
      for (const piece of pieces) await expect(all.getByText(piece, { exact: true })).toBeVisible();
      await shot('message-all');
    });

    test(`a sent message shows its pieces, at ${at}`, async ({ page }, info) => {
      test.skip(info.project.name !== name, 'a mouse on wide screens, a finger on the upright one');
      // This chat is selected at build time. Run with the private conversation enabled, as on the preview.
      // eslint-disable-next-line no-restricted-properties
      test.skip(process.env.VITE_PRIVATE_GAME_CONVERSATION !== '1', 'requires the private game conversation build');
      await page.setViewportSize(viewport);
      await openArena(page, {}, {}, converse);
      const chat = page.locator('#edit-chat');
      await attach(page, pieces.slice(0, 2));
      const field = chat.locator('aiur-composer textarea');
      await field.fill('Put these two at the door');
      await field.press('Enter');
      const log = chat.getByRole('log');
      await expect(log.getByText('On it.')).toBeVisible();
      await expect(log.getByText('Put these two at the door', { exact: true })).toBeVisible();
      for (const piece of pieces.slice(0, 2)) await expect(log.getByText(piece, { exact: true })).toBeVisible();
      await expect(log.getByText(/Asset IDs/)).toHaveCount(0);
      await page.screenshot({ path: info.outputPath(`message-sent-${at}.png`) });
      if (viewport.width < 1024) return;
      await openCatalogue(page);
      await expect(chat.getByRole('button', { name: 'Close the chat' })).toBeVisible();
      await expect(page.locator('.editor-asset-browser .asset-browser-asset').first()).toBeVisible();
      await page.screenshot({ path: info.outputPath(`chat-and-catalogue-${at}.png`) });
    });
  }
