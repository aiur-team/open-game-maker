import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: `import { snapshotReportFrame } from './src/saves/thumbnail.ts';
      import { createReportPicture, onPageFrame } from './src/saves/report-frame-now.ts';
      Object.assign(window, { snapshotReportFrame, createReportPicture, onPageFrame });`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
});

type Sdk = {
  snapshotReportFrame(): Promise<ImageBitmap | undefined>;
  onPageFrame(callback: () => void): () => void;
  createReportPicture(
    onFrame: Sdk['onPageFrame'],
    snapshot: Sdk['snapshotReportFrame'],
  ): { take(): Promise<{ image: ImageBitmap } | undefined>; release(): void };
};

const WIDTH = 320;
const HEIGHT = 180;

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
}

/**
 * Lays page content over a red canvas, takes the report's picture and compares it with what the browser really shows.
 * `leaks` counts the pixels where the page covers the canvas while the picture still shows the canvas.
 */
async function capture(page: Page, html: string, canvasStyle = '') {
  await open(page);
  await page.evaluate(
    ({ html, canvasStyle, width, height }) => {
      document.body.style.margin = '0';
      document.body.innerHTML = `<canvas width="${width}" height="${height}" style="display:block;${canvasStyle}"></canvas>${html}`;
      const context = document.querySelector('canvas')!.getContext('2d')!;
      context.fillStyle = 'rgb(255, 0, 0)';
      context.fillRect(0, 0, width, height);
    },
    { html, canvasStyle, width: WIDTH, height: HEIGHT },
  );
  const shown = (await page.screenshot()).toString('base64');
  return page.evaluate(
    async ({ shown, width, height }) => {
      const picture = await (window as unknown as Sdk).snapshotReportFrame();
      if (!picture) return undefined;
      const pixels = (source: CanvasImageSource) => {
        const canvas = document.createElement('canvas');
        [canvas.width, canvas.height] = [width, height];
        const context = canvas.getContext('2d')!;
        context.drawImage(source, 0, 0);
        return context.getImageData(0, 0, width, height).data;
      };
      const screen = new Image();
      screen.src = `data:image/png;base64,${shown}`;
      await screen.decode();
      const [real, taken] = [pixels(screen), pixels(picture)];
      const result = { size: [picture.width, picture.height], covered: 0, leaks: 0, visible: 0, foreign: 0 };
      for (let at = 0; at < real.length; at += 4) {
        /* The picture holds the canvas's red or a mask's black, and no colour of the page. */
        const visible = taken[at]! > 5;
        if (visible) result.visible += 1;
        if (taken[at + 1]! > 5 || taken[at + 2]! > 5) result.foreign += 1;
        if (real[at]! > 252 && real[at + 1]! < 3 && real[at + 2]! < 3) continue;
        result.covered += 1;
        if (visible) result.leaks += 1;
      }
      return result;
    },
    { shown, width: WIDTH, height: HEIGHT },
  );
}

const BUTTON = 'position:absolute;left:130px;top:70px;width:60px;height:30px;background:#0f0;color:#fff;';
const total = WIDTH * HEIGHT;

