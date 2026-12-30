import { readFileSync } from 'node:fs';
import { basename, delimiter, join, resolve } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import type { DesignDoc } from '@ogm/contracts/browser';

import { openShell } from './editor-shell';
import { buildTemplate, installBuiltGame } from './report-pictures';
import { bridgeState, gameFrame } from './visibility';

const UPRIGHT = { width: 390, height: 844 };
const SIDEWAYS = { width: 844, height: 390 };
/* Each size opens its own page: WebKit's phone keeps the size that a page was opened with. */
const sizes = [
  { way: 'upright', size: UPRIGHT },
  { way: 'sideways', size: SIDEWAYS },
];

const button = (action: string, side: string) => ({ action, icon: 'attack', label: action, behavior: 'tap', side });
const controls = { layout: 'tap', buttons: [button('a', 'left'), button('b', 'right')] };
const inputs = { actions: { a: 'button', b: 'button' }, controls: { gameplay: controls, menu: controls } };

type Fixture = {
  messages: { t: string; payload: { h: number; safe: { bottom: number } } }[];
  send(type: string, payload: object): void;
};

/**
 * The editor's message bar over a running game (#4271, #4990): it never covers a button of the game's own. A game that
 * declares `safe-area` runs on under the bar and hears of it in `safe.bottom`; any other game's frame ends above it.
 */
export function messageBarTests(): void {
  test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
  test.skip(({ isMobile }) => !isMobile, 'a finger on a phone');

  /* Real games are built outside this repository: one folder, or several with `:` between them. */
  // eslint-disable-next-line no-restricted-properties
  const builds = process.env.OGM_TEST_GAME_BUILD?.split(delimiter) ?? ['the starter game'];

  for (const { way, size } of sizes)
    test.describe(`a phone ${way}`, () => {
      test.use({ viewport: size });
      for (const isTold of [true, false])
        test(`a game ${isTold ? 'that keeps to the safe area runs under' : 'that says nothing ends above'} the message bar, and its lowest button takes a tap`, async ({
          page,
        }) => {
          await openShell(page, 'Goblin Cellar', { manifest: { inputs, capabilities: isTold ? ['safe-area'] : [] } });
          await play(page);
          await standIn(page);
          await expect(async () => {
            const { bar, frame, told } = await measured(page);
            if (isTold) {
              expect(bottom(frame)).toBe(size.height);
              expect(told.safe.bottom).toBe(size.height - bar.y + gap(bar, size.height));
            } else {
              expect(bottom(frame)).toBe(bar.y - gap(bar, size.height));
              expect(told.safe.bottom).toBe(0);
            }
            expect(told.h).toBe(Math.round(frame.height));
            expect(bottom(await lowest(page))).toBeLessThanOrEqual(bar.y);
          }).toPass({ timeout: 10_000 });
          const { x, y, width, height } = await lowest(page);
          await page.touchscreen.tap(x + width / 2, y + height - 4);
          await expect(gameFrame(page)!.locator('#stand-in')).toHaveAttribute('data-taps', '1');
          /* The host's own buttons too, in play and on a menu of the game's. */
          for (const layout of ['gameplay', 'menu']) {
            await gameFrame(page)!.evaluate((layout) => {
              (window as unknown as { __fixture: Fixture }).__fixture.send('host.controls', { layout });
            }, layout);
            await expect(async () => {
              const { y } = (await page.locator('#edit-chat').boundingBox())!;
              for (const action of ['a', 'b']) {
                const shown = (await page.locator(`.game-frame [data-action="${action}"]`).boundingBox())!;
                expect(bottom(shown), `${action}, ${layout}`).toBeLessThanOrEqual(y);
              }
            }).toPass({ timeout: 10_000 });
          }
        });

      for (const [index, build] of builds.entries())
        test(`the message bar covers no button of build ${index + 1}, ${basename(build)}`, async ({
          page,
        }, testInfo) => {
          test.setTimeout(300_000);
          const isStarter = build === 'the starter game';
          const dist = isStarter ? testInfo.outputPath('game') : resolve(build);
          if (isStarter) await buildTemplate('game-2d', dist);
          await checkBuild(page, dist, size, testInfo.outputPath(`${way}.png`));
        });
    });

  test('a game that keeps to the safe area hears of a taller message bar, and of none', async ({ page }) => {
    await openShell(page, 'Goblin Cellar', { manifest: { inputs, capabilities: ['safe-area'] } });
    const chat = page.locator('#edit-chat');
    /* In Edit as in Play, so nothing moves between them. */
    await expect.poll(async () => (await told(page)).safe.bottom).toBeGreaterThan(50);
    const { bottom: inEdit } = (await told(page)).safe;
    await play(page);
    await expect.poll(async () => (await told(page)).safe.bottom).toBe(inEdit);
    await chat.locator('aiur-composer textarea').click();
    await expect.poll(async () => (await told(page)).safe.bottom, 'the open chat').toBe(0);
    await chat.locator('aiur-composer textarea').fill('More\ngoblins\nplease');
    await chat.getByRole('button', { name: 'Minimise' }).click();
    await expect.poll(async () => (await told(page)).safe.bottom).toBeGreaterThan(inEdit + 20);
  });
}

