import { expect, test } from '@playwright/test';

import { openShell } from './support/editor-shell';

// #4461: "where do I change that?" ends in a button that opens the setting, and one with a value also sets it.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', hasTouch: true });
test.skip(({ isMobile }) => isMobile, 'each test sets its own viewport');
// This chat is selected at build time. Run with the private conversation enabled, as on the preview.
// eslint-disable-next-line no-restricted-properties
test.skip(process.env.VITE_PRIVATE_GAME_CONVERSATION !== '1', 'requires the private game conversation build');

const headers = { 'x-ogm-user-id': 'u1' };
const shield = { control: 'boss.shield', label: 'Shield window' };
const show = [
  { ...shield, suggest: 4 },
  { panel: 'arena/monsters', label: 'Monsters' },
  { ids: ['gone'], canvas: 'arena', label: 'Lava pool' },
];

for (const size of [
  { width: 1180, height: 820 },
  { width: 844, height: 390 },
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(`a reply opens the setting it means at ${size.width}x${size.height}`, async ({ page }, info) => {
    await page.setViewportSize(size);
    let seq = 0;
    const api = await openShell(page, 'Goblin Cellar', {
      routes: () =>
        page.route('**/api/v1/games/game/conversation/messages**', (route, request) => {
          const takes = ['context', 'changes', 'things', 'show'];
          if (request.method() !== 'POST')
            return route.fulfill({ headers, json: { messages: [], nextAfter: 0, takes } });
          const body = request.postDataJSON() as { message: string; show?: true };
          expect(body.show).toBe(true);
          const at = new Date().toISOString();
          const turn = { id: `turn_${++seq}`, seq, sentAt: at, repliedAt: at, attachments: [], admissionError: null };
          const none = { stopJobId: null, proposal: null, jobId: null, change: null, changed: null };
          const reply = 'The Chief shields himself. You could make that longer or shorter.';
          const shown = body.message === 'Where?' ? [shield] : show;
          return route.fulfill({ headers, json: { ...body, ...turn, ...none, reply, show: shown } });
        }),
    });
    const chat = page.locator('#edit-chat');
    const box = page.locator('aiur-composer textarea').filter({ visible: true });
    const button = (name: string) => chat.getByRole('button', { name, exact: true });
    const still = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
    const row = page.locator('.host[data-hailed] > .ogm-dev-control');

    await box.fill('Where?');
    await box.press('Enter');
    await expect(button('Shield window')).toBeInViewport({ ratio: 1 });
    expect((await button('Shield window').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await still('one');
    await button('Shield window').click();
    /* From 1200px on the panel stands beside the chat, which stays until its X (#5150). Else the chat makes way. */
    const stays = size.width >= 1200;
    await expect(button('Shield window')).toBeVisible({ visible: stays });
    await expect(row).toContainText('Shield window');
    await expect(row).toBeInViewport({ ratio: 1 });
    await expect(row.locator('input').first()).toBeFocused();
    await still('row');
    expect(api.transactions).toHaveLength(0);

    await box.fill('It is too hard');
    await box.press('Enter');
    await expect(button('Shield window 4 s')).toBeInViewport({ ratio: 1 });
    await expect(chat.getByText('Not there any more')).toBeVisible();
    await expect(button('Lava pool')).toBeDisabled();
    await still('three');
    expect(api.transactions).toHaveLength(0);
    /* The other buttons open the panel only. What is suggested is marked there, where the knob would stand. */
    await button('Monsters').click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const tip = page.getByRole('img', { name: 'Suggested: 4s' });
    await expect(tip).toBeVisible();
    await tip.scrollIntoViewIfNeeded();
    await still('suggested');
    const middle = async () => {
      const { x, width } = (await tip.boundingBox())!;
      return x + width / 2;
    };
    const slider = page.getByRole('slider', { name: 'Shield window' });
    const { x, width } = (await slider.boundingBox())!;
    expect(Math.abs((await middle()) - (x + 12 + 0.8 * (width - 24)))).toBeLessThan(2);
    await box.click();
    await button('Shield window 4 s').click();
    await expect(row).toContainText('Shield window');
    await expect.poll(() => api.transactions.length).toBe(1);
    await expect(tip).toHaveCount(0);
    await still('set');
    await box.click();
    await expect(chat.getByText('Shield window 2 → 4 s')).toBeVisible();
    await button('Undo').click();
    await expect.poll(() => api.transactions.length).toBe(2);
    await expect(button('Shield window 4 s')).toBeVisible();
  });
}
