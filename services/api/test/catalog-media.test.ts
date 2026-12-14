import { cpSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ATLAS_COLLECTION_ID,
  ATLAS_GENERATION,
  atlasDatabasePath,
  atlasExtractedRoot,
  buildAtlasDatabase,
  buildIndex,
  catalogMedia,
  type CatalogIndex,
} from '@ogm/asset-cards';
import { PRIVATE_CATALOGUE_TILE_MARKER } from '@ogm/contracts';
import { afterEach, expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { catalogRoutes, prefix } from '../src/catalog/routes.js';
import { resolveCatalogMediaFile, safeMediaFile } from '../src/catalog/media.js';
import { asUser, installUsers, makeDeps } from './helpers.js';
import { publishCatalog } from './publish-catalog.js';

const fixture = fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url));
const roots: string[] = [];

function npy(descr: string, shape: number[], bytes: Buffer): Buffer {
  const dictionary = `{'descr': '${descr}', 'fortran_order': False, 'shape': (${shape.join(', ')},), }`;
  const padding = (16 - ((10 + dictionary.length + 1) % 16)) % 16;
  const header = Buffer.from(`${dictionary}${' '.repeat(padding)}\n`, 'latin1');
  const prefix = Buffer.alloc(10);
  prefix.write('\x93NUMPY', 'latin1');
  prefix[6] = 1;
  prefix.writeUInt16LE(header.length, 8);
  return Buffer.concat([prefix, header, bytes]);
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it('does not expose an inspiration preview with reference-only rights', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-inspiration-rights-'));
  roots.push(root);
  const source = join(root, 'inspiration/sample/1/extracted/map.png');
  const preview = join(root, 'private/previews/sample.png');
  mkdirSync(dirname(source), { recursive: true });
  mkdirSync(dirname(preview), { recursive: true });
  writeFileSync(source, 'source');
  writeFileSync(preview, 'preview');
  const id = 't1:sample/map@1';
  const audioId = 't1:sample/sound@1';
  const audio = join(root, 'inspiration/sample/1/extracted/sound.wav');
  writeFileSync(audio, 'sound');
  const catalog = {
    recovered: new Map([
      [
        id,
        {
          rights: { uses: ['derive-layout', 'vision-input'] },
          sourcePath: 'inspiration/sample/1/extracted/map.png',
          previews: { thumb: 'private/previews/sample.png' },
        },
      ],
      [
        audioId,
        {
          rights: { uses: ['in-game'] },
          sourcePath: 'inspiration/sample/1/extracted/sound.wav',
          previews: {},
        },
      ],
    ]),
  } as unknown as CatalogIndex;
  expect(await resolveCatalogMediaFile(root, catalog, id, 'thumb')).toBeUndefined();
  expect((await resolveCatalogMediaFile(root, catalog, audioId, 'source'))?.path).toBe(audio);
  for (const [extension, mime] of [
    ['aif', 'audio/aiff'],
    ['aiff', 'audio/aiff'],
    ['opus', 'audio/ogg'],
  ]) {
    const name = `sound.${extension}`;
    writeFileSync(join(dirname(audio), name), 'sound');
    catalog.recovered.get(audioId)!.sourcePath = `inspiration/sample/1/extracted/${name}`;
    expect((await resolveCatalogMediaFile(root, catalog, audioId, 'source'))?.mime).toBe(mime);
  }
  catalog.recovered.get(audioId)!.rights.uses = ['vision-input'];
  expect(await resolveCatalogMediaFile(root, catalog, audioId, 'source')).toBeUndefined();
}, 60_000);

