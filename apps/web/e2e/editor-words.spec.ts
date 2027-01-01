import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';

import { openShell } from './support/editor-shell';
import { bridgeState, gameFrame } from './support/visibility';

/* Issue 4457: the texts of a game, changed in place, in a real SDK game (fixtures/lines-game.ts). */
test.use({ serviceWorkers: 'block' });
test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

type Text = { id: string; text: string; speaker?: string };
type Thing = { id: string; name: string; x: number; lines: string[] };
type Changed = Record<string, string | { text: string; speaker: string }>;
/** People who talk. */
const people: Text[] = [
  { id: 'kit.1', text: 'Fresh bread, {name}!', speaker: 'Kit' },
  { id: 'kit.2', text: 'Come back soon.', speaker: 'Kit' },
  { id: 'ari.1', text: 'The bridge is out.', speaker: 'Ari' },
];
/** A puzzle, whose hints nobody says. */
const hints: Text[] = [
  { id: 'hint.1', text: 'Clear {count} rows.' },
  { id: 'hint.2', text: 'Well done.' },
];

/** The chip with the texts, and what is saved meanwhile. */
async function open(page: Page, texts: Text[], chip = 'Words', things: Thing[] = []) {
  const saved: unknown[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/transactions'))
      saved.push(...(request.postDataJSON() as { commands: unknown[] }).commands);
  });
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('./fixtures/lines-game.ts', import.meta.url))],
    ...{ bundle: true, format: 'esm', platform: 'browser', write: false, define: { __GM_BUILD__: '"test"' } },
  });
  const file = (type: string) => ({
    contentType: 'application/octet-stream',
    headers: { 'x-ogm-asset-content-type': type, 'x-ogm-transformed-integrity': 'identity' },
  });
  await openShell(page, 'Goblin Cellar', {
    manifest: {
      capabilities: ['live-edit'],
      controls: [
        {
          ...{ id: 'words.lines', label: 'Lines', scope: 'global', path: '/globals/lines', default: {} },
          widget: { kind: 'lines', maxLength: 60 },
        },
      ],
      editorCategories: [
        {
          ...{ id: 'text', label: 'Text', icon: 'sliders' },
          subcategories: [{ id: 'words', label: chip, kind: 'controls', controls: ['words.lines'] }],
        },
      ],
    },
    routes: async () => {
      await page.route('**/api/v1/artifacts/bytes/game/**/index.html*', (route) =>
        route.fulfill({
          ...file('text/html'),
          body: `<body><div id="canvas"></div><script>window.__texts=${JSON.stringify(texts)};window.__things=${JSON.stringify(things)}</script><script type="module" src="./lines-game.js"></script></body>`,
        }),
      );
      await page.route('**/api/v1/artifacts/bytes/game/**/lines-game.js', (route) =>
        route.fulfill({ ...file('text/javascript'), body: Buffer.from(outputFiles[0]!.contents) }),
      );
    },
  });
  await expect.poll(() => bridgeState(page)).toBe('ready');
  await expect(page.locator('.ev .one')).toHaveCount(texts.length);
  return () => saved.map((command) => (command as { value?: Changed }).value);
}
const said = (page: Page) => gameFrame(page)!.evaluate(() => document.getElementById('said')!.textContent);
const line = (page: Page, text: string) => page.locator('.ev .one', { hasText: text });
const field = (page: Page) => page.locator('.ev .one textarea');
const mode = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Mode' }).getByRole('button', { name, exact: true });

test('the game says each letter at once, one Undo takes back one line, and Play goes on', async ({ page }) => {
  const saved = await open(page, people);
  const rolls = { text: 'Warm rolls, {name}', speaker: 'Kit' };
  await expect(page.locator('.ev .talks .cap')).toHaveText(['On screen', 'Kit', 'Ari']);
  await line(page, 'Fresh bread').getByRole('button').click();
  await field(page).fill('Warm rolls, {name}');
  await expect.poll(() => said(page)).toBe('Warm rolls, Kim');
  expect(saved()).toEqual([]);
  await field(page).press('Enter');
  await expect.poll(saved).toEqual([{ 'kit.1': rolls }]);

  await line(page, 'The bridge').getByRole('button').click();
  await field(page).fill('The bridge is back.');
  await field(page).press('Enter');
  await expect.poll(saved).toHaveLength(2);
  expect(saved()[1]).toEqual({ 'kit.1': rolls, 'ari.1': { text: 'The bridge is back.', speaker: 'Ari' } });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(line(page, 'The bridge is out.')).toBeVisible();
  await expect(line(page, 'Warm rolls')).toBeVisible();

  await mode(page, 'Play').click();
  await expect(page.locator('.ev .talks')).toHaveCount(0);
  await expect.poll(() => said(page)).toBe('Warm rolls, Kim');
  await gameFrame(page)!.evaluate(() => document.dispatchEvent(new Event('pointerdown')));
  await mode(page, 'Edit').click();
  /* What is said now has moved on. */
  await expect(page.locator('.ev .talks section').first()).toContainText('Come back soon.');

  await line(page, 'Warm rolls').getByRole('button', { name: 'Reset this line' }).click();
  await expect(line(page, 'Fresh bread')).toBeVisible();
});

