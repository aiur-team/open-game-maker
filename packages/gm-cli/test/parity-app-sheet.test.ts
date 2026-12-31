import sharp from 'sharp';
import { expect, it } from 'vitest';
import { paritySheet } from '../src/look/parity-app-sheet.js';

it('shows the design, the app and where they differ, black where they are the same', async () => {
  const red = { r: 255, g: 0, b: 0 };
  const picture = (corner: typeof red) =>
    sharp({ create: { width: 40, height: 40, channels: 3, background: red } })
      .composite([{ input: { create: { width: 20, height: 20, channels: 3, background: corner } }, left: 0, top: 0 }])
      .png()
      .toBuffer();
  const sheet = await paritySheet(await picture(red), await picture({ r: 255, g: 255, b: 0 }), 40, 40);
  const { data, info } = await sharp(sheet).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)];
  expect([info.width, info.height]).toEqual([120, 70]);
  expect([at(10, 40), at(50, 40), at(90, 40)]).toEqual([
    [255, 0, 0],
    [255, 255, 0],
    [0, 255, 0],
  ]);
  expect(at(110, 60)).toEqual([0, 0, 0]);
});