it('serves only indexed media to signed-in users with byte ranges', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-media-'));
  roots.push(root);
  cpSync(fixture, root, { recursive: true });
  writeFileSync(
    join(root, 'catalog.json'),
    JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon', vendor: 'Kenney', title: 'Mini Dungeon' }] }),
  );
  const index = await buildIndex(root);
  const card = index.cards.find((item) => item.id === 't1:kenney-mini-dungeon/character-orc@2.0')!;
  const primary = card.source!.files.find((file) => file.role === 'primary')!;
  primary.path = 'model/hero.gltf';
  card.source!.files.push({
    path: 'model/hero.bin',
    role: 'metadata',
    format: 'bin',
    sha256: `sha256:${'0'.repeat(64)}`,
    bytes: 3,
  });
  const resource = join(root, 'packs', 'kenney-mini-dungeon', '2.0', 'extracted', 'model', 'hero.bin');
  mkdirSync(dirname(resource), { recursive: true });
  writeFileSync(resource, Buffer.from([7, 8, 9]));
  const path = join(root, card.previews!.thumb!);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, Buffer.from([1, 2, 3, 4]));
  await publishCatalog(root, index);
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'u_media',
      email: 'media@example.test',
      displayName: 'Media',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  const app = createApp(deps);
  app.route(prefix, catalogRoutes({ assetsRoot: root }));
  const url = catalogMedia(card).thumb!;
  expect((await app.request(url)).status).toBe(401);
  expect((await app.request('/api/catalog/assets')).status).toBe(401);
  expect((await app.request('/api/catalog/identity')).status).toBe(401);
  const identity = await app.request('/api/catalog/identity', { headers: asUser('u_media') });
  expect(identity.status).toBe(200);
  expect(await identity.json()).toMatchObject({
    generation: expect.any(String),
    version: deps.version,
    startedAtMs: deps.startedAtMs,
  });
  const listing = await app.request('/api/catalog/assets?q=orc&kind=model', { headers: asUser('u_media') });
  expect(listing.status).toBe(200);
  const body = (await listing.json()) as {
    assets: { id: string; previews: { thumb: string }; sourceResources?: { path: string; url: string }[] }[];
  };
  expect(body.assets.some((asset) => asset.id === card.id && asset.previews.thumb === url)).toBe(true);
  const resourceUrl = body.assets.find((asset) => asset.id === card.id)!.sourceResources![0]!.url;
  expect((await app.request(resourceUrl)).status).toBe(401);
  expect([
    ...new Uint8Array(await (await app.request(resourceUrl, { headers: asUser('u_media') })).arrayBuffer()),
  ]).toEqual([7, 8, 9]);
  expect(
    (await app.request(resourceUrl.replace('source-file-0', 'source-file-1'), { headers: asUser('u_media') })).status,
  ).toBe(404);
  const detail = await app.request(`/api/catalog/assets/${encodeURIComponent(card.id)}`, {
    headers: asUser('u_media'),
  });
  expect(detail.status).toBe(200);
  const response = await app.request(url, { headers: { ...asUser('u_media'), range: 'bytes=1-2' } });
  expect(response.status).toBe(206);
  expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([2, 3]);
  expect((await app.request(url.replace('/thumb', '/unknown'), { headers: asUser('u_media') })).status).toBe(404);
  expect(await safeMediaFile(root, '../outside.png')).toBeUndefined();
});

it('serves a recovered card only when its original rights are valid', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-recovered-'));
  roots.push(root);
  cpSync(fixture, root, { recursive: true });
  const pack = join(root, 'packs', 'kenney-mini-dungeon');
  const parentPath = join(pack, 'collection.card.json');
  const cardPath = join(pack, 'cards', 'character-orc.card.json');
  const parent = JSON.parse(readFileSync(parentPath, 'utf8'));
  const card = JSON.parse(readFileSync(cardPath, 'utf8'));
  parent.legacy_metadata = true;
  card.legacy_metadata = true;
  writeFileSync(parentPath, JSON.stringify(parent));
  writeFileSync(cardPath, JSON.stringify(card));
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
  const source = join(pack, '2.0', 'extracted', 'vendor-wrapper', card.source.files[0].path);
  mkdirSync(dirname(source), { recursive: true });
  writeFileSync(source, Buffer.from([3, 4, 5]));
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'u_media',
      email: 'media@example.test',
      displayName: 'Media',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  const app = createApp(deps);
  await publishCatalog(root);
  app.route(prefix, catalogRoutes({ assetsRoot: root }));
  const url = `/api/catalog/assets/${encodeURIComponent(card.id)}/media/source`;
  const response = await app.request(url, { headers: { ...asUser('u_media'), range: 'bytes=1-2' } });
  expect(response.status).toBe(206);
  expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([4, 5]);
  const duplicate = join(pack, '2.0', 'extracted', 'other-wrapper', card.source.files[0].path);
  mkdirSync(dirname(duplicate), { recursive: true });
  writeFileSync(duplicate, Buffer.from([9]));
  expect((await app.request(url, { headers: asUser('u_media') })).status).toBe(404);
});

