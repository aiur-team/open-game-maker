import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';

import type { cropAround } from '../src/features/chat-bar/point-capture';

async function installCapture(page: Page) {
  const { outputFiles } = await build({
    stdin: {
      contents: "export { cropAround } from './src/features/chat-bar/point-capture';",
      resolveDir: fileURLToPath(new URL('..', import.meta.url)),
    },
    bundle: true,
    format: 'iife',
    globalName: 'pointCapture',
    write: false,
  });
  await page.addScriptTag({ content: outputFiles[0]!.text });
}

// The WebP encoder may shift an individual channel slightly.
const expectPixel = (pixel: number[], color: number[]) =>
  expect(pixel.every((channel, index) => Math.abs(channel - color[index]!) < 12)).toBe(true);

test('captures the selected area after document and nested scrolling', async ({ page }) => {
  await page.setContent(`
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
      html, body { margin: 0; background: #000; --point-probe-red: #f00; --point-probe-purple: #c000ff; }
      main { padding: 1000px 0 900px; width: 250px; }
      #scroller { width: 130px; height: 150px; overflow: auto; background: #0f0; margin-left: 65px; }
      #selection { width: 50px; height: 25px; margin: 250px 0 40px 125px; background: var(--point-probe-red); position: relative; }
      #selection::before { content: ''; position: absolute; left: 4px; top: 4px; width: 12px; height: 10px; background: var(--point-probe-purple); }
      #fixed { position: fixed; left: 134px; top: 165px; width: 10px; height: 55px; background: #ffa500; }
      #overlay { position: fixed; inset: 0; background: #00f; }
    </style>
    <main><div id="scroller"><div id="selection"></div></div></main>
    <div id="fixed"></div>
    <div id="overlay"></div>
  `);
  await installCapture(page);

  const result = await page.evaluate(async () => {
    const { pointCapture } = window as Window & { pointCapture?: { cropAround: typeof cropAround } };
    const scroller = document.getElementById('scroller')!;
    const selected = document.getElementById('selection')!;
    window.scrollTo(0, 900);
    scroller.scrollTop = 240;
    scroller.scrollLeft = 80;
    // Record the CPU-readback hint on the actual canvas used by capture.
    const getContext = HTMLCanvasElement.prototype.getContext;
    let cpuReadback = false;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      type: string,
      options?: CanvasRenderingContext2DSettings,
    ) {
      if (type === '2d' && options?.willReadFrequently) cpuReadback = true;
      return Reflect.apply(getContext, this, [type, options]);
    } as typeof getContext;
    let blob;
    try {
      blob = await pointCapture?.cropAround(selected, document.getElementById('overlay'), new AbortController().signal);
    } finally {
      HTMLCanvasElement.prototype.getContext = getContext;
    }
    if (!blob) throw new Error('No crop captured');

    const url = URL.createObjectURL(blob);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const pixel = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data];
      const scale = Math.min(devicePixelRatio, 2);
      const scroll = [scrollY, scroller.scrollLeft, scroller.scrollTop];
      // The scan marks nested offsets as it clones. Scroll during that work to ensure a stale crop is discarded.
      const scrollDuringCapture = new MutationObserver(() => {
        scrollDuringCapture.disconnect();
        scroller.scrollTop = 0;
      });
      scrollDuringCapture.observe(scroller, { attributes: true, attributeFilter: ['data-ogm-point-scroll'] });
      const stale = await pointCapture?.cropAround(selected, null, new AbortController().signal);
      scrollDuringCapture.disconnect();
      selected.remove();
      const removed = await pointCapture?.cropAround(selected, null, new AbortController().signal);
      return {
        scroll,
        width: canvas.width / scale,
        height: canvas.height / scale,
        selected: pixel(49 * scale, 36 * scale),
        pseudo: pixel(33 * scale, 33 * scale),
        cpuReadback,
        backdrop: pixel(7 * scale, 36 * scale),
        fixed: pixel(18 * scale, 36 * scale),
        marked: scroller.hasAttribute('data-ogm-point-scroll'),
        stale: Boolean(stale),
        removed: Boolean(removed),
      };
    } finally {
      URL.revokeObjectURL(url);
    }
  });
  expect(result).toMatchObject({
    scroll: [900, 45, 165],
    width: 98,
    height: 73,
    marked: false,
    stale: false,
    removed: false,
    cpuReadback: true,
  });
  expectPixel(result.selected, [255, 0, 0, 255]);
  expectPixel(result.pseudo, [192, 0, 255, 255]);
  expectPixel(result.backdrop, [0, 255, 0, 255]);
  expectPixel(result.fixed, [255, 165, 0, 255]);
});