for (const { name, html } of [
  {
    name: 'colour-only filters',
    html: `<button style="${BUTTON}filter:brightness(1.3) saturate(1.4) contrast(1.1) grayscale(.2) hue-rotate(20deg) invert(.1) opacity(.9) sepia(.1)">Play</button>`,
  },
  {
    name: 'a drop shadow',
    html: `<button style="${BUTTON}filter:drop-shadow(12px -8px 6px #00f)">Play</button>`,
  },
  { name: 'a blur', html: `<button style="${BUTTON}filter:blur(8px)">Play</button>` },
  {
    name: 'several filters on one element',
    html: `<button style="${BUTTON}filter:drop-shadow(0 0 5px color(srgb 0 0 1 / .8)) brightness(1.2) drop-shadow(0 25px 0 rgb(0 0 255))">Play</button>`,
  },
  {
    name: 'filters on ancestors, also around an unpainted and a hidden one',
    html: `<div style="position:absolute;inset:0;filter:drop-shadow(30px 0 0 #00f)"><div style="position:absolute;inset:0;visibility:hidden;filter:drop-shadow(0 30px 0 #0ff)">
      <button style="${BUTTON}visibility:visible;filter:blur(2px)">Play</button></div></div>`,
  },
  {
    name: 'a shadow that a transform enlarges',
    html: `<button style="${BUTTON}width:20px;height:10px;transform:scale(3);filter:drop-shadow(12px 0 0 #00f)">.</button>`,
  },
  {
    name: 'text without a box of its own',
    html: `<div style="position:absolute;left:130px;top:70px;font:20px sans-serif;color:#fff;filter:drop-shadow(0 40px 0 #fff)">Secret</div>`,
  },
  {
    name: 'a badge in the flow of its row',
    html: `<style>.badge::before { content: "P1"; width: 30px; height: 20px; background: #0f0; color: #fff; box-shadow: 4px 4px 0 #00f }</style>
      <div class="badge" style="position:absolute;left:130px;top:70px;display:flex"><i style="width:20px;height:20px;background:#00f"></i></div>`,
  },
  {
    name: 'a badge that overflows its owner',
    html: `<style>.badge::after { content: "P1"; display: block; width: 90px; height: 20px; background: #0f0 }</style>
      <div class="badge" style="position:absolute;left:130px;top:70px;width:20px;height:10px"><div style="height:30px"></div></div>`,
  },
  {
    name: 'the round frame around a board',
    html: `<div style="position:absolute;left:60px;top:40px;width:180px;height:100px;box-sizing:border-box;border:4px solid #0f0;border-radius:24px;box-shadow:0 0 10px #00f"></div>`,
  },
  {
    name: 'a box with a shadow on its inside',
    html: `<div style="position:absolute;left:130px;top:70px;width:60px;height:30px;border:2px solid #0f0;box-shadow:inset 0 0 20px 10px #00f"></div>`,
  },
  {
    name: 'a canvas that a transform moved',
    html: `<div style="position:absolute;left:100px;top:60px;transform:translate(30px,10px) rotate(20deg)"><canvas id="moved" width="60" height="30" style="display:block;background:#00f"></canvas></div>`,
  },
  {
    name: 'a glow around a pseudo-element',
    html: `<style>.glow::after { content: ""; position: absolute; inset: 0; background: #0f0; filter: drop-shadow(0 6px 0 #00f) }</style>
      <div class="glow" style="position:absolute;left:130px;top:70px;width:20px;height:10px;filter:drop-shadow(5px 0 0 #00f)"></div>`,
  },
]) {
  test(`masks all that ${name} paint and keeps the canvas beside it`, async ({ page }) => {
    const result = await capture(page, html);
    expect(result).toBeDefined();
    expect(result!.size).toEqual([WIDTH, HEIGHT]);
    expect(result!.covered).toBeGreaterThan(200);
    expect(result!.leaks).toBe(0);
    expect(result!.foreign).toBe(0);
    expect(result!.visible).toBeGreaterThan(total / 4);
  });
}

test('shows the board inside its frame', async ({ page }) => {
  const frame = 'position:absolute;inset:10px;border:4px solid #0f0;border-radius:12px;box-shadow:0 0 6px #00f';
  const result = await capture(page, `<div style="${frame}"></div>`);
  expect(result!.leaks).toBe(0);
  expect(result!.visible).toBeGreaterThan(total * 0.6);
});

test('takes a canvas that keeps its proportions in a box of the same ones, and declines another box', async ({
  page,
}) => {
  const same = await capture(page, '', 'object-fit:contain;width:160px;height:90px');
  expect(same!.visible).toBeGreaterThan(0);
  expect(await capture(page, '', 'object-fit:contain;width:160px;height:160px')).toBeUndefined();
});

test('takes a canvas that is only shifted and resized, and declines one that is turned', async ({ page }) => {
  const resized = await capture(
    page,
    `<button style="${BUTTON}">Play</button>`,
    'transform-origin:0 0;transform:scale(.5)',
  );
  expect(resized!.size).toEqual([WIDTH / 2, HEIGHT / 2]);
  expect(resized!.leaks).toBe(0);
  expect(resized!.visible).toBeGreaterThan((WIDTH * HEIGHT) / 8);
  for (const turned of ['transform:rotate(5deg)', 'transform:scaleX(-1)', 'rotate:5deg'])
    expect(await capture(page, '', turned)).toBeUndefined();
});

