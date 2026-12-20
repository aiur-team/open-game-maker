import { cp, link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';
import { afterEach, expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { catalogRoutes, prefix } from '../src/catalog/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';
import { publishCatalog } from './publish-catalog.js';

const fixture = fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url));
const pack = 'profantasy-cartographers-annual';
const id = `t1:${pack}/example-dungeon-01@illustrative`;
const thumb = 'private/previews/00/0000000000000000-thumb.webp';
let root: string;

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it('serves an indexed private map thumbnail while keeping originals and file aliases inaccessible', async () => {
  root = await mkdtemp(join(tmpdir(), 'catalog-map-media-'));
  await cp(fixture, root, { recursive: true });
  await writeFile(join(root, 'catalog.json'), JSON.stringify({ packs: [] }));
  const cardPath = join(root, 'inspiration', pack, 'cards', 'example-dungeon-01.card.json');
  const card = JSON.parse(await readFile(cardPath, 'utf8'));
  const map = 'maps/Annual/Issue 01/Example dungeon.png';
  card.source.files[0].path = map;
  await writeFile(cardPath, JSON.stringify(card));
  const previewFile = join(root, thumb);
  const original = join(root, 'inspiration', pack, map);
  await Promise.all([mkdir(dirname(previewFile), { recursive: true }), mkdir(dirname(original), { recursive: true })]);
  const image = sharp({ create: { width: 8, height: 8, channels: 3, background: 'blue' } });
  const [previewBytes, originalBytes] = await Promise.all([image.clone().webp().toBuffer(), image.png().toBuffer()]);
  await Promise.all([writeFile(previewFile, previewBytes), writeFile(original, originalBytes)]);

  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'u_map',
      email: 'map@example.test',
      displayName: 'Map maker',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  const app = createApp(deps);
  await publishCatalog(root);
  app.route(prefix, catalogRoutes({ assetsRoot: root }));
  const options = { headers: asUser('u_map') };
  const url = `/api/catalog/assets/${encodeURIComponent(id)}`;
  const detail = await app.request(url, options);
  expect(detail.status).toBe(200);
  const { previews } = await detail.json();
  expect(previews).toEqual({ thumb: `${url}/media/thumb` });
  expect((await app.request(previews.thumb)).status).toBe(401);
  const preview = await app.request(previews.thumb, options);
  expect(preview.status).toBe(200);
  expect(preview.headers.get('content-type')).toBe('image/webp');
  expect(preview.headers.get('cache-control')).toContain('private');
  expect(Buffer.from(await preview.arrayBuffer())).toEqual(previewBytes);
  expect((await app.request(`${url}/media/source`, options)).status).toBe(404);
  expect((await app.request(`${url}/media/sheet`, options)).status).toBe(404);

  await rm(previewFile);
  await link(original, previewFile);
  expect((await app.request(previews.thumb, options)).status).toBe(404);

  await rm(dirname(previewFile), { recursive: true });
  const alias = join(root, 'inspiration', pack, 'maps');
  await writeFile(join(alias, '0000000000000000-thumb.webp'), originalBytes);
  await symlink(alias, dirname(previewFile));
  expect((await app.request(previews.thumb, options)).status).toBe(404);
});
