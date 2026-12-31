import { expect, test, type Page } from '@playwright/test';

import { arenaGame, middle, mode, openArena } from './support/editor-arena';
import { expectForFinger, expectPlayControlsFree, PHONE } from './support/editor-finger';

/* Issue 4455: the Look panel over a running SDK game whose scene has a light (prototypes/ui/editor-look). */

// It loads the shell and an SDK game twice.
test.describe.configure({ timeout: 180_000 });

const forest = {
  version: 1,
  lighting: {
    ambient: { color: '#ffc982', intensity: 0.55 },
    grade: { temperature: 0, saturation: 1, contrast: 1 },
    shafts: {
      ...{ direction: 1.1, color: '#ffb04a', intensity: 0.4, count: 4, reach: 0.45, width: 0.05, pool: 0.8 },
      ...{ cycle: 8, chance: 0.6, when: { weather: ['clear', 'partly-cloudy'] } },
    },
    clouds: { coverage: 0.45, scale: 0.55, speed: 0.015, direction: 0.3, shadow: 0.4, sun: 0.35 },
    lights: [
      {
        ...{ id: 'torch', x: 0, y: 0, radius: 2.4, color: '#ff9a3c', intensity: 0.7 },
        flicker: { amount: 0.3, rate: 7, seed: 3 },
      },
    ],
  },
  focus: { mode: 'tiltShift', target: 'player', smoothing: 0.15, strength: 0.3, range: 0.4 },
  atmosphere: { haze: { color: '#aabbcc', density: 0.2 } },
  particles: {
    emitters: [{ preset: 'forest-leaves', at: [0, 4, 0] }],
    wind: { direction: [1, -0.25, 0.3], strength: 0.8, seed: 3 },
  },
};
const look = (label: string, zoom: number, temperature: number, intensity: number) => ({
  ...{ id: label.toLowerCase().replace(' ', '-'), label, values: { 'look.zoom': zoom } },
  ...{
    picture: 'media/editor/goblin-scout.png',
    hd2d: { lighting: { ambient: { intensity }, grade: { temperature } } },
  },
});
const control = (id: string, label: string, widget: object, fallback: unknown) => ({
  ...{ id, label, scope: 'global', path: `/globals/${id}`, default: fallback, widget },
});
const pixels = ['Off', 'Soft', 'Crisp'].map((label) => ({ value: label.toLowerCase(), label }));
const manifest = {
  controls: [
    control('look.zoom', 'Zoom', { kind: 'slider', min: 0.5, max: 2, step: 0.1, unit: '×' }, 1.1),
    control('look.pixels', 'Pixels', { kind: 'choice', options: pixels }, 'crisp'),
    control('look.scenes', 'Light', { kind: 'hd2d' }, {}),
  ],
  editorCategories: [
    {
      ...{ id: 'arena', label: 'Arena', icon: 'swords-crossed', canvas: 'arena' },
      subcategories: [
        {
          ...{ id: 'look', label: 'Look', kind: 'look', controls: ['look.zoom', 'look.pixels'] },
          presets: [look('Noon', 1.1, 0, 0.9), look('Golden hour', 1.2, 0.5, 0.7), look('Night', 1.1, -0.6, 0.2)],
        },
        { ...{ id: 'monsters', label: 'Monsters', kind: 'assets' }, items: [{ id: 'goblin', label: 'Goblin Scout' }] },
      ],
    },
  ],
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const slider = (page: Page, name: string) => page.getByRole('slider', { name, exact: true });
const tab = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Light' }).getByRole('button', { name, exact: true });
const warmth = async (page: Page) => (await arenaGame(page)).light?.lighting.grade?.temperature;

async function drag(page: Page, name: string, to: number) {
  await slider(page, name).scrollIntoViewIfNeeded();
  const box = (await slider(page, name).boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to, y, { steps: 20 });
}

for (const [held, viewport] of [
  ['as the device is held', undefined],
  ['on an iPad held sideways', { width: 1180, height: 820 }],
  ['on a phone held sideways', { width: 844, height: 390 }],
] as const)
  test(`the light follows a drag, is one Undo and is there after a reload, ${held}`, async ({ page }, testInfo) => {
    if (viewport) await page.setViewportSize(viewport);
    const jobs: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && /\/jobs\b/u.test(request.url())) jobs.push(request.url());
    });
    const api = await openArena(page, manifest, { light: forest });
    await expect(tab(page, 'Light')).toHaveAttribute('aria-pressed', 'true');
    await drag(page, 'Warmth', 0.7);
    await expect.poll(() => warmth(page)).toBeGreaterThan(0.2);
    expect(api.transactions).toHaveLength(0);
    await page.mouse.up();
    const set = Number(await slider(page, 'Warmth').inputValue());
    await expect.poll(() => warmth(page)).toBe(set);
    await expect.poll(() => api.transactions.length).toBe(1);
    /* One a frame at most, for twenty moves. */
    expect((await arenaGame(page)).lights.length).toBeLessThanOrEqual(21);
    await testInfo.attach('light', { body: await page.screenshot(), contentType: 'image/png' });

    await button(page, 'Undo').click();
    await expect.poll(() => warmth(page)).toBe(0);
    await expect(slider(page, 'Warmth')).toHaveValue('0');
    await expect(button(page, 'Undo')).toBeDisabled();
    await button(page, 'Redo').click();
    await expect.poll(() => warmth(page)).toBe(set);
    await page.reload();
    await expect(slider(page, 'Warmth')).toHaveValue(String(set));
    await expect.poll(() => warmth(page)).toBe(set);
    expect(jobs).toEqual([]);
  });

