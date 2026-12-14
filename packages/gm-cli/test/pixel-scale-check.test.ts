import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { checkPixelScale, fractionalSetScale } from '../src/pixel-scale-check.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
it('flags a pixelated canvas stretched with relative CSS, and accepts a fixed canvas', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pixel-check-'));
  dirs.push(dir);
  const html = join(dir, 'index.html');
  writeFileSync(
    html,
    '<style>canvas#game { width: 100% !important; height: 100%; image-rendering: pixelated; }</style>',
  );
  expect(checkPixelScale(dir)).toHaveLength(1);
  writeFileSync(html, '<style>canvas#game { image-rendering: pixelated; }</style>');
  expect(checkPixelScale(dir)).toEqual([]);
});

it('checks a game declared pixel-art even without CSS rendering hints', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pixel-check-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'gm.lock.json'), JSON.stringify({ family: 'pixel-art' }));
  writeFileSync(join(dir, 'index.html'), '<style>canvas { width: 100vw; }</style>');
  expect(checkPixelScale(dir)).toHaveLength(1);
  writeFileSync(join(dir, 'gm.lock.json'), '{}');
  writeFileSync(join(dir, 'gm.manifest.json'), JSON.stringify({ tags: ['Pixel art'] }));
  expect(checkPixelScale(dir)).toHaveLength(1);
  writeFileSync(
    join(dir, 'index.html'),
    '<style>#game { width: calc(100vw - 1px); }</style><canvas id="game"></canvas>',
  );
  expect(checkPixelScale(dir)).toHaveLength(1);
});

it('flags inline scaling but allows helper-controlled CSS that inline styles can override', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pixel-check-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'index.html'), '<canvas id="game" style="width:100%;image-rendering:pixelated"></canvas>');
  expect(checkPixelScale(dir)).toHaveLength(1);
  writeFileSync(
    join(dir, 'src.ts'),
    "import { fitIntegerPixels } from '@gm/sdk'; const canvas = document.getElementById('game'); const fit = fitIntegerPixels(canvas, { width: 320, height: 180 });",
  );
  expect(checkPixelScale(dir)).toEqual([]);
  writeFileSync(
    join(dir, 'src.ts'),
    "import { fitIntegerPixels } from '@gm/sdk'; const game = { mount() { const fit = fitIntegerPixels(document.querySelector('#game'), { width: 320, height: 180 }); } };",
  );
  expect(checkPixelScale(dir)).toEqual([]);
  writeFileSync(
    join(dir, 'src.ts'),
    "import { fitIntegerPixels } from '@gm/sdk'; function other() { const canvas = document.getElementById('game'); } const game = { mount() { const canvas = document.createElement('canvas'); fitIntegerPixels(canvas, { width: 320, height: 180 }); } };",
  );
  expect(checkPixelScale(dir)).toHaveLength(1);
  writeFileSync(
    join(dir, 'src.ts'),
    "import { fitIntegerPixels } from '@gm/sdk'; const canvas = document.getElementById('game'); const game = { mount() { if (true) { var canvas = document.createElement('canvas'); } fitIntegerPixels(canvas, { width: 320, height: 180 }); } };",
  );
  expect(checkPixelScale(dir)).toHaveLength(1);
  writeFileSync(
    join(dir, 'src.ts'),
    "import { fitIntegerPixels } from '@gm/sdk'; const canvas = document.createElement('canvas') || document.getElementById('game'); fitIntegerPixels(canvas, { width: 320, height: 180 });",
  );
  expect(checkPixelScale(dir)).toHaveLength(1);
  writeFileSync(
    join(dir, 'src.ts'),
    "import { fitIntegerPixels } from '@gm/sdk'; const canvas = document.getElementById('game'); function unused() { fitIntegerPixels(canvas, { width: 320, height: 180 }); }",
  );
  expect(checkPixelScale(dir)).toHaveLength(1);
  writeFileSync(
    join(dir, 'src.ts'),
    "import { fitIntegerPixels } from '@gm/sdk'; const canvas = document.getElementById('game'); const fit = fitIntegerPixels(canvas, { width: 320, height: 180 });",
  );
  writeFileSync(
    join(dir, 'index.html'),
    '<canvas id="game" style="width:100% !important;image-rendering:pixelated"></canvas>',
  );
  expect(checkPixelScale(dir)).toHaveLength(1);
});

it('warns on fractional setScale in a pixel-art game only', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pixel-check-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'scene.ts'), 'hero.setScale(2);\ntree.setScale(0.4);\nrock.setScale(1, 1.5);\n');
  expect(fractionalSetScale(dir)).toEqual([]);
  writeFileSync(join(dir, 'gm.lock.json'), JSON.stringify({ family: 'pixel-art' }));
  const [warning] = fractionalSetScale(dir);
  expect(warning).toContain('2 fractional setScale');
  expect(warning).toContain('src/scene.ts:2 setScale(0.4)');
  expect(warning).toContain('src/scene.ts:3 setScale(1, 1.5)');
});
