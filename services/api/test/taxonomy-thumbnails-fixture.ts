import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { CatalogIndex, TaxonomyThumbnail } from '@ogm/asset-cards';
import { PRIVATE_CATALOGUE_TILE_MARKER } from '@ogm/contracts';
import { schema } from '@ogm/db';
import sharp from 'sharp';
import { onTestFinished } from 'vitest';

import { createApp } from '../src/app/app.js';
import { allowlistRoutes, prefix } from '../src/asset-allowlist/routes.js';
import { catalogRoutes } from '../src/catalog/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

function thumbnailStore(directory: string) {
  return async (assetIds: string[], background: string, marked = true): Promise<TaxonomyThumbnail> => {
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
}

export async function fixture() {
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
  app.route(
    '/api/catalog',
    catalogRoutes({ assetsRoot: root, assets: async () => catalog, supportsPrivateTiles: async () => capable }),
  );
  const store = thumbnailStore(directory);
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
