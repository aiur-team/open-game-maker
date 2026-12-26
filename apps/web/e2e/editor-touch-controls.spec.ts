import { expect, test, type Page } from '@playwright/test';

import { openShell } from './support/editor-shell';
import { gameFrame } from './support/visibility';

// Core #3852: while a game ran in the editor, the message bar lay over its lowest touch buttons.
const sizes = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 834, height: 1194 },
  /* What an open keyboard leaves of a phone's page in a browser that shrinks it. */
  { width: 390, height: 508 },
];

const button = (action: string, place = {}) => ({ action, icon: 'attack', label: action, behavior: 'tap', ...place });
/* One set for each way the host places controls, as games with an editor declare them. */
const sets = {
  gameplay: {
    ...{ layout: 'stick', stick: 'move', buttonLayout: 'diamond' },
    buttons: [button('a', { slot: 'bottom', primary: true }), button('b'), button('c'), button('d')],
  },
  cluster: { layout: 'stick', stick: 'move', buttons: ['a', 'b', 'c', 'd', 'e'].map((action) => button(action)) },
  twin: {
    ...{ layout: 'two-stick', stick: 'move', secondStick: 'aim', secondStickMode: 'floating', secondStickTap: 'a' },
    buttons: [
      button('b', { position: 'bottom-center' }),
      button('c', { position: 'mid-left' }),
      button('d', { position: 'mid-right' }),
      button('e'),
    ],
  },
  edges: {
    layout: 'tap',
    buttons: ['a', 'b', 'c', 'd'].map((action, index) => button(action, { side: index < 2 ? 'left' : 'right' })),
  },
  pad: { layout: 'dpad', stick: 'move', buttons: [button('a'), button('b')] },
};
const inputs = {
  actions: { move: 'stick', aim: 'stick', a: 'button', b: 'button', c: 'button', d: 'button', e: 'button' },
  controls: sets,
};

/* The diamond set over a line `bottom` px down the page. Play has it over the page's own bottom edge. */
const diamond = (width: number, bottom: number) => [
  { name: 'move', x: 24, y: bottom - 156, size: 100 },
  { name: 'a', x: width - 138, y: bottom - 88, size: 64 },
  { name: 'b', x: width - 132, y: bottom - 182, size: 52 },
  { name: 'c', x: width - 182, y: bottom - 132, size: 52 },
  { name: 'd', x: width - 82, y: bottom - 132, size: 52 },
];

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => !isMobile, 'touch controls show on a touch screen');

for (const hand of ['right', 'left'])
  test(`the message bar covers no touch control while the game runs in the editor, ${hand} hand`, async ({ page }) => {
    await run(page, hand);
    for (const size of sizes) {
      await page.setViewportSize(size);
      for (const [layout, set] of Object.entries(sets)) {
        await gameFrame(page)!.evaluate((layout) => {
          const { __fixture: fixture } = window as unknown as {
            __fixture: { send(type: string, payload: object): void };
          };
          fixture.send('host.controls', { layout });
        }, layout);
        const { stick, secondStick } = set as { stick?: string; secondStick?: string };
        const declared = [stick, secondStick, ...set.buttons.map(({ action }) => action)].filter((name) => name);
        await expect
          .poll(() => reached(page), `the ${layout} set at ${size.width}x${size.height}`)
          .toEqual(declared.sort());
      }
    }
  });

test('the touch controls stand on the message bar, however tall, and without it where play has them', async ({
  page,
}) => {
  await run(page, 'right');
  const chat = page.locator('#edit-chat');
  const field = chat.locator('aiur-composer textarea');
  const minimise = chat.getByRole('button', { name: 'Minimise' });
  for (const size of sizes) {
    await page.setViewportSize(size);
    for (const lines of [1, 3]) {
      await field.click();
      await expect(minimise).toBeVisible();
      await expect.poll(() => controls(page), 'the open chat').toEqual(diamond(size.width, size.height));
      await field.fill(Array(lines).fill('More goblins').join('\n'));
      await minimise.click();
      await expect(minimise).toBeHidden();
      await expect(async () => {
        const [bar, shown] = [(await chat.boundingBox())!, await controls(page)];
        expect(bar.height).toBeGreaterThan(lines * 22);
        /* As far over the bar as play has them over the page's edge, give or take the bar's own margin. */
        const line = shown[0]!.y + 156;
        expect(bar.y - line).toBeGreaterThanOrEqual(0);
        expect(bar.y - line).toBeLessThanOrEqual(8);
        expect(shown).toEqual(diamond(size.width, line));
        expect(await reached(page)).toEqual(['a', 'b', 'c', 'd', 'move']);
      }).toPass({ timeout: 20_000 });
    }
  }

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(chat).toHaveCount(0);
  for (const size of sizes) {
    await page.setViewportSize(size);
    await expect.poll(() => controls(page), 'play').toEqual(diamond(size.width, size.height));
  }
});

/** The game with every set, running in the editor. */
async function run(page: Page, hand: string) {
  await page.addInitScript(
    (settings) => localStorage.setItem('ogm.settings', settings),
    JSON.stringify({ touchSide: hand }),
  );
  await openShell(page, 'Goblin Cellar', { manifest: { inputs } });
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.locator('.game-frame [data-stick="move"]')).toBeVisible();
}

/** Each touch control, where it stands. */
const controls = (page: Page) =>
  page.locator('.game-frame :is([data-stick], [data-action])').evaluateAll((all) =>
    all.map((control) => {
      const { x, y, width } = control.getBoundingClientRect();
      const { stick, action } = (control as HTMLElement).dataset;
      return { name: stick ?? action!, x, y, size: width };
    }),
  );
/** The touch controls that a finger on their middle reaches. */
const reached = (page: Page) =>
  page.locator('.game-frame :is([data-stick], [data-action])').evaluateAll((all) =>
    all
      .filter((control) => {
        const { x, y, width, height } = control.getBoundingClientRect();
        return control.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      })
      .map((control) => (control as HTMLElement).dataset.stick ?? (control as HTMLElement).dataset.action!)
      .sort(),
  );
