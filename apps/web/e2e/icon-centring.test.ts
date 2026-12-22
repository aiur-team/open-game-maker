// @vitest-environment node
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { launchArgs } from './support/gpu';

/* Kevin, 2026-12-08 (#2190): "Make sure eye icons (and all icons) in circle buttons are always centered". */
const TOLERANCE_PX = 1;

/* Strips each button to its drawing, in black on white, without moving anything. */
/* The body overflows the 840 px viewport sideways: Chromium leaves a full-page shot blank past 8192 device px. */
const PLAIN = `
body { margin: 0; background: #fff !important; width: 1680px; display: flex; flex-wrap: wrap; }
#root { display: contents; }
.cell { position: relative !important; inset: auto !important; display: block !important; width: 84px !important;
  height: 84px !important; min-height: 0 !important; padding: 0 !important; margin: 0 !important; transform: translate(0);
  background: none !important; animation: none !important; translate: none !important; overflow: hidden; }
.cell.host { height: 180px !important; width: 180px !important; }
.cell.tall { height: 180px !important; }
[data-probe] { background: #fff !important; color: #000 !important; border-color: transparent !important;
  box-shadow: none !important; text-shadow: none !important; filter: none !important; backdrop-filter: none !important;
  opacity: 1 !important; animation: none !important; transition: none !important; outline: 0 !important; }
[data-probe]::before, [data-probe]::after, .menu-circle-ring, .cell.host > :not(button):not([data-dpad]) {
  display: none !important; }
`;

let browser: Awaited<ReturnType<typeof chromium.launch>>;
let script: string;
let styles: string;

beforeAll(async () => {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('./support/icon-centring-page.tsx', import.meta.url))],
    bundle: true,
    write: false,
    outdir: 'out',
    format: 'iife',
    jsx: 'automatic',
    loader: { '.woff2': 'empty', '.png': 'empty', '.webp': 'empty' },
    define: { 'process.env.NODE_ENV': '"production"' },
    external: ['/proto/*', '/fonts/*', '/assets/*', '/ui/*'],
    logLevel: 'silent',
  });
  script = bundle.outputFiles.find((file) => file.path.endsWith('.js'))!.text;
  styles = bundle.outputFiles.find((file) => file.path.endsWith('.css'))!.text;
  browser = await chromium.launch({ args: launchArgs() });
}, 60_000);

afterAll(() => browser?.close());

it.each([1, 2])(
  'centres every icon in every circle button at %ix',
  async (scale) => {
    const page = await browser.newPage({ viewport: { width: 840, height: 900 }, deviceScaleFactor: scale });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setContent('<!doctype html><meta charset="utf-8"><div id="root"></div>');
    await page.addStyleTag({ content: styles + PLAIN });
    await page.addScriptTag({ content: script });
    expect(errors).toEqual([]);
    const boxes = await page.evaluate(() => {
      const roots = [document, document.querySelector('aiur-composer')!.shadowRoot!];
      return roots.flatMap((root) =>
        [...root.querySelectorAll<HTMLElement>('[data-probe]')].map((element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return { probe: element.dataset.probe!, x, y: y + window.scrollY, width, height };
        }),
      );
    });
    expect((await page.evaluate(() => document.documentElement.scrollHeight)) * scale).toBeLessThanOrEqual(8192);
    const shot = await page.screenshot({ fullPage: true });
    await page.close();
    const { data, info } = await sharp(shot).greyscale().raw().toBuffer({ resolveWithObject: true });

    const offCentre = boxes.flatMap(({ probe, x, y, width, height }) => {
      /* Two pixels in from the edge, so a focus or border antialias never counts as drawing. */
      let left = Infinity;
      let top = Infinity;
      let right = -Infinity;
      let bottom = -Infinity;
      for (let row = Math.ceil((y + 2) * scale); row < Math.floor((y + height - 2) * scale); row++)
        for (let column = Math.ceil((x + 2) * scale); column < Math.floor((x + width - 2) * scale); column++) {
          if (data[(row * info.width + column) * info.channels]! > 235) continue;
          left = Math.min(left, column);
          right = Math.max(right, column + 1);
          top = Math.min(top, row);
          bottom = Math.max(bottom, row + 1);
        }
      if (right < 0) return [`${probe}: nothing drawn`];
      const dx = (left + right) / 2 / scale - (x + width / 2);
      const dy = (top + bottom) / 2 / scale - (y + height / 2);
      return Math.max(Math.abs(dx), Math.abs(dy)) > TOLERANCE_PX
        ? [`${probe}: ${dx.toFixed(1)}, ${dy.toFixed(1)} px`]
        : [];
    });

    expect(boxes.length).toBeGreaterThan(250);
    expect(offCentre).toEqual([]);
  },
  60_000,
);
