import { test, expect } from '@playwright/test';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: `import { encodeReportFrame } from './src/saves/report-frame-encoding.ts';
      import { installCanvasWebp } from '../host/src/canvas-webp.ts';
      Object.assign(window, { encodeReportFrame, installCanvasWebp });`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
});

// Safari answers a WebP request with PNG, on the page and in workers. Every report picture was dropped there (#3977).
test('a report picture survives a browser that cannot encode WebP', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const result = await page.evaluate(async () => {
    const png = (type?: string) => (type === 'image/webp' ? 'image/png' : type);
    const { toBlob, toDataURL } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      toBlob.call(this, callback, png(type), quality);
    };
    HTMLCanvasElement.prototype.toDataURL = function (type, quality) {
      return toDataURL.call(this, png(type), quality);
    };
    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (source) =>
      createObjectURL(
        new Blob([
          `const convert = OffscreenCanvas.prototype.convertToBlob;
          OffscreenCanvas.prototype.convertToBlob = function (options) {
            return convert.call(this, options?.type === 'image/webp' ? { type: 'image/png' } : options);
          };
`,
          source as Blob,
        ]),
      );
    const frame = window as unknown as {
      installCanvasWebp(): void;
      encodeReportFrame(b: ImageBitmap, hold: () => () => void): Promise<{ image: string } | undefined>;
    };
    const canvas = document.createElement('canvas');
    canvas.width = 780;
    canvas.height = 1688;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#c02040';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const bitmap = await createImageBitmap(canvas);
    const before = await frame.encodeReportFrame(bitmap, () => () => {});
    frame.installCanvasWebp();
    const after = await frame.encodeReportFrame(bitmap, () => () => {});
    const shown = new Image();
    shown.src = after?.image ?? '';
    await shown.decode();
    const [red] = (context.drawImage(shown, 0, 0), context.getImageData(10, 10, 1, 1).data);
    return {
      before,
      type: after?.image.slice(0, 23),
      jpeg: atob(after?.image.slice(23, 27) ?? '').startsWith('\xff\xd8\xff'),
      width: shown.width,
      height: shown.height,
      red,
    };
  });
  expect(result).toMatchObject({ type: 'data:image/webp;base64,', jpeg: true, width: 780, height: 1688 });
  expect(result.before).toBeUndefined();
  expect(Math.abs(result.red! - 0xc0)).toBeLessThan(6);
});
