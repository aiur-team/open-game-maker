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
/* A menu screen with buttons of its own, as Blobs' fighter select. */
const menu = {
  layout: 'tap',
  buttons: ['a', 'b', 'c', 'd'].map((action, index) => button(action, { side: index < 2 ? 'left' : 'right' })),
};
const inputs = {
  actions: { move: 'stick', aim: 'stick', a: 'button', b: 'button', c: 'button', d: 'button', e: 'button' },
  controls: { ...sets, menu },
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

// #4261: lifted over the bar, Blobs' menu buttons stood on its own Ready, and the area around them took its taps.
test("a menu's own button over the message bar takes its tap, and only the touch buttons take touches", async ({
  page,
}) => {
  await run(page, 'right');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => (await controls(page)).length).toBe(5);
  /* Around and between the play buttons the game gets its touches. */
  await expect(page.locator('.game-frame [data-ogm-control-area]')).toHaveCount(0);
  const ready = await gameFrame(page)!.evaluate(() => {
    const { __fixture: fixture } = window as unknown as { __fixture: { send(type: string, payload: object): void } };
    fixture.send('host.controls', { layout: 'menu' });
    const button = document.createElement('button');
    button.textContent = 'Ready';
    button.id = 'stand-in-ready';
    /* Where Blobs draws it: across the screen, 100 px over the bottom. */
    Object.assign(button.style, { position: 'fixed', inset: 'auto 20px 100px', height: '64px', zIndex: '9' });
    button.addEventListener('click', () => (button.dataset.taps = String(Number(button.dataset.taps ?? 0) + 1)));
    document.body.append(button);
    const { x, y, width, height } = button.getBoundingClientRect();
    return { x, y, width, height };
  });
  const frame = (await page.locator('.game-frame iframe').boundingBox())!;
  const box = { ...ready, x: ready.x + frame.x, y: ready.y + frame.y };
  /* The menu's four buttons, and no stick. */
  await expect.poll(async () => (await controls(page)).map(({ name }) => name).sort()).toEqual(['a', 'b', 'c', 'd']);
  for (const shown of await controls(page))
    expect(shown.y >= box.y + box.height || shown.y + shown.size <= box.y, `${shown.name} keeps off Ready`).toBe(true);
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect
    .poll(() => gameFrame(page)!.evaluate(() => document.getElementById('stand-in-ready')?.dataset.taps))
    .toBe('1');
  /* Without the bar, still on the menu, the areas around the buttons come back as in play. */
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.locator('#edit-chat')).toHaveCount(0);
  await expect(page.locator('.game-frame [data-ogm-control-area]').first()).toBeAttached();
});

// #4271: on a phone on its side the bar lay over the game's own lowest button, as Blobs' title Play.
test("the message bar covers none of the game's own buttons on a phone on its side", async ({ page }) => {
  await run(page, 'right');
  await page.setViewportSize({ width: 844, height: 390 });
  await gameFrame(page)!.evaluate(() => {
    const { __fixture: fixture } = window as unknown as { __fixture: { send(type: string, payload: object): void } };
    fixture.send('host.controls', { layout: 'menu' });
    const button = document.createElement('button');
    button.textContent = 'Play';
    button.id = 'stand-in-play';
    /* Where Blobs draws its title Play on a phone on its side: 3% over the bottom. */
    Object.assign(button.style, { position: 'fixed', inset: 'auto 262px 3%', height: '68px', zIndex: '9' });
    button.addEventListener('click', () => (button.dataset.taps = String(Number(button.dataset.taps ?? 0) + 1)));
    document.body.append(button);
  });
  /* The bar measures itself after the turn; the frame follows it. */
  await expect(async () => {
    const bar = (await page.locator('#edit-chat').boundingBox())!;
    const play = (await gameFrame(page)!.locator('#stand-in-play').boundingBox())!;
    expect(play.y + play.height, 'the whole button stands over the bar').toBeLessThanOrEqual(bar.y);
  }).toPass({ timeout: 10_000 });
  const frame = (await page.locator('.game-frame iframe').boundingBox())!;
  const play = (await gameFrame(page)!.locator('#stand-in-play').boundingBox())!;
  /* Its bottom corners and middle reach it: nothing of the editor's lies over it. */
  for (const [x, y] of [
    [play.x + 4, play.y + play.height - 4],
    [play.x + play.width / 2, play.y + play.height - 4],
    [play.x + play.width - 4, play.y + play.height - 4],
  ] as const) {
    await expect.poll(() => page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName, [x, y])).toBe('IFRAME');
    const inFrame = [x - frame.x, y - frame.y] as const;
    expect(await gameFrame(page)!.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id, inFrame)).toBe(
      'stand-in-play',
    );
  }
  await page.touchscreen.tap(play.x + play.width / 2, play.y + play.height - 4);
  await expect
    .poll(() => gameFrame(page)!.evaluate(() => document.getElementById('stand-in-play')?.dataset.taps))
    .toBe('1');
});

// On a phone on its side the heal and fire buttons lay over the game's hearts and under Pause and Play settings.
for (const hand of ['right', 'left'])
  test(`the buttons at mid height keep clear of the row under the editor's bar, ${hand} hand`, async ({ page }) => {
    const hearts = {
      ...{ id: 'hero.hearts', label: 'Hearts', scope: 'global', path: '/globals/hero.hearts', default: 5 },
      widget: { kind: 'slider', min: 0, max: 10, step: 1 },
    };
    await run(page, hand, { controls: [hearts], editor: { play: ['hero.hearts'] } });
    await expect(page.getByRole('button', { name: 'Play settings', exact: true })).toBeVisible();
    await gameFrame(page)!.evaluate(() => {
      const { __fixture: fixture } = window as unknown as { __fixture: { send(type: string, payload: object): void } };
      fixture.send('host.controls', { layout: 'twin' });
    });
    for (const size of [...sizes, { width: 740, height: 360 }]) {
      await page.setViewportSize(size);
      await expect(async () => {
        const row = await page.locator('.playfold button').evaluateAll((all) =>
          all.map((control) => {
            const { x, y, width, height } = control.getBoundingClientRect();
            return { x, y, right: x + width, bottom: y + height };
          }),
        );
        expect(row.length).toBeGreaterThan(0);
        const top = await gameFrame(page)!.evaluate(() => {
          const { __fixture: fixture } = window as unknown as {
            __fixture: { messages: { t: string; payload: { safe: { top: number } } }[] };
          };
          return fixture.messages.findLast(({ t }) => t === 'viewport')!.payload.safe.top;
        });
        const mids = (await controls(page)).filter(({ name }) => name === 'c' || name === 'd');
        expect(mids).toHaveLength(2);
        for (const { name, x, y, size: width } of mids) {
          const at = `${name} at ${size.width}x${size.height}`;
          expect(y, `${at}, below a 40px row of the game's own`).toBeGreaterThanOrEqual(top + 40);
          for (const button of row)
            expect(x >= button.right || x + width <= button.x || y >= button.bottom || y + width <= button.y, at).toBe(
              true,
            );
        }
      }).toPass({ timeout: 10_000 });
    }
  });

/** The game with every set, running in the editor. */
async function run(page: Page, hand: string, manifest = {}) {
  await page.addInitScript(
    (settings) => localStorage.setItem('ogm.settings', settings),
    JSON.stringify({ touchSide: hand }),
  );
  await openShell(page, 'Goblin Cellar', { manifest: { inputs, ...manifest } });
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