test('keeps the order of canvases that have their own z-index in a container without one', async ({ page }) => {
  const over =
    '<canvas width="80" height="60" style="position:fixed;z-index:4;left:20px;top:20px;background:#00f"></canvas>';
  const result = await capture(page, `<div style="position:absolute">${over}</div>`);
  /* Its blue is a canvas of the game, so the picture shows it above the red one. */
  expect(result!.foreign).toBe(80 * 60);
  expect(result!.visible).toBe(total - 80 * 60);
});

test('masks no more under a colour-only filter than without it', async ({ page }) => {
  const plain = await capture(page, `<button style="${BUTTON}">Play</button>`);
  const filtered = await capture(page, `<button style="${BUTTON}filter:brightness(1.3)">Play</button>`);
  expect(filtered!.visible).toBe(plain!.visible);
});

for (const { name, html, canvasStyle } of [
  {
    name: 'a url() filter',
    html: `<svg width="0" height="0" style="overflow:hidden"><filter id="f"><feOffset dx="50" /></filter></svg>
      <button style="${BUTTON}filter:url(#f)">Play</button>`,
  },
  {
    name: 'a url() filter next to a known one on a hidden ancestor',
    html: `<div style="visibility:hidden;filter:brightness(1.2) url('#f)')"><button style="${BUTTON}visibility:visible">Play</button></div>`,
  },
  { name: 'a filter on the canvas itself', html: '', canvasStyle: 'filter:brightness(0)' },
]) {
  test(`declines the picture for ${name}`, async ({ page }) => {
    expect(await capture(page, html, canvasStyle)).toBeUndefined();
  });
}

/* A game with its own engine draws in the page's frames, and the SDK is not told (#4637). */
for (const { name, alpha, whilePaused, order, taken } of [
  { name: 'an engine that draws', alpha: true, whilePaused: true, order: 'before', taken: true },
  { name: 'an engine that asks for its frame late', alpha: true, whilePaused: true, order: 'after', taken: true },
  { name: 'an engine that stopped drawing', alpha: true, whilePaused: false, order: 'before', taken: false },
  { name: 'one that stopped, on an opaque canvas', alpha: false, whilePaused: false, order: 'before', taken: false },
]) {
  test(`${taken ? 'takes a drawn' : 'never sends a blank'} WebGL frame of ${name}`, async ({ page }) => {
    await open(page);
    const pixel = await page.evaluate(
      async ({ alpha, whilePaused, order }) => {
        document.body.innerHTML = '<canvas width="64" height="64"></canvas>';
        const gl = document.querySelector('canvas')!.getContext('webgl', { alpha, preserveDrawingBuffer: false })!;
        const draw = () => {
          gl.clearColor(0, 1, 0, 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
        };
        const frame = () => new Promise(requestAnimationFrame);
        for (let i = 0; i < 3; i++) {
          await frame();
          draw();
        }
        await frame();
        await frame();
        const loop = () => {
          draw();
          /* A task of its own asks for the next frame, after the picture has asked for its own. */
          if (order === 'after') setTimeout(() => requestAnimationFrame(loop));
          else requestAnimationFrame(loop);
        };
        if (whilePaused && order === 'before') requestAnimationFrame(loop);
        const sdk = window as unknown as Sdk;
        const picture = sdk.createReportPicture(sdk.onPageFrame, sdk.snapshotReportFrame);
        const pending = picture.take();
        if (whilePaused && order === 'after') requestAnimationFrame(loop);
        const taken = await pending;
        if (!taken) return undefined;
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d')!;
        context.drawImage(taken.image, 0, 0);
        picture.release();
        return Array.from(context.getImageData(5, 5, 1, 1).data);
      },
      { alpha, whilePaused, order },
    );
    expect(pixel).toEqual(taken ? [0, 255, 0, 255] : undefined);
  });
}
