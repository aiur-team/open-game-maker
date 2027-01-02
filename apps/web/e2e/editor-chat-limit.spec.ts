import { expect, test } from '@playwright/test';

import { openShell } from './support/editor-shell';

// #5031: out of minerals, the game's own chat said one line and nothing about when it goes on.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', hasTouch: true });
test.skip(({ isMobile }) => isMobile, 'each test sets its own viewport');
// This chat is selected at build time. Run with the private conversation enabled, as on the preview.
// eslint-disable-next-line no-restricted-properties
test.skip(process.env.VITE_PRIVATE_GAME_CONVERSATION !== '1', 'requires the private game conversation build');

const headers = { 'x-ogm-user-id': 'u1' };
const wish = 'Make the torches warmer';

for (const size of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 1180, height: 820 },
]) {
  test(`out of minerals the chat says when it goes on at ${size.width}x${size.height}`, async ({ page }, info) => {
    await page.setViewportSize(size);
    const resetsAt = new Date(Date.now() + 3_600_000).toISOString();
    const reminders: unknown[] = [];
    const turns: object[] = [];
    await openShell(page, 'Goblin Cellar', {
      routes: async () => {
        await page.route('**/api/v1/games/game/conversation/messages**', (route, request) => {
          if (request.method() !== 'POST')
            return route.fulfill({ headers, json: { messages: turns, nextAfter: turns.length, takes: ['context'] } });
          const { requestId, message } = request.postDataJSON() as { requestId: string; message: string };
          const at = new Date().toISOString();
          const turn = {
            ...{ seq: 1, id: 'turn_1', requestId, message, sentAt: at, reply: 'On it.', repliedAt: at },
            ...{ proposal: { kind: 'feature', complexity: 1, plan: { title: wish } }, jobId: null, stopJobId: null },
            ...{ admissionError: 'energy_limit_reached', admissionResetsAt: resetsAt, attachments: [] },
          };
          turns.push(turn);
          return route.fulfill({ headers, json: turn });
        });
        await page.route('**/api/v1/energy/reminders', (route) => {
          reminders.push(route.request().postDataJSON());
          return route.fulfill({ status: 204 });
        });
      },
    });
    const box = page.locator('aiur-composer textarea').filter({ visible: true });
    await box.fill(wish);
    await box.press('Enter');
    const sheet = page.getByRole('dialog', { name: 'Out of Minerals' });
    await expect(sheet).toContainText(`“${wish}” is saved`);
    for (const name of ['Remind me', 'Edit by hand'])
      await expect(sheet.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath('limit.png') });
    await sheet.getByRole('button', { name: 'Remind me' }).click();
    await expect(sheet.getByRole('button', { name: 'Reminder set' })).toBeDisabled();
    expect(reminders).toEqual([{ at: resetsAt, request: wish, url: '/g/game?mode=edit' }]);

    /* By hand: the editor stays as it is, and the chat is out of the way. */
    const url = page.url();
    await sheet.getByRole('button', { name: 'Edit by hand' }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page.locator('#edit-chat').getByText(wish)).not.toBeInViewport();
    expect(page.url()).toBe(url);
  });
}
