import { expect, test, type Locator } from '@playwright/test';

import { openChat } from '../../../packages/gm-cli/src/qa-voice-e2e';
import { installAuthRoutes } from './fixtures/auth-routes';
import { installBuildRoutes, openBuildChat } from './support/build-chat-fixtures';
import { openShell } from './support/editor-shell';
import { installApi } from './support/ticket-detail-fixtures';

// Kevin on #3791, 2026-12-22: "also when input is multi line, leave the + and up at bottom corners and expand the text
// area up". The box's lower edge stays where it is, so everything a long message adds is above the buttons.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => isMobile, 'Sets its own viewport.');

const several = 'Three things:\nfaster goblins\na longer bridge';
const long = 'One more thing\n'.repeat(40);

for (const [width, height] of [
  [390, 844],
  [844, 390],
  [1440, 900],
] as const) {
  test(`the message box grows up from its buttons at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openShell(page, 'Goblin Cellar');
    const composer = page.locator('#edit-chat aiur-composer');
    await composer.locator('textarea').click();

    const one = await type(composer, 'Make the goblins faster');
    for (const part of ['attach', 'mic', 'send'] as const)
      expect(one[part], `${part} is level with one line`).toMatchObject({ top: one.text.top, bottom: one.text.bottom });

    for (const message of [several, long]) {
      const grown = await type(composer, message);
      expect(grown.text.top).toBeLessThan(one.text.top);
      for (const part of ['card', 'text', 'attach', 'mic', 'send'] as const)
        expect(grown[part].bottom, `${part} keeps its lower edge`).toBeCloseTo(one[part].bottom, 0);
      expect(grown.attach.left - grown.card.left).toBeCloseTo(grown.card.right - grown.send.right, 0);
      expect(grown.card.top, 'the whole box stays on the page').toBeGreaterThanOrEqual(0);
      expect(grown.reachable, 'nothing covers or cuts off a button').toEqual(['attach', 'mic', 'send']);
    }
    const hidden = await composer.locator('textarea').evaluate((box) => box.scrollHeight - box.clientHeight);
    expect(hidden, 'forty lines scroll inside the box').toBeGreaterThan(0);
  });
}

// A phone on its side in a browser that makes the page lower for the keyboard.
test('several lines keep their buttons on a page of 844x200', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 200 });
  await openShell(page, 'Goblin Cellar');
  const composer = page.locator('#edit-chat aiur-composer');
  await composer.locator('textarea').click();
  expect((await type(composer, several)).reachable).toEqual(['attach', 'mic', 'send']);
});

test("a long text keeps the message box of a task's chat on the page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page);
  await page.goto('/all?test');
  await openBuildChat(page);
  const { card, reachable } = await type(page.locator('#chat-dock-slot aiur-composer'), long);
  expect(card.bottom).toBeLessThanOrEqual(900);
  expect(reachable).toEqual(['attach', 'mic', 'send']);
});

test("the Executor's bar leaves the buttons of a task's window alone", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true });
  await installApi(page);
  await openChat(page, baseURL!, 'Forest backdrop');
  const { reachable } = await type(page.locator('.job-conversation-models aiur-composer'), long);
  expect(reachable).toEqual(['attach', 'mic', 'send']);
});

// ChatComposer.dc.html: `.cbox.pane` has the plain glass fill, and `.rim .orb` one blended ring instead of a border. The
// board clips that ring on Send (`.vx`).
test('the box, its buttons and its icons are drawn as on the approved board', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page);
  await page.goto('/all?test');
  await openBuildChat(page);
  const composer = page.locator('#chat-dock-slot aiur-composer');
  await type(composer, 'Make the goblins faster');
  const look = await composer.evaluate((element) => {
    const part = (name: string) => element.shadowRoot!.querySelector(`[part="${name}"]`)!;
    const card = getComputedStyle(part('card'));
    const rim = getComputedStyle(part('card'), '::before').backgroundImage;
    const button = (name: string) => ({
      border: getComputedStyle(part(name)).borderTopColor,
      ring: getComputedStyle(part(name), '::after').backgroundImage === rim,
      stroke: getComputedStyle(part(name).querySelector('svg')!).strokeWidth,
    });
    return {
      fill: [card.backgroundColor, card.backgroundImage],
      rim: rim.startsWith('linear-gradient('),
      attach: button('attach'),
      mic: button('mic'),
      send: button('send'),
    };
  });
  const border = 'rgba(0, 0, 0, 0)';
  expect(look).toEqual({
    fill: ['rgba(24, 22, 32, 0.55)', 'none'],
    rim: true,
    attach: { border, ring: true, stroke: '2.2px' },
    mic: { border, ring: true, stroke: '2px' },
    send: { border, ring: false, stroke: '2.4px' },
  });
});

/* Writes the text, then says where the box's parts are and which buttons a tap near their lower edge would reach. */
async function type(composer: Locator, message: string) {
  await composer.locator('textarea').fill(message);
  await expect(composer.locator('[part="send"]')).toBeVisible();
  return composer.evaluate((element) => {
    const root = element.shadowRoot!;
    const box = (selector: string) => {
      const { left, top, right, bottom } = root.querySelector(selector)!.getBoundingClientRect();
      return { left, top, right, bottom };
    };
    const buttons = { attach: box('[part="attach"]'), mic: box('[part="mic"]'), send: box('[part="send"]') };
    const reachable = Object.entries(buttons)
      .filter(([part, { left, right, bottom }]) => {
        const [x, y] = [(left + right) / 2, bottom - 4];
        if (document.elementFromPoint(x, y) !== element) return false;
        return root.elementFromPoint(x, y)?.closest('button') === root.querySelector(`[part="${part}"]`);
      })
      .map(([part]) => part);
    return { card: box('.card'), text: box('textarea'), ...buttons, reachable };
  });
}
