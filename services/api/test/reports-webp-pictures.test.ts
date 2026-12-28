import sharp from 'sharp';
import { expect, it } from 'vitest';

import { asUser } from './helpers.js';
import { ids, reportsApp } from './reports-helpers.js';

type Created = { reportId: string };

it('stores a JPEG sent under the WebP type as real WebP, and a retry adds no second report', async () => {
  const { app, post } = await reportsApp();
  const jpeg = await sharp({ create: { width: 390, height: 844, channels: 3, background: '#c02040' } })
    .jpeg()
    .toBuffer();
  const body = {
    gameId: ids.game,
    buildHash: 'b_1',
    text: 'door stuck',
    requestKey: 'bug-iphone',
    skipRepair: true,
    captures: [{ label: 'Now', image: `data:image/webp;base64,${jpeg.toString('base64')}` }],
  };
  const first = (await (await post(body, ids.player)).json()) as Created;
  expect(first).toMatchObject({ capturesStored: 1 });
  expect(await (await post(body, ids.player)).json()).toMatchObject({ reportId: first.reportId, capturesStored: 1 });
  const read = await app.request(`/api/v1/reports/${first.reportId}`, {
    headers: { ...asUser(ids.player), cookie: 'session=test' },
  });
  const { captures } = (await read.json()) as { captures: { image: string }[] };
  const stored = await sharp(Buffer.from(captures[0]!.image.split(',')[1]!, 'base64')).metadata();
  expect(stored).toMatchObject({ format: 'webp', width: 390, height: 844 });
});
