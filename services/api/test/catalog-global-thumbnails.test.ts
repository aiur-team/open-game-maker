import sharp from 'sharp';
import { expect, it } from 'vitest';

import { fixture } from './taxonomy-thumbnails-fixture.js';

it('serves catalogue thumbnails to signed-in users only while their sources remain eligible', async () => {
  const f = await fixture();
  const art = await f.store(['allowed'], '#aa2244');
  const scene = await f.store(['allowed'], '#228844');
  const key = '["visual","pixel-art"]';
  f.writeManifest({ [key]: art, '["visual"]': { ...scene, kind: 'scene', rights: undefined } });
  const root = '/api/catalog/taxonomy/thumbnails';
  const src = `${root}/${art.digest}`;
  const src2x = `${root}/${art.digest2x}`;

  expect((await f.app.request(root)).status).toBe(401);
  expect((await f.app.request(src)).status).toBe(401);
  const metadata = await f.app.request(root, { headers: f.headers });
  expect(await metadata.json()).toEqual({ version: 1, thumbnails: { [key]: { url: src, url2x: src2x } } });
  const etag = metadata.headers.get('etag')!;
  const unchanged = { headers: { ...f.headers, 'if-none-match': `W/${etag}` } };
  expect((await f.app.request(root, unchanged)).status).toBe(304);
  expect((await f.app.request(root, { headers: { 'if-none-match': etag } })).status).toBe(401);
  expect((await f.app.request(`${root}/${scene.digest}`, { headers: f.headers })).status).toBe(404);
  expect(
    (
      await f.app.request(`${root}/${scene.digest}`, {
        headers: { ...f.headers, 'if-none-match': `"${scene.digest}"` },
      })
    ).status,
  ).toBe(404);
  const image = await f.app.request(src2x, { headers: f.headers });
  expect(image.status).toBe(200);
  expect(image.headers.get('cache-control')).toBe('private, max-age=0, must-revalidate, immutable');
  expect(await sharp(Buffer.from(await image.arrayBuffer())).metadata()).toMatchObject({ width: 512, height: 512 });
  const cached = { headers: { ...f.headers, 'if-none-match': `"${art.digest2x}"` } };
  expect((await f.app.request(src2x, cached)).status).toBe(304);

  f.setCapable(false);
  expect(await (await f.app.request(root, { headers: f.headers })).json()).toEqual({ version: 1, thumbnails: {} });
  expect((await f.app.request(src2x, cached)).status).toBe(404);
  f.setCapable(true);
  f.assets[0]!.rights.uses = [];
  expect(await (await f.app.request(root, unchanged)).json()).toEqual({ version: 1, thumbnails: {} });
  expect((await f.app.request(src2x, cached)).status).toBe(404);
});
