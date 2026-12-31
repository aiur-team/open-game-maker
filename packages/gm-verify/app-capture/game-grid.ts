/** The game's picture as brightness per small square, without what the app draws over it. */
import { errors, type Page } from 'playwright';
import { CELL_PX, type Grid } from '../src/qa/reach';
import { ScreenshotTimeout } from './still';

export const FRAME = '.game-frame iframe';
/* What the app draws over the game moves by itself (a notice leaves, a stick springs back), so it is no answer. */
const APP = '.ogm-glass-toast, [data-action], [data-stick], [data-ogm-stick-zone]';

/**
 * Average brightness per cell. `reader` is a page of its own, so measuring takes no time from the game. A cell under the
 * app's controls is NaN, which no comparison counts as changed. Hiding them with a stylesheet for each picture instead
 * made headless WebKit (WPE) lose the page within minutes in a heavy game, every time; without it, about half the time.
 */
export async function sampleGrid(page: Page, reader: Page, screenshotTimeout: number): Promise<Grid> {
  const covered = await page.evaluate(
    ({ frame, app }) => {
      const game = document.querySelector(frame)?.getBoundingClientRect();
      if (!game) return [];
      /* A shadow reaches past the box by its offset, blur and spread: a notice's soft shadow fades out with it. */
      const reach = (element: Element) =>
        Math.max(
          0,
          ...getComputedStyle(element)
            .boxShadow.split(/,(?![^(]*\))/u)
            .map((shadow) => {
              const [x = 0, y = 0, blur = 0, spread = 0] = (shadow.match(/-?[\d.]+px/gu) ?? []).map(parseFloat);
              return Math.abs(x) + Math.abs(y) + blur + Math.max(0, spread);
            }),
        );
      return [...document.querySelectorAll(app)]
        .map((element) => ({ box: element.getBoundingClientRect(), out: reach(element) }))
        .filter(({ box }) => box.width > 0 && box.height > 0)
        .map(({ box: { left, top, right, bottom }, out }) => ({
          left: left - out - game.left,
          top: top - out - game.top,
          right: right + out - game.left,
          bottom: bottom + out - game.top,
        }));
    },
    { frame: FRAME, app: APP },
  );
  const png = await page
    .locator(FRAME)
    .screenshot({ scale: 'css', timeout: screenshotTimeout })
    .catch((error: unknown) => {
      if (error instanceof errors.TimeoutError)
        throw new ScreenshotTimeout(`screenshot timed out after ${screenshotTimeout / 1000} seconds`);
      throw error;
    });
  return reader.evaluate(
    async ({ image, cellPx, covered }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${image}`)).blob());
      const { width, height } = bitmap;
      const context = new OffscreenCanvas(width, height).getContext('2d') as OffscreenCanvasRenderingContext2D;
      context.drawImage(bitmap, 0, 0);
      const { data } = context.getImageData(0, 0, width, height);
      const columns = Math.ceil(width / cellPx);
      const sums = new Array<number>(columns * Math.ceil(height / cellPx)).fill(0);
      const counts = [...sums];
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const cell = Math.floor(y / cellPx) * columns + Math.floor(x / cellPx);
          const at = (y * width + x) * 4;
          sums[cell]! += 0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]!;
          counts[cell]! += 1;
        }
      const under = (cell: number) => {
        const [left, top] = [(cell % columns) * cellPx, Math.floor(cell / columns) * cellPx];
        return covered.some(
          (box) => left < box.right && left + cellPx > box.left && top < box.bottom && top + cellPx > box.top,
        );
      };
      return sums.map((sum, cell) => (under(cell) ? Number.NaN : sum / counts[cell]!));
    },
    { image: png.toString('base64'), cellPx: CELL_PX, covered },
  );
}