it('lists and serves an owned recovered font only to a signed-in user', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-font-route-'));
  roots.push(root);
  cpSync(fixture, root, { recursive: true });
  const pack = join(root, 'packs', 'kenney-mini-dungeon');
  const cardPath = join(pack, 'cards', 'character-orc.card.json');
  const card = JSON.parse(readFileSync(cardPath, 'utf8'));
  card.legacy_metadata = true;
  card.kind = 'ui';
  card.subkind = 'font';
  card.font = { family: 'Example Font', style: 'Regular', glyph_ranges: [], formats: ['ttf'] };
  card.source.files[0].path = 'example.ttf';
  writeFileSync(cardPath, JSON.stringify(card));
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
  const source = join(pack, '2.0', 'extracted', 'example.ttf');
  mkdirSync(dirname(source), { recursive: true });
  writeFileSync(source, 'font bytes');
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'u_media',
      email: 'media@example.test',
      displayName: 'Media',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  const app = createApp(deps);
  await publishCatalog(root);
  app.route(prefix, catalogRoutes({ assetsRoot: root }));
  const url = `/api/catalog/assets/${encodeURIComponent(card.id)}/media/source`;
  expect((await app.request(url)).status).toBe(401);
  const headers = asUser('u_media');
  const response = await app.request('/api/catalog/assets?kind=font&q=Example', { headers });
  const body = (await response.json()) as { assets: Array<{ id: string; font?: { family: string } }> };
  expect(body.assets).toContainEqual(
    expect.objectContaining({ id: card.id, font: expect.objectContaining({ family: 'Example Font' }) }),
  );
  const media = await app.request(url, { headers });
  expect(media.status).toBe(200);
  expect(media.headers.get('content-type')).toContain('font/ttf');
  expect(await media.text()).toBe('font bytes');
});

it('denies original image bytes for a reference-only uncarded asset', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-reference-media-'));
  roots.push(root);
  const pack = join(root, 'packs', 'reference');
  const extracted = join(pack, 'v1', 'extracted');
  mkdirSync(extracted, { recursive: true });
  writeFileSync(join(extracted, 'image.png'), 'private image');
  writeFileSync(
    join(pack, 'pack.json'),
    JSON.stringify({
      versions: {
        v1: {
          usage_rights: {
            uses: ['style-reference'],
            audience: 'private',
            redistribution: 'none',
          },
        },
      },
    }),
  );
  writeFileSync(
    join(root, 'catalog.json'),
    JSON.stringify({ packs: [{ id: 'reference', version: 'v1', card: null }] }),
  );
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'u_media',
      email: 'media@example.test',
      displayName: 'Media',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  const app = createApp(deps);
  await publishCatalog(root);
  app.route(prefix, catalogRoutes({ assetsRoot: root }));
  const headers = asUser('u_media');
  const listing = await app.request('/api/catalog/assets?use=all', { headers });
  const body = (await listing.json()) as { assets: { id: string; previews: { thumb?: string } }[] };
  expect(body.assets).toHaveLength(1);
  const asset = body.assets[0]!;
  expect(asset.previews.thumb).toBeUndefined();
  for (const role of ['thumb', 'source']) {
    expect(
      (await app.request(`/api/catalog/assets/${encodeURIComponent(asset.id)}/media/${role}`, { headers })).status,
    ).toBe(404);
  }
});

it('does not serve a hard-linked source as a reference-only card preview', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-reference-card-'));
  roots.push(root);
  cpSync(fixture, root, { recursive: true });
  const pack = join(root, 'packs', 'kenney-mini-dungeon');
  const collectionPath = join(pack, 'collection.card.json');
  const cardPath = join(pack, 'cards', 'character-orc.card.json');
  const collection = JSON.parse(readFileSync(collectionPath, 'utf8'));
  const card = JSON.parse(readFileSync(cardPath, 'utf8'));
  Object.assign(collection.rights, { uses: ['style-reference'], audience: 'private', redistribution: 'none' });
  for (const basis of collection.rights.basis)
    Object.assign(basis, { uses: ['style-reference'], audience: 'private', redistribution: 'none' });
  writeFileSync(collectionPath, JSON.stringify(collection));
  const source = join(pack, '2.0', 'extracted', card.source.files[0].path);
  mkdirSync(dirname(source), { recursive: true });
  writeFileSync(source, 'original source');
  const linked = join(pack, 'linked-preview.png');
  linkSync(source, linked);
  writeFileSync(join(pack, 'safe-preview.png'), 'separate preview');
  card.previews = {
    thumb: 'packs/kenney-mini-dungeon/linked-preview.png',
    sheet: 'packs/kenney-mini-dungeon/safe-preview.png',
  };
  writeFileSync(cardPath, JSON.stringify(card));
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'u_media',
      email: 'media@example.test',
      displayName: 'Media',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  const app = createApp(deps);
  await publishCatalog(root);
  app.route(prefix, catalogRoutes({ assetsRoot: root }));
  const url = `/api/catalog/assets/${encodeURIComponent(card.id)}/media`;
  expect((await app.request(`${url}/thumb`, { headers: asUser('u_media') })).status).toBe(404);
  expect((await app.request(`${url}/sheet`, { headers: asUser('u_media') })).status).toBe(200);
});

