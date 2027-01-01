import { expect, test, type Page } from '@playwright/test';

import { cleanupSceneRoots } from '../../../services/api/test/scenes-fixture';
import { card } from './support/editor-arena';
import { openNewScene } from './support/scene-editor';

/* What the map says about a drawing (#4458), with a real SDK game that looks at it (fixtures/scene-game.ts). */
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupSceneRoots);

type Hue = 'orange' | 'green' | 'none';
/** What colour a cell is marked with, on its left corner: no piece of this game reaches there. */
const markAt = (page: Page, at: { x: number; y: number }) =>
  page.locator('canvas[aria-label="Map"]').evaluate((canvas: HTMLCanvasElement, { x, y }): Hue => {
    const box = canvas.getBoundingClientRect();
    const ratio = canvas.width / box.width;
    const size = Math.round(6 * ratio);
    const left = Math.round((x - box.x) * ratio - size / 2);
    const top = Math.round((y - box.y) * ratio - size / 2);
    const { data } = canvas.getContext('2d')!.getImageData(left, top, size, size);
    const has = (hit: (r: number, g: number, b: number) => boolean) => {
      for (let at = 0; at < data.length; at += 4)
        if (data[at + 3]! > 200 && hit(data[at]!, data[at + 1]!, data[at + 2]!)) return true;
      return false;
    };
    if (has((r, g, b) => r > 220 && g > 110 && g < 180 && b < 90)) return 'orange';
    return has((r, g, b) => r < 180 && g > 190 && b < 110) ? 'green' : 'none';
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
  /** The corner of a cell's mark that is left on the page. */
  const mark = async (x: number, y: number) => {
    const [middle, next] = [await cell(x, y), await cell(x + 1, y)];
    return markAt(page, { x: middle.x - (next.x - middle.x) * 0.94, y: middle.y });
  };
  const reason = page.locator('.map-reason');

  await expect(reason).toBeEmpty();
  await tap('Floor', 7, 7);
  await expect(reason).toHaveText('no doorway');
  await expect(reason).toHaveRole('status');
  await expect.poll(() => mark(7, 7)).toBe('orange');

  await tap('Doorway', 7, 8);
  await expect(reason).toBeEmpty();
  await expect.poll(() => mark(7, 8)).toBe('green');
  await expect.poll(() => mark(7, 7)).toBe('none');

  await tap('Floor', 9, 7);
  await expect(reason).toHaveText('Part of it is closed off');
  await expect.poll(() => mark(9, 7)).toBe('orange');
  expect(await saved(), 'a refused drawing is saved all the same').toHaveLength(3);
  await expect(reason).toHaveText('Part of it is closed off');

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(reason).toBeEmpty();
  await expect.poll(() => mark(9, 7)).toBe('none');
});
