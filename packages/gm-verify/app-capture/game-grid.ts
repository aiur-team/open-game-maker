/** The game's picture as brightness per small square, without what the app draws over it. */
import { errors, type Page } from 'playwright';
import { CELL_PX, type Grid } from '../src/qa/reach';
import { ScreenshotTimeout } from './still';

export const FRAME = '.game-frame iframe';
/* What the app draws over the game moves by itself (a notice leaves, a stick springs back), so it is no answer. */
const HIDE_APP = '.ogm-glass-toast, [data-action], [data-stick], [data-ogm-stick-zone] { opacity: 0 !important; }';

/** Average brightness per cell. `reader` is a page of its own, so measuring takes no time from the game. */
export async function sampleGrid(page: Page, reader: Page, screenshotTimeout: number): Promise<Grid> {
  const png = await page
    .locator(FRAME)
    .screenshot({ scale: 'css', timeout: screenshotTimeout, style: HIDE_APP })
    .catch((error: unknown) => {
      if (error instanceof errors.TimeoutError)
        throw new ScreenshotTimeout(`screenshot timed out after ${screenshotTimeout / 1000} seconds`);
      throw error;
    });
  return reader.evaluate(
    async ({ image, cellPx }) => {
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
      return sums.map((sum, cell) => sum / counts[cell]!);
    },
    { image: png.toString('base64'), cellPx: CELL_PX },
  );
}