it('serves a private thumbnail for an atlas result without materializing files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-atlas-'));
  roots.push(root);
  cpSync(fixture, root, { recursive: true });
  const extracted = atlasExtractedRoot(root);
  mkdirSync(extracted, { recursive: true });
  const tokens = Buffer.alloc(256 * 2);
  for (let i = 0; i < 256; i++) tokens.writeUInt16LE(1, i * 2);
  writeFileSync(join(extracted, 'tokens.npy'), npy('<u2', [1, 256], tokens));
  writeFileSync(join(extracted, 'palette.npy'), npy('|u1', [2, 3], Buffer.from([0, 0, 0, 255, 0, 0])));
  const index = await buildIndex(root);
  const template = index.collections['t1:kenney-mini-dungeon@2.0']!;
  const collection = {
    ...template,
    id: ATLAS_COLLECTION_ID,
    generation: ATLAS_GENERATION,
    collection_info: { ...template.collection_info!, counts: { 'sprite/item': 1 } },
  };
  index.collections[collection.id] = collection;
  index.cards.push(collection);
  buildAtlasDatabase(atlasDatabasePath(root), {
    captions: ['red potion'],
    subjects: ['potion'],
    storageFiles: [{ path: 'tokens.npy', sha256: `sha256:${'a'.repeat(64)}`, bytes: tokens.length, format: 'npy' }],
  });
  writeFileSync(
    join(root, 'catalog.json'),
    JSON.stringify({ packs: [{ id: 'angais-pixel-art-atlas', store_url: 'https://example.test/atlas' }] }),
  );
  await publishCatalog(root, index);
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'u_media',
      email: 'media@example.test',
      displayName: 'Media',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  const app = createApp(deps);
  app.route(prefix, catalogRoutes({ assetsRoot: root, supportsPrivateTiles: async () => true }));
  const id = 't1:angais-pixel-art-atlas/sprites/0@1.4m';
  const detail = await app.request(`/api/catalog/assets/${encodeURIComponent(id)}`, { headers: asUser('u_media') });
  expect(((await detail.json()) as { pack: { storeUrl: string } }).pack.storeUrl).toBe('https://example.test/atlas');
  const url = `/api/catalog/assets/${encodeURIComponent(id)}/media/thumb`;
  expect((await app.request(url)).status).toBe(401);
  const response = await app.request(url, { headers: asUser('u_media') });
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('image/png');
  expect([...new Uint8Array(await response.arrayBuffer()).slice(0, 4)]).toEqual([137, 80, 78, 71]);
  const tile = url.replace('/thumb', '/tile?pixel=1');
  const first = await app.request(tile, { headers: asUser('u_media') });
  expect(Buffer.from(await first.arrayBuffer()).includes(PRIVATE_CATALOGUE_TILE_MARKER)).toBe(true);
  const location = first.headers.get('content-location')!;
  expect(location).toMatch(/\/tile-[a-f0-9]{64}\?pixel=1$/);
  expect((await app.request(location, { headers: asUser('u_media') })).headers.get('content-type')).toBe('image/webp');
  expect((await app.request(tile, { headers: asUser('u_media') })).headers.get('content-location')).toBe(location);
  writeFileSync(join(extracted, 'palette.npy'), npy('|u1', [2, 3], Buffer.from([0, 0, 0, 0, 255, 0])));
  expect((await app.request(tile, { headers: asUser('u_media') })).headers.get('content-location')).not.toBe(location);
});