/** Opens a real build in the editor's Play on a phone of this size, and leaves a picture. */
async function checkBuild(page: Page, dist: string, size: typeof UPRIGHT, picture: string) {
  const read = (file: string) => JSON.parse(readFileSync(join(dist, file), 'utf8')) as unknown;
  const { capabilities, editorCategories } = read('manifest.json') as Record<string, unknown[] | undefined>;
  test.skip(!editorCategories, 'this build has the older editor, whose message bar is beside the game');
  await page.addInitScript(() => localStorage.setItem('ogm.editor.shell', 'preview'));
  await installBuiltGame(page, dist, read('design/design.json') as DesignDoc);
  await page.goto('/g/game?mode=edit&test');
  await expect.poll(() => bridgeState(page), { timeout: 120_000 }).toBe('ready');
  await expect(page.getByRole('progressbar', { name: 'Loading' })).toBeHidden({ timeout: 120_000 });
  await play(page);
  const isTold = capabilities?.includes('safe-area') ?? false;
  await expect(async () => {
    const bar = (await page.locator('#edit-chat').boundingBox())!;
    const frame = (await page.locator('.game-frame iframe').boundingBox())!;
    expect(bottom(frame)).toBe(isTold ? size.height : bar.y - gap(bar, size.height));
    for (const { label, y } of await ownButtons(page))
      expect(y, `"${label}" stands over the bar`).toBeLessThanOrEqual(bar.y - frame.y);
  }).toPass({ timeout: 30_000 });
  /* Buttons drawn on a canvas can only be looked at. */
  await page.screenshot({ path: picture });
  /* The lowest place over the bar is the game's to press, or an app control's that lies there, as a floating stick. */
  const bar = (await page.locator('#edit-chat').boundingBox())!;
  const at = { x: size.width / 2, y: Math.floor(bar.y - gap(bar, size.height)) - 4 };
  const top = await topmost(page, at);
  expect(['game', 'touch control'], 'on top just over the bar').toContain(top);
  if (top === 'touch control') return;
  await gameFrame(page)!.evaluate(() => {
    const seen = window as unknown as { __pressed?: number };
    seen.__pressed = undefined;
    addEventListener('pointerdown', ({ clientY }) => (seen.__pressed = clientY), { capture: true, once: true });
  });
  await page.touchscreen.tap(at.x, at.y);
  await expect
    .poll(() => gameFrame(page)!.evaluate(() => (window as unknown as { __pressed?: number }).__pressed))
    .toBeCloseTo(at.y, 0);
}

/** What a finger meets here. The host lays its touch controls in one layer, right after the game's own frame. */
const topmost = (page: Page, at: { x: number; y: number }) =>
  page.evaluate(({ x, y }) => {
    const element = document.elementFromPoint(x, y);
    if (element?.matches('.game-frame iframe')) return 'game';
    if (element?.closest('.game-frame iframe + div')) return 'touch control';
    return element?.closest('[id]')?.id ?? 'nothing';
  }, at);

/** The buttons that a game draws as elements, by their lower edges. */
const ownButtons = (page: Page) =>
  gameFrame(page)!.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('button, a[href], input, select, [role="button"]')]
      .filter((element) => element.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      .map((element) => ({
        label: element.getAttribute('aria-label') ?? element.textContent?.trim() ?? '',
        y: element.getBoundingClientRect().bottom,
      }))
      .filter(({ y }) => y > 0 && y <= innerHeight),
  );

type Box = { x: number; y: number; width: number; height: number };
const bottom = ({ y, height }: Box) => y + height;
/** What is kept free over the bar: it stands 14px off the page's edge upright and 10px sideways, and 16px are kept. */
const gap = (bar: Box, height: number) => 16 - (height - bottom(bar));

async function play(page: Page) {
  await page.getByRole('group', { name: 'Mode' }).getByRole('button', { name: 'Play', exact: true }).tap();
  await expect(page.locator('.ogm-board.ev[data-playing]')).toBeVisible();
}

/** A button where Blobs draws its title Play on a phone on its side: 3% over the bottom of the safe area. */
const standIn = (page: Page) =>
  gameFrame(page)!.evaluate(() => {
    const { __fixture: fixture } = window as unknown as { __fixture: Fixture };
    const button = document.createElement('button');
    button.textContent = 'Play';
    button.id = 'stand-in';
    Object.assign(button.style, { position: 'fixed', inset: 'auto 25% 3%', height: '68px', zIndex: '9' });
    button.addEventListener('click', () => (button.dataset.taps = String(Number(button.dataset.taps ?? 0) + 1)));
    document.body.append(button);
    setInterval(() => {
      const { safe } = fixture.messages.findLast(({ t }) => t === 'viewport')!.payload;
      button.style.bottom = `calc(${safe.bottom}px + 3%)`;
    }, 50);
  });

const told = (page: Page) =>
  gameFrame(page)!.evaluate(
    () =>
      (window as unknown as { __fixture: Fixture }).__fixture.messages.findLast(({ t }) => t === 'viewport')!.payload,
  );
const measured = async (page: Page) => ({
  bar: (await page.locator('#edit-chat').boundingBox())!,
  frame: (await page.locator('.game-frame iframe').boundingBox())!,
  told: await told(page),
});
const lowest = async (page: Page) => (await gameFrame(page)!.locator('#stand-in').boundingBox())!;
