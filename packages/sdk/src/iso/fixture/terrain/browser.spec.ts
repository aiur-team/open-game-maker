import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';

import type { TerrainSpec } from '../../index.js';
import type { TerrainSceneConfig } from './scene.js';

const here = fileURLToPath(new URL('.', import.meta.url));
/* Software rendering, as in CI, takes most of this. */
test.setTimeout(240_000);
const BACKGROUND = [0x10, 0x10, 0x14];
const TERRAINS: TerrainSpec[] = ['dirt', 'dry-grass', 'grass', 'dark-grass', 'cobble', 'paving'].map((id) => ({
  id,
  sheet: `t3:test/terrain-${id}`,
}));

let bundle: string | undefined;
async function open(page: Page, config: TerrainSceneConfig) {
  bundle ??= (
    await build({
      entryPoints: [`${here}/scene.ts`],
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      target: 'es2022',
    })
  ).outputFiles[0]!.text;
  await page.setContent(
    `<!doctype html><body style="margin:0;background:#101014">` +
      `<script>window.terrainConfig=${JSON.stringify(config)};${bundle}</script></body>`,
  );
  await page.waitForFunction(() => 'terrainReady' in window, undefined, { timeout: 60_000 });
}

/** Counts canvas pixels inside the map's cells (1 px in from every border) that still show the background. */
async function holes(page: Page, width: number, height: number) {
  return page.locator('canvas').evaluate(
    (source, [width, height, bg]) => {
      const canvas = source as HTMLCanvasElement;
      const copy = document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      const context = copy.getContext('2d')!;
      context.drawImage(canvas, 0, 0);
      const data = context.getImageData(0, 0, copy.width, copy.height).data;
      const view = (window as unknown as { terrain: { view: { x: number; y: number } } }).terrain.view;
      let count = 0;
      let inside = 0;
      for (let py = 0; py < copy.height; py++) {
        for (let px = 0; px < copy.width; px++) {
          const wx = px + 0.5 + view.x - (height as number) * 64;
          const wy = py + 0.5 + view.y - 32;
          const u = wx / 128 + wy / 64;
          const v = wy / 64 - wx / 128;
          if (u < 0.05 || v < 0.05 || u > (width as number) - 0.05 || v > (height as number) - 0.05) continue;
          inside++;
          const i = (py * copy.width + px) * 4;
          const b = bg as number[];
          if (data[i] === b[0] && data[i + 1] === b[1] && data[i + 2] === b[2]) count++;
        }
      }
      return { count, inside };
    },
    [width, height, BACKGROUND] as const,
  );
}

/** RGB at many world points from one canvas copy. */
async function pixelsAt(page: Page, points: [number, number][]) {
  return page.locator('canvas').evaluate((source, points) => {
    const canvas = source as HTMLCanvasElement;
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    const context = copy.getContext('2d')!;
    context.drawImage(canvas, 0, 0);
    const view = (window as unknown as { terrain: { view: { x: number; y: number } } }).terrain.view;
    return points.map(([x, y]) =>
      Array.from(context.getImageData(Math.round(x - view.x), Math.round(y - view.y), 1, 1).data.slice(0, 3)),
    );
  }, points);
}

const RGB = [
  [0x8a, 0x5a, 0x2b],
  [0xc8, 0xb0, 0x40],
  [0x40, 0xa0, 0x40],
  [0x1c, 0x5c, 0x24],
  [0x90, 0x90, 0x90],
  [0xd0, 0xd0, 0xd0],
];

async function pixelAt(page: Page, x: number, y: number) {
  return page.locator('canvas').evaluate(
    (source, [x, y]) => {
      const canvas = source as HTMLCanvasElement;
      const copy = document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      const context = copy.getContext('2d')!;
      context.drawImage(canvas, 0, 0);
      const view = (window as unknown as { terrain: { view: { x: number; y: number } } }).terrain.view;
      return Array.from(context.getImageData(Math.round(x! - view.x), Math.round(y! - view.y), 1, 1).data);
    },
    [x, y],
  );
}

const nextFrame = (page: Page) =>
  page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

/** A 6x6 mix with all six terrains, three meeting at several corners. */
const MIXED = [
  0, 0, 2, 2, 3, 3, 0, 1, 2, 5, 3, 3, 1, 1, 5, 5, 4, 2, 1, 2, 5, 4, 4, 2, 0, 2, 2, 2, 4, 0, 0, 0, 3, 2, 0, 0,
];

for (const canvas of [false, true]) {
  const renderer = canvas ? 'Canvas' : 'WebGL';
  test(`${renderer}: transitions cover every map pixel and the brush repaints live, with undo`, async ({ page }) => {
    await open(page, {
      width: 6,
      height: 6,
      cells: MIXED,
      terrains: TERRAINS,
      seed: 3,
      canvas,
      view: [900, 520],
    });
    const found = await holes(page, 6, 6);
    expect(found.inside).toBeGreaterThan(100_000);
    expect(found.count).toBe(0);

    // Each quarter of a cell, just off its centre, shows the cell's own terrain: the pieces sit in the right
    // quarter and face the right way (a swapped or mirrored quarter shows a neighbour's terrain there).
    const points: [number, number][] = [];
    const expected: number[][] = [];
    for (let y = 0; y < 6; y++) {
      for (let x = 0; x < 6; x++) {
        const cx = 6 * 64 + (x - y) * 64;
        const cy = 64 + (x + y) * 32;
        for (const [dx, dy] of [
          [0, -7],
          [14, 0],
          [-14, 0],
          [0, 7],
        ] as const) {
          points.push([cx + dx, cy + dy]);
          expected.push(RGB[MIXED[y * 6 + x]!]!);
        }
      }
    }
    expect(await pixelsAt(page, points)).toEqual(expected);

    // Cell (1,1) is dry grass; its centre sits at world (6*64 + 0, 64 + 2*32).
    const centre: [number, number] = [6 * 64, 64 + 64];
    const before = await pixelAt(page, ...centre);
    expect(before.slice(0, 3)).toEqual([0xc8, 0xb0, 0x40]);
    await page.evaluate(() =>
      (window as unknown as { terrain: { paint(x: number, y: number, t: number): void } }).terrain.paint(1, 1, 5),
    );
    await nextFrame(page);
    expect((await pixelAt(page, ...centre)).slice(0, 3)).toEqual([0xd0, 0xd0, 0xd0]);
    expect((await holes(page, 6, 6)).count).toBe(0);
    await page.evaluate(() => (window as unknown as { terrain: { undo(): void } }).terrain.undo());
    await nextFrame(page);
    expect(await pixelAt(page, ...centre)).toEqual(before);
    await page.locator('canvas').screenshot({ path: test.info().outputPath('terrain.png') });
  });
}
