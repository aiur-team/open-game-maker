import sharp from 'sharp';
import { expect, it } from 'vitest';

import { fixture } from './taxonomy-thumbnails-fixture.js';

it('serves stable node art across tree scopes while rechecking thumbnail access and rights', async () => {
  const f = await fixture();
  const top = await f.store(['allowed', 'other'], '#aa2244');
  const look = await f.store(['allowed'], '#228844');
  f.writeManifest({ '["visual"]': top, '["visual","pixel-art"]': look });
  const thumbnail = (entry: typeof top) => ({
    url: `${f.url}/thumbnails/${entry.digest}`,
    url2x: `${f.url}/thumbnails/${entry.digest2x}`,
  });
  const all = await f.app.request(`${f.url}?scope=all`, { headers: f.headers });
  expect(await all.json()).toMatchObject({
    nodes: [{ id: 'visual', thumbnail: thumbnail(top), children: [{ id: 'pixel-art', thumbnail: thumbnail(look) }] }],
  });
  for (const url of [f.url, `${f.url}?scope=all&license=CC0-1.0`]) {
    const scoped = await f.app.request(url, { headers: f.headers });
    expect(await scoped.json()).toMatchObject({
      total: 1,
      nodes: [{ thumbnail: thumbnail(top), children: [{ thumbnail: thumbnail(look) }] }],
    });
  }

  const imageUrl = thumbnail(top).url2x;
  expect((await f.app.request(imageUrl)).status).toBe(401);
  expect((await f.app.request(imageUrl, { headers: f.otherHeaders })).status).toBe(404);
  const image = await f.app.request(imageUrl, { headers: f.headers });
  expect(image.status).toBe(200);
  expect(image.headers.get('content-type')).toBe('image/webp');
  expect(image.headers.get('cache-control')).toBe('private, max-age=0, must-revalidate, immutable');
  expect(image.headers.get('vary')).toMatch(/Cookie.*Authorization/);
  expect(await sharp(Buffer.from(await image.arrayBuffer())).metadata()).toMatchObject({ width: 512, height: 512 });
  const cached = { headers: { ...f.headers, 'if-none-match': `"${top.digest2x}"` } };
  expect((await f.app.request(imageUrl, cached)).status).toBe(304);

  f.setCapable(false);
  expect((await f.app.request(imageUrl, cached)).status).toBe(404);
  const unavailable = await f.app.request(`${f.url}?scope=all`, { headers: f.headers });
  expect(((await unavailable.json()) as { nodes: unknown[] }).nodes[0]).not.toHaveProperty('thumbnail');
  f.setCapable(true);
  f.assets[1]!.rights.uses = ['vision-input'];
  expect((await f.app.request(imageUrl, cached)).status).toBe(404);
  const restricted = await f.app.request(`${f.url}?scope=all`, { headers: f.headers });
  expect(((await restricted.json()) as { nodes: unknown[] }).nodes[0]).not.toHaveProperty('thumbnail');
  f.assets[1]!.rights.uses = [];
  expect((await f.app.request(imageUrl, cached)).status).toBe(404);
  f.writeManifest({});
  expect((await f.app.request(thumbnail(look).url, { headers: f.headers })).status).toBe(404);
});

it('serves scene captures only while every contributor retains a game or draft use', async () => {
  const f = await fixture();
  const scene = await f.store(['allowed', 'other'], '#aa2244');
  f.writeManifest({ '["visual"]': { ...scene, kind: 'scene', rights: undefined } });
  const url = `${f.url}/thumbnails/${scene.digest}`;
  const cached = { headers: { ...f.headers, 'if-none-match': `"${scene.digest}"` } };
  const tree = { headers: f.headers };

  f.assets[1]!.rights.uses = ['placeholder', 'vision-input'];
  expect(await (await f.app.request(f.url, tree)).json()).toMatchObject({ nodes: [{ thumbnail: { url } }] });
  expect((await f.app.request(url, cached)).status).toBe(304);

  f.assets[1]!.rights.uses = ['vision-input'];
  expect((await f.app.request(url, cached)).status).toBe(404);
  const restricted = await f.app.request(f.url, tree);
  expect(((await restricted.json()) as { nodes: unknown[] }).nodes[0]).not.toHaveProperty('thumbnail');
});

it('rejects a thumb without the private marker and ignores an invalid manifest', async () => {
  const f = await fixture();
  const thumb = await f.store(['allowed'], '#aa2244', false);
  const good = await f.store(['allowed'], '#228844');
  f.writeManifest({ '["visual"]': thumb, '["visual","pixel-art"]': good });
  const goodUrl = `${f.url}/thumbnails/${good.digest}`;
  expect((await f.app.request(goodUrl, { headers: f.headers })).status).toBe(200);
  expect((await f.app.request(`${f.url}/thumbnails/${thumb.digest}`, { headers: f.headers })).status).toBe(404);
  f.writeManifest({ '["audio"]': good });
  expect((await f.app.request(goodUrl, { headers: f.headers })).status).toBe(404);
  f.writeManifest({ '["visual"]': { ...thumb, digest: 'invalid' } });
  const taxonomy = await f.app.request(f.url, { headers: f.headers });
  expect(taxonomy.status).toBe(200);
  expect(((await taxonomy.json()) as { nodes: unknown[] }).nodes[0]).not.toHaveProperty('thumbnail');
});
