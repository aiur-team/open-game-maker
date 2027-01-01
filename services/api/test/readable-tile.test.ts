import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import sharp from 'sharp';
import { expect, it, onTestFinished } from 'vitest';

import { optimizedThumbnail } from '../src/catalog/thumbnail-cache.js';

/** A tile of a picture with one block of this colour on nothing. */
async function tile(block: number, background: string) {
  const root = mkdtempSync(join(tmpdir(), 'readable-tile-'));
  onTestFinished(() => rmSync(root, { recursive: true }));
  const input = await sharp({ create: { width: 200, height: 200, channels: 4, background: '#00000000' } })
    .composite([{ input: { create: { width: block, height: block, channels: 4, background } } }])
    .png()
    .toBuffer();
  const { bytes } = await optimizedThumbnail(root, input, { pixel: true });
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, corner: [...data.subarray(0, 4)] };
}

it('cuts small art out of an empty picture', async () => {
  expect((await tile(40, '#d04030')).width).toBeLessThan(60);
  expect((await tile(180, '#d04030')).width).toBe(200);
});

it('puts only dark art on a light ground', async () => {
  const [red, , , alpha] = (await tile(180, '#101018')).corner;
  expect(alpha).toBe(255);
  expect(red).toBeGreaterThan(200);
  expect((await tile(180, '#d04030')).corner[3]).toBe(0);
});
