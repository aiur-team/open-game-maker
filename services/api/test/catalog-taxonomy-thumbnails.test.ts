import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { CatalogIndex, TaxonomyThumbnail } from '@ogm/asset-cards';
import { PRIVATE_CATALOGUE_TILE_MARKER } from '@ogm/contracts';
import { schema } from '@ogm/db';
import sharp from 'sharp';
import { expect, it, onTestFinished } from 'vitest';

import { createApp } from '../src/app/app.js';
import { allowlistRoutes, prefix } from '../src/asset-allowlist/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'taxonomy-thumbnails-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'private/catalogue-thumbnails/taxonomy-v1');
  mkdirSync(directory, { recursive: true });
  const owner = 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X7';
  const other = 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X8';
  const game = 'g_01K8Z6Y7X8P9Q0R1S2T3V4W5X9';
  const deps = makeDeps();
  installUsers(
    deps,
    [owner, other].map((userId) => ({
      kind: 'user',
      userId,
      email: `${userId}@example.test`,
      displayName: 'Creator',
      platformRole: 'none',
      capability: 'creator',
    })),
  );
  deps.db
    .insert(schema.games)
    .values({
      id: game,
      ownerId: owner,
      slug: 'sample',
      githubOwner: 'example',
      githubRepo: 'repo',
      githubPath: 'games/sample',
      title: 'Sample',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: '2026-11-01T00:00:00.000Z',
    })
    .run();
  const asset = {
    kind: 'sprite',
    style: 'pixel-art',
    license: 'CC0-1.0',
    pack: { id: 'pack' },
    previews: {},
    tags: [],
    usedIn: [],
    clips: [],
  };
  const assets = [
    {
      ...asset,
      id: 'allowed',
      rights: { uses: ['in-game', 'vision-input'], audience: 'public', redistribution: 'free' },
    },
    {
      ...asset,
      id: 'other',
      license: 'CC-BY-4.0',
      rights: { uses: ['in-game', 'vision-input'], audience: 'public', redistribution: 'free' },
    },
  ];
  const catalog = { assets, packs: [] } as unknown as CatalogIndex;
  const app = createApp(deps);
  let capable = true;
  app.route(
    prefix,
    allowlistRoutes(
      async () => catalog,
      () => ({
        async execute() {
          return {
            ok: true,
            sha: 'allowlist',
            allowlist: { version: 1, assets: [{ id: 'allowed', addedBy: owner }] },
          };
        },
      }),
      { root, supportsPrivateTiles: async () => capable },
    ),
  );
  const store = async (assetIds: string[], background: string, marked = true): Promise<TaxonomyThumbnail> => {
    const write = async (size: number) => {
      const image = sharp({ create: { width: size, height: size, channels: 4, background } }).webp();
      if (marked)
        image.withXmp(
          `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:ogm="urn:ogm:catalogue" ogm:restriction="${PRIVATE_CATALOGUE_TILE_MARKER}"/></rdf:RDF></x:xmpmeta>`,
        );
      const bytes = await image.toBuffer();
      const digest = createHash('sha256').update(bytes).digest('hex');
      writeFileSync(join(directory, `${digest}.webp`), bytes);
      return digest;
    };
    return {
      kind: 'grid',
      assetIds,
      rights: assetIds.map(() =>
        createHash('sha256')
          .update(JSON.stringify(['public', 'free', ['in-game', 'vision-input']]))
          .digest('hex'),
      ),
      digest: await write(256),
      digest2x: await write(512),
      source: 'd'.repeat(64),
    };
  };
  return {
    app,
    url: `/api/v1/games/${game}/assets/taxonomy`,
    headers: asUser(owner),
    otherHeaders: asUser(other),
    assets,
    store,
    setCapable: (value: boolean) => (capable = value),
    writeManifest: (nodes: Record<string, TaxonomyThumbnail>) =>
      writeFileSync(join(directory, 'manifest.json'), JSON.stringify({ version: 1, nodes })),
  };
}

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