it('serves only same-pack thumbnail references for recovered animation clips', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-clip-thumbs-'));
  roots.push(root);
  cpSync(fixture, root, { recursive: true });
  const pack = join(root, 'packs', 'kenney-mini-dungeon');
  const parentPath = join(pack, 'collection.card.json');
  const cardPath = join(pack, 'cards', 'character-orc.card.json');
  const parent = JSON.parse(readFileSync(parentPath, 'utf8'));
  const card = JSON.parse(readFileSync(cardPath, 'utf8'));
  parent.legacy_metadata = true;
  card.legacy_metadata = true;
  card.kind = 'anim';
  card.anim = {
    clips: [
      { name: 'Attack', duration_s: 1, thumb: 'packs/kenney-mini-dungeon/thumbnails/attack.png' },
      { name: 'Other', duration_s: 2, thumb: 'packs/other/private.png' },
      { name: 'Escape', duration_s: 3, thumb: 'packs/kenney-mini-dungeon/thumbnails/escape/private.png' },
      { name: 'Linked', duration_s: 4, thumb: 'packs/kenney-mini-dungeon/thumbnails/linked.png' },
    ],
  };
  writeFileSync(parentPath, JSON.stringify(parent));
  writeFileSync(cardPath, JSON.stringify(card));
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
  const thumb = join(pack, 'thumbnails', 'attack.png');
  mkdirSync(dirname(thumb), { recursive: true });
  writeFileSync(thumb, Buffer.from([1, 2, 3]));
  const other = join(root, 'packs', 'other');
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, 'private.png'), Buffer.from([9]));
  writeFileSync(join(other, 'hardlink.png'), Buffer.from([10]));
  symlinkSync(other, join(pack, 'thumbnails', 'escape'), 'dir');
  linkSync(join(other, 'hardlink.png'), join(pack, 'thumbnails', 'linked.png'));
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'u_media',
      email: 'media@example.test',
      displayName: 'Media',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  const app = createApp(deps);
  await publishCatalog(root);
  app.route(prefix, catalogRoutes({ assetsRoot: root }));
  const detail = await app.request(`/api/catalog/assets/${encodeURIComponent(card.id)}`, {
    headers: asUser('u_media'),
  });
  expect(detail.status).toBe(200);
  const asset = (await detail.json()) as { clips: Array<{ name: string; thumb?: string }> };
  expect(asset.clips[0]?.thumb).toBe(`/api/catalog/assets/${encodeURIComponent(card.id)}/media/clip-thumb-0`);
  expect(asset.clips[1]?.thumb).toBeUndefined();
  expect((await app.request(asset.clips[0]!.thumb!)).status).toBe(401);
  const response = await app.request(asset.clips[0]!.thumb!, { headers: asUser('u_media') });
  expect(response.status).toBe(200);
  expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2, 3]);
  expect(
    (await app.request(asset.clips[0]!.thumb!.replace('clip-thumb-0', 'clip-thumb-1'), { headers: asUser('u_media') }))
      .status,
  ).toBe(404);
  expect(
    (await app.request(asset.clips[0]!.thumb!.replace('clip-thumb-0', 'clip-thumb-2'), { headers: asUser('u_media') }))
      .status,
  ).toBe(404);
  expect(
    (await app.request(asset.clips[0]!.thumb!.replace('clip-thumb-0', 'clip-thumb-3'), { headers: asUser('u_media') }))
      .status,
  ).toBe(404);
});