test('a look sets light and settings, Compare and the picture show the saved ones', async ({ page }, testInfo) => {
  await openArena(page, manifest, { light: forest });
  await button(page, 'Golden hour').click();
  await expect.poll(() => warmth(page)).toBe(0.5);
  await expect(button(page, 'Golden hour')).toHaveAttribute('aria-pressed', 'true');
  await expect(slider(page, 'Zoom')).toHaveValue('1.2');
  await testInfo.attach('looks', { body: await page.screenshot(), contentType: 'image/png' });

  await button(page, 'Compare').scrollIntoViewIfNeeded();
  const { x, y } = await middle(button(page, 'Compare'));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect.poll(() => warmth(page)).toBe(0);
  await expect.poll(async () => (await arenaGame(page)).globals['look.zoom']).toBe(1.1);
  await page.mouse.up();
  await expect.poll(() => warmth(page)).toBe(0.5);

  await button(page, 'Saved and now, side by side').click();
  const line = page.getByRole('slider', { name: 'Drag to compare' });
  await expect(line).toBeVisible();
  expect(await warmth(page)).toBe(0.5);
  await testInfo.attach('split', { body: await page.screenshot(), contentType: 'image/png' });
  /* The line stays in the part of the game the panel leaves free. */
  const panel = (await page.locator('[data-editor-nav]:has(.light-tabs)').boundingBox())!;
  const grip = (await line.boundingBox())!;
  expect(grip.x + grip.width <= panel.x || grip.y + grip.height <= panel.y || grip.x >= panel.x + panel.width).toBe(
    true,
  );

  await button(page, 'Undo').click();
  await expect(line).toHaveCount(0);
});

test('every part of the light has its rows, and a weather is only a preview', async ({ page }, testInfo) => {
  const api = await openArena(page, manifest, { light: forest });
  for (const [name, row] of [
    ['Sun shafts', 'Brightness'],
    ['Clouds', 'Cover'],
    ['Focus', 'Blur'],
    ['Particles', 'Leaves'],
  ] as const) {
    await tab(page, name).click();
    await expect(slider(page, row)).toBeVisible();
    await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
  }
  await tab(page, 'Weather').click();
  await page.getByRole('group', { name: 'Preview' }).getByRole('button', { name: 'Rain' }).click();
  await expect.poll(async () => (await arenaGame(page)).weather).toBe('rain');
  expect(api.transactions).toHaveLength(0);
  await page.getByRole('group', { name: 'Shafts in' }).getByRole('button', { name: 'Rain' }).click();
  await expect
    .poll(async () => (await arenaGame(page)).light?.lighting.shafts?.when?.weather)
    .toEqual(['clear', 'partly-cloudy', 'rain']);
  expect((await arenaGame(page)).weather).toBe('rain');
  await testInfo.attach('Weather', { body: await page.screenshot(), contentType: 'image/png' });
});

test('a finger works the light on a phone, and play has its buttons free', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'a touch screen');
  await page.setViewportSize(PHONE);
  const jump = { action: 'jump', icon: 'jump', label: 'Jump', behavior: 'tap', slot: 'bottom' };
  const gameplay = { layout: 'stick', stick: 'move', buttonLayout: 'diamond', buttons: [jump] };
  const inputs = { actions: { move: 'stick', jump: 'button' }, controls: { gameplay } };
  await openArena(page, { ...manifest, inputs }, { light: forest });
  await expectForFinger(button(page, 'Golden hour'), button(page, 'Keep this look'));
  await button(page, 'Golden hour').tap();
  await expect.poll(() => warmth(page)).toBe(0.5);
  await expectForFinger(button(page, 'Saved and now, side by side'));
  for (const name of ['Sun shafts', 'Clouds', 'Weather', 'Light', 'Focus', 'Particles'])
    await expectForFinger(tab(page, name));
  await tab(page, 'Weather').tap();
  const rain = page.getByRole('group', { name: 'Shafts in' }).getByRole('button', { name: 'Rain' });
  await rain.scrollIntoViewIfNeeded();
  await expectForFinger(rain);

  await mode(page, 'Play').tap();
  await expect(page.locator('.light-tabs')).toHaveCount(0);
  await expectPlayControlsFree(page);
});

test('a game without such a light has only its own look settings', async ({ page }, testInfo) => {
  await openArena(page, {
    ...manifest,
    controls: manifest.controls.slice(0, 2),
    editorCategories: manifest.editorCategories.map((category) => ({
      ...category,
      subcategories: [{ ...category.subcategories[0], presets: undefined }, ...category.subcategories.slice(1)],
    })),
  });
  await expect(slider(page, 'Zoom')).toBeVisible();
  await expect(page.getByRole('slider')).toHaveCount(1);
  await expect(page.getByRole('group', { name: 'Light' })).toHaveCount(0);
  await expect(button(page, 'Compare')).toBeDisabled();
  await testInfo.attach('plain', { body: await page.screenshot(), contentType: 'image/png' });
});
