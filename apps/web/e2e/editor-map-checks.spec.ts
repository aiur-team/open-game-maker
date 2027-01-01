import { expect, test, type Page } from '@playwright/test';

import { cleanupSceneRoots } from '../../../services/api/test/scenes-fixture';
import { card } from './support/editor-arena';
import { cardsOf, openNewScene, openSceneEditor } from './support/scene-editor';

/* What the map says about a drawing (#4458), with a real SDK game that looks at it (fixtures/scene-game.ts). */
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupSceneRoots);

type Hue = 'orange' | 'green' | 'none';
/** What colour a cell is marked with, on a line through its middle: its edge is also where a selected piece has one. */
const markAt = (page: Page, at: { x: number; y: number; reach: number }) =>
  page.locator('canvas[aria-label="Map"]').evaluate((canvas: HTMLCanvasElement, { x, y, reach }): Hue => {
    const box = canvas.getBoundingClientRect();
    const ratio = canvas.width / box.width;
    const left = Math.round((x - box.x - reach) * ratio);
    const top = Math.round((y - box.y) * ratio);
    const { data } = canvas.getContext('2d')!.getImageData(left, top, Math.round(2 * reach * ratio), 2);
    /* The pieces are grey. */
    for (let at = 0; at < data.length; at += 4) {
      const [r, g, b] = [data[at]!, data[at + 1]!, data[at + 2]!];
      if (r > g + 20 && g > b + 20) return 'orange';
      if (g > r + 20 && g > b + 20) return 'green';
    }
    return 'none';
  }, at);

test('the cells that keep a scene out are marked while it is drawn', async ({ page }, { project }) => {
  const { cell, saved } = await openNewScene(page, ['doorway', 'floor']);
  const tap = async (piece: string, x: number, y: number) => {
    await card(page, piece).click();
    const at = await cell(x, y);
    if (project.name === 'phone') await page.touchscreen.tap(at.x, at.y);
    else {
      await page.mouse.click(at.x, at.y);
      /* The cell under the mouse has an edge of its own. */
      await page.mouse.move(2, 2);
    }
  };
  const mark = async (x: number, y: number) => {
    const [middle, next] = [await cell(x, y), await cell(x + 1, y)];
    /* Wide enough for the arch of a door, and short of the one in the cell before it. */
    return markAt(page, { ...middle, reach: (next.x - middle.x) * 0.5 });
  };
  const reason = page.locator('.map-reason');

  await expect(reason).toBeEmpty();
  await tap('Floor', 7, 7);
  await expect(reason).toHaveText('no doorway');
  await expect(reason).toHaveRole('status');
  await expect.poll(() => mark(7, 7)).toBe('orange');

  /* Well apart: the models of this test are larger than a cell and hide what is marked behind them. */
  await tap('Doorway', 10, 6);
  await expect(reason).toHaveText('Part of it is closed off');
  await expect.poll(() => mark(7, 7)).toBe('orange');
  await expect.poll(() => mark(10, 6)).toBe('green');
  expect(await saved(), 'a refused drawing is saved all the same').toHaveLength(2);
  await expect(reason).toHaveText('Part of it is closed off');

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(reason).toHaveText('no doorway');
  await expect.poll(() => mark(10, 6)).toBe('none');

  await tap('Doorway', 7, 8);
  await expect(reason).toBeEmpty();
  await expect.poll(() => mark(7, 8)).toBe('green');
  await expect.poll(() => mark(7, 7)).toBe('none');
});

/** The game's map with shapes to start from, on its chip of scenes. */
const withStarts = () =>
  JSON.parse(JSON.stringify(cardsOf(['floor'])), (_, value: unknown) =>
    (value as { kind?: string } | null)?.kind === 'scenes'
      ? {
          ...(value as object),
          starts: {
            tiles: { '#': 'floor' },
            fields: { type: 'room' },
            shapes: [{ id: 'temple', label: 'Temple', rows: ['.###.', '.###.', '#####', '#####'] }],
          },
        }
      : value,
  ) as unknown;

test('a new scene starts from a shape, and one Undo clears it (#4459)', async ({ page }, { project }) => {
  const { call } = await openSceneEditor(page, ['floor'], { editorCategories: withStarts() });
  const press = async (name: string) => {
    const button = page.getByRole('button', { name, exact: true });
    if (project.name === 'phone') await button.tap();
    else await button.click();
  };
  await press('New scene');
  await page.getByRole('textbox', { name: 'Scene name' }).fill('Old temple');
  await press('Temple');
  await expect(page.locator('canvas[aria-label="Map"]')).toHaveAttribute('data-view', /./u);
  await press('Undo');
  await press('Redo');
  await press('Save');
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeVisible();
  const { doc } = await call<{ doc: { objects: object } }>('GET', '/editor/scenes/scene-1');
  expect(Object.keys(doc.objects)).toHaveLength(16);
});