it('serves a separate reference-only clip preview only while its source can be checked', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-clip-reference-'));
  roots.push(root);
  cpSync(fixture, root, { recursive: true });
  const pack = join(root, 'packs', 'kenney-mini-dungeon');
  const parentPath = join(pack, 'collection.card.json');
  const cardPath = join(pack, 'cards', 'character-orc.card.json');
  const parent = JSON.parse(readFileSync(parentPath, 'utf8'));
  const card = JSON.parse(readFileSync(cardPath, 'utf8'));
  Object.assign(parent.rights, { uses: ['style-reference'], audience: 'private', redistribution: 'none' });
  for (const basis of parent.rights.basis)
    Object.assign(basis, { uses: ['style-reference'], audience: 'private', redistribution: 'none' });
  parent.legacy_metadata = true;
  card.legacy_metadata = true;
  card.kind = 'anim';
  card.anim = { clips: [{ name: 'Attack', duration_s: 1, thumb: 'packs/kenney-mini-dungeon/preview.png' }] };
  const source = join(pack, '2.0', 'extracted', card.source.files[0].path);
  mkdirSync(dirname(source), { recursive: true });
  writeFileSync(source, 'original source');
  writeFileSync(parentPath, JSON.stringify(parent));
  writeFileSync(cardPath, JSON.stringify(card));
  writeFileSync(join(pack, 'preview.png'), 'preview');
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'u_media',
      email: 'media@example.test',
      displayName: 'Media',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  const app = createApp(deps);
  await publishCatalog(root);
  app.route(prefix, catalogRoutes({ assetsRoot: root }));
  const base = `/api/catalog/assets/${encodeURIComponent(card.id)}`;
  const detail = await app.request(base, { headers: asUser('u_media') });
  const asset = (await detail.json()) as { clips: Array<{ thumb?: string }> };
  expect(asset.clips[0]?.thumb).toBe(`${base}/media/clip-thumb-0`);
  expect((await app.request(`${base}/media/source`, { headers: asUser('u_media') })).status).toBe(404);
  expect((await app.request(`${base}/media/clip-thumb-0`, { headers: asUser('u_media') })).status).toBe(200);
  rmSync(source);
  expect((await app.request(`${base}/media/clip-thumb-0`, { headers: asUser('u_media') })).status).toBe(404);
});

it('serves a clip thumbnail from a valid indexed card without exposing its library path', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-valid-clip-'));
  roots.push(root);
  cpSync(fixture, root, { recursive: true });
  const pack = join(root, 'packs', 'kenney-mini-dungeon');
  const cardPath = join(pack, 'cards', 'character-orc.card.json');
  const card = JSON.parse(readFileSync(cardPath, 'utf8'));
  card.rig.clips[0].thumb = 'packs/kenney-mini-dungeon/thumbnails/idle.png';
  writeFileSync(cardPath, JSON.stringify(card));
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon' }] }));
  const thumb = join(pack, 'thumbnails', 'idle.png');
  mkdirSync(dirname(thumb), { recursive: true });
  writeFileSync(thumb, Buffer.from([7, 8, 9]));
  const index = await buildIndex(root);
  expect(index.errors.some((error) => error.path.endsWith('character-orc.card.json'))).toBe(false);
  await publishCatalog(root, index);
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'u_media',
      email: 'media@example.test',
      displayName: 'Media',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  const app = createApp(deps);
  app.route(prefix, catalogRoutes({ assetsRoot: root }));
  const base = `/api/catalog/assets/${encodeURIComponent(card.id)}`;
  const detail = await app.request(base, { headers: asUser('u_media') });
  const asset = (await detail.json()) as { clips: Array<{ thumb?: string }> };
  expect(asset.clips[0]?.thumb).toBe(`${base}/media/clip-thumb-0`);
  const response = await app.request(asset.clips[0]!.thumb!, { headers: asUser('u_media') });
  expect(response.status).toBe(200);
  expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([7, 8, 9]);
});

// Rendered pack cards carry a portrait clip for phones (core #1519); the media route must serve that slot too.
it('serves a card portrait clip to signed-in users only', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-media-'));
  roots.push(root);
  cpSync(fixture, root, { recursive: true });
  writeFileSync(
    join(root, 'catalog.json'),
    JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon', vendor: 'Kenney', title: 'Mini Dungeon' }] }),
  );
  const index = await buildIndex(root);
  const card = index.cards.find((item) => item.id === 't1:kenney-mini-dungeon/character-orc@2.0')!;
  card.previews = { ...card.previews, phone: 'review/pack-renders/orc/orc-phone.mp4' };
  mkdirSync(join(root, 'review/pack-renders/orc'), { recursive: true });
  writeFileSync(join(root, 'review/pack-renders/orc/orc-phone.mp4'), Buffer.from([5, 6]));
  await publishCatalog(root, index);
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'u_phone',
      email: 'phone@example.test',
      displayName: 'Phone',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  const app = createApp(deps);
  app.route(prefix, catalogRoutes({ assetsRoot: root }));
  const url = catalogMedia(card).phone!;
  expect(url).toBe(`/api/catalog/assets/${encodeURIComponent(card.id)}/media/phone`);
  expect((await app.request(url)).status).toBe(401);
  const response = await app.request(url, { headers: asUser('u_phone') });
  expect(response.status).toBe(200);
  expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([5, 6]);
});
