import { test, expect } from '@playwright/test';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: `import { snapshotReportFrame } from './src/saves/thumbnail.ts';
      Object.assign(window, { snapshotReportFrame });`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  ...{ bundle: true, write: false, format: 'iife', platform: 'browser' },
});

// A place a person tapped is kept as a part of the frame, so the editor's picture has the frame's shape (#4444).
test('a whole picture has the shape of the frame, with the game where it is in it', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 200 });
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const sizes = await page.evaluate(async () => {
    document.body.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 100;
    Object.assign(canvas.style, { position: 'fixed', left: '200px', top: '50px' });
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 50, 100);
    ctx.fillStyle = 'blue';
    ctx.fillRect(50, 0, 50, 100);
    document.body.append(canvas);
    const sdk = window as unknown as { snapshotReportFrame(whole?: boolean): Promise<ImageBitmap | undefined> };
    const [cut, whole] = [await sdk.snapshotReportFrame(), await sdk.snapshotReportFrame(true)];
    const out = document.createElement('canvas').getContext('2d')!;
    out.canvas.width = 400;
    out.canvas.height = 200;
    out.drawImage(whole!, 0, 0, 400, 200);
    const at = (x: number) => Array.from(out.getImageData(x, 100, 1, 1).data.slice(0, 3));
    return { cut: cut!.width / cut!.height, whole: whole!.width / whole!.height, red: at(225), blue: at(275) };
  });
  expect(sizes).toEqual({ cut: 1, whole: 2, red: [255, 0, 0], blue: [0, 0, 255] });
});
