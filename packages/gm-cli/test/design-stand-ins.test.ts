import { join } from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { scaffold } from '../src/design/scaffold.js';
import { cutStandIns } from '../src/design/stand-ins.js';
import { tempDir } from './helpers.js';

const image = (name: string, x: number, y: number, width: number, height: number) => ({
  name,
  kind: 'image' as const,
  x,
  y,
  width,
  height,
  color: '#000000',
  assetDescription: name,
});

/** Artwork the scaffold cannot draw must still be comparable with the image, without hiding the measured layout. */
it('cuts exact crops for icons and only a coarse colour field for scene-sized art', async () => {
  const dir = tempDir('gm-design-stand-ins-');
  const source = join(dir, 'screen.png');
  // A 96x96 checkerboard of 4px squares: an exact crop keeps it, a coarse colour field cannot.
  const pixels = Buffer.alloc(96 * 96 * 3);
  for (let y = 0; y < 96; y++)
    for (let x = 0; x < 96; x++)
      if ((Math.floor(x / 4) + Math.floor(y / 4)) % 2) pixels.fill(255, (y * 96 + x) * 3, (y * 96 + x) * 3 + 3);
  await sharp(pixels, { raw: { width: 96, height: 96, channels: 3 } })
    .png()
    .toFile(source);
  const panel = { name: 'panel', kind: 'panel' as const, x: 0, y: 0, width: 8, height: 8, color: '#123456' };
  const parts = await cutStandIns(
    source,
    [panel, image('icon', 4, 8, 8, 8), image('frame', 0, 0, 96, 96)],
    96,
    96,
    dir,
  );
  expect(parts[0]).toEqual(panel);
  expect(parts.slice(1).map((p) => p.standIn)).toEqual(['stand-ins/icon.png', 'stand-ins/frame.png']);
  const icon = await sharp(join(dir, 'stand-ins/icon.png')).raw().toBuffer({ resolveWithObject: true });
  expect(icon.info).toMatchObject({ width: 8, height: 8 });
  expect([...icon.data.subarray(0, 3)]).toEqual([255, 255, 255]);
  expect([...icon.data.subarray(4 * 3 * 1, 4 * 3 + 3)]).toEqual([0, 0, 0]);
  const frame = await sharp(join(dir, 'stand-ins/frame.png')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  expect(frame.info).toMatchObject({ width: 96, height: 96 });
  const values = [...frame.data];
  expect(Math.max(...values) - Math.min(...values)).toBeLessThan(64);

  const html = scaffold(96, 96, parts);
  expect(html).toContain('data-stand-in="stand-ins/icon.png"');
  expect(html).toContain('background:url(stand-ins/icon.png) 0 0/100% 100% no-repeat #000000');

  // The frame is listed last but covers the whole screen: it must paint first, under the icon.
  expect(html.indexOf('data-part="frame"')).toBeLessThan(html.indexOf('data-part="icon"'));
});