/* No change in the panel: only the game's declaration is another. */
test('the same for the hints of a puzzle, by the keys alone', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has no keys');
  const saved = await open(page, hints, 'Hints');
  await expect(page.locator('.ev .who')).toHaveCount(0);
  const find = page.getByRole('textbox', { name: 'Find a line' });
  await find.focus();
  await page.keyboard.type('clear');
  await expect(page.locator('.ev .one')).toHaveCount(1);
  for (
    let press = 0;
    press < 6 &&
    !(await line(page, 'Clear')
      .getByRole('button')
      .evaluate((it) => it === document.activeElement));
    press++
  )
    await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.type(' Now!');
  await expect.poll(() => said(page)).toBe('Clear 3 rows. Now!');
  await page.keyboard.press('Enter');
  await expect.poll(saved).toEqual([{ 'hint.1': 'Clear {count} rows. Now!' }]);
  await expect(line(page, 'Clear').locator('button.text')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Reset this line' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => said(page)).toBe('Clear 3 rows.');
  await expect(line(page, 'Clear').locator('button.text')).toBeFocused();
  await page.getByRole('button', { name: 'Undo', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => said(page)).toBe('Clear 3 rows. Now!');
});

/* A real keyboard of a device covers the page from below and tells it through `visualViewport`. */
for (const [name, size, keyboard] of [
  ['an iPad on its side', { width: 1180, height: 820 }, 400],
  ['a phone on its side', { width: 844, height: 390 }, 200],
  ['an upright phone', { width: 390, height: 844 }, 336],
] as const)
  test(`the open line stands above the keyboard of ${name}`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'the sizes are set here');
    await page.setViewportSize(size);
    await open(page, people);
    await line(page, 'The bridge').getByRole('button').click();
    await page.evaluate((covered) => {
      Object.defineProperty(window.visualViewport, 'height', { get: () => window.innerHeight - covered });
      window.visualViewport!.dispatchEvent(new Event('resize'));
    }, keyboard);
    await expect(page.locator('.ogm-board.ev')).toHaveAttribute('data-keyboard', /.*/u);
    await expect(field(page)).toBeFocused();
    /* The panel glides to its place. */
    await expect
      .poll(async () => {
        const { y, height } = (await page.locator('.ev .one.open').boundingBox())!;
        return y >= 0 && y + height <= size.height - keyboard;
      })
      .toBe(true);
    await expect(page.locator('.edit-workspace-chat')).toBeHidden();
    await field(page).fill('The bridge is back.');
    await field(page).press('Enter');
    await expect(page.locator('.ogm-board.ev')).not.toHaveAttribute('data-keyboard', /.*/u);
    await expect(page.locator('.edit-workspace-chat')).toBeVisible();
  });

test('a thousand lines open at once', async ({ page }) => {
  const many = Array.from({ length: 1_000 }, (_, at) => ({ id: `l.${at}`, text: `Line number ${at}.` }));
  await open(page, many);
  const tab = page.getByRole('textbox', { name: 'Find a line' });
  await tab.fill('number 99');
  await expect(page.locator('.ev .one')).toHaveCount(11);
  /* From the list of eleven back to all of them, on a slow machine as well. */
  const ms = await page.evaluate(async () => {
    const clear = document.querySelector<HTMLButtonElement>('.ev .asked [aria-label="Clear"]')!;
    const start = performance.now();
    clear.click();
    while (document.querySelectorAll('.ev .one').length < 1_000) await new Promise(requestAnimationFrame);
    return performance.now() - start;
  });
  test.info().annotations.push({ type: 'ms', description: String(ms) });
  expect(ms).toBeLessThan(1_000);
});

/* Issue 4465: the same for somebody and for a sign that nobody speaks. */
for (const [what, texts, thing, other] of [
  ['somebody', people, { id: 'npc:kit', name: 'Kit', x: 0.3, lines: ['kit.1', 'kit.2'] }, 'The bridge'],
  ['a sign', hints, { id: 'sign', name: 'Sign', x: 0.3, lines: ['hint.1'] }, 'Well done'],
] as const)
  test(`a tap on ${what} shows what it says, and a line can be looked at`, async ({ page, isMobile }) => {
    const saved = await open(page, [...texts], 'Words', [{ ...thing, lines: [...thing.lines] }]);
    const tap = async (x: number) => {
      const { x: left, y, width, height } = (await page.locator('.game-frame').first().boundingBox())!;
      /* High up: a phone's panel covers the rest. */
      const at = [left + width * x, y + height * 0.3] as const;
      await (isMobile ? page.touchscreen.tap(...at) : page.mouse.click(...at));
    };
    await tap(0.3);
    await expect(page.locator('.ev .one')).toHaveCount(thing.lines.length);
    await expect(page.locator('.ev .who').getByRole('button', { name: thing.name, pressed: true })).toBeVisible();
    await expect(page.locator('.ev-canvas .selring')).toBeVisible();
    await expect(field(page)).toBeVisible();
    await expect(field(page)).not.toBeFocused();
    await field(page).fill('Now it says this.');
    await expect.poll(() => said(page)).toBe('Now it says this.');

    await tap(0.55);
    await expect(page.locator('.ev .one')).toHaveCount(texts.length);
    const now = 'Now it says this.';
    const { speaker } = texts[0]!;
    await expect.poll(saved).toEqual([{ [thing.lines[0]!]: speaker ? { text: now, speaker } : now }]);
    await line(page, other).getByRole('button').first().click();
    await page.getByRole('button', { name: 'Show in the game' }).click();
    await expect.poll(() => said(page)).toContain(other);
    /* The story has not moved. */
    await mode(page, 'Play').click();
    await expect.poll(() => said(page)).toBe('Now it says this.');
    await expect(page.locator('.ev-canvas [data-tool="words"]')).toHaveCount(0);
  });
