import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as cards from '@ogm/asset-cards';
import { expect, it, onTestFinished, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import { catalogRoutes, prefix } from '../src/catalog/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

vi.mock('@ogm/asset-cards', async (original) => {
  const actual = await original<typeof cards>();
  return { ...actual, taxonomyThumbnailEligibility: vi.fn(actual.taxonomyThumbnailEligibility) };
});

const ORC = 't1:kenney-mini-dungeon/character-orc@2.0';

it('checks a published catalogue once for every viewer, and again only when the answer can change', async () => {
  const root = mkdtempSync(join(tmpdir(), 'thumbnail-list-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  cpSync(fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url)), root, {
    recursive: true,
  });
  writeFileSync(
    join(root, 'catalog.json'),
    JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon', title: 'Dungeon' }] }),
  );
  const publish = async () => {
    const index = await cards.buildIndex(root);
    await cards.writeIndex(root, index);
    await cards.writeCatalogSnapshot(root, await cards.loadCatalog(root, index), index, Date.now() + 1_000);
    return cards.openPublishedCatalog(root)!;
  };
  let source = await publish();
  const { audience, redistribution, uses } = source.snapshot!.asset(ORC)!.rights;
  const rights = createHash('sha256')
    .update(JSON.stringify([audience, redistribution, [...uses].sort()]))
    .digest('hex');
  const directory = join(root, 'private/catalogue-thumbnails/taxonomy-v1');
  mkdirSync(directory, { recursive: true });
  const writeManifest = (digest: string) =>
    writeFileSync(
      join(directory, 'manifest.json'),
      JSON.stringify({
        version: 1,
        nodes: {
          '["visual"]': {
            kind: 'grid',
            assetIds: [ORC],
            rights: [rights],
            digest,
            digest2x: digest,
            source: 'd'.repeat(64),
          },
        },
      }),
    );
  writeManifest('a'.repeat(64));
  const deps = makeDeps();
  installUsers(
    deps,
    ['one', 'two'].map((userId) => ({
      kind: 'user' as const,
      userId,
      email: `${userId}@example.test`,
      displayName: 'Viewer',
      platformRole: 'none' as const,
      capability: 'creator' as const,
    })),
  );
  const app = createApp(deps);
  let capable = true;
  app.route(
    prefix,
    catalogRoutes({ assetsRoot: root, assets: async () => source, supportsPrivateTiles: async () => capable }),
  );
  const url = '/api/catalog/taxonomy/thumbnails';
  const list = async (user = 'one') =>
    Object.keys(
      ((await (await app.request(url, { headers: asUser(user) })).json()) as { thumbnails: object }).thumbnails,
    );
  const checks = vi.mocked(cards.taxonomyThumbnailEligibility);

  expect(await Promise.all([list('one'), list('two')])).toEqual([['["visual"]'], ['["visual"]']]);
  expect(await list()).toEqual(['["visual"]']);
  expect(checks).toHaveBeenCalledTimes(1);
  // The ready answer is not a way around sign-in or the private-tile capability.
  expect((await app.request(url)).status).toBe(401);
  capable = false;
  expect(await list()).toEqual([]);
  capable = true;

  writeManifest('b'.repeat(64));
  expect(await list()).toEqual(['["visual"]']);
  expect(checks).toHaveBeenCalledTimes(2);

  // A build that stops after the new card index, before its catalogue, leaves the last complete set and its covers.
  const catalogFile = join(root, 'catalog.json');
  const packs = readFileSync(catalogFile, 'utf8');
  await cards.publishIndexSet(root, await cards.buildIndex(root), Date.now());
  source = cards.openPublishedCatalog(root)!;
  expect(await list()).toEqual(['["visual"]']);
  writeFileSync(catalogFile, '{"packs":');
  await expect(cards.publishIndexSet(root, await cards.buildIndex(root), Date.now())).rejects.toThrow('JSON');
  expect(await list()).toEqual(['["visual"]']);
  writeFileSync(catalogFile, packs);
  // A rewritten card index makes the old publication answer nothing, and the new one is checked afresh.
  const card = join(root, 'packs/kenney-mini-dungeon/cards/character-orc.card.json');
  const orc = JSON.parse(readFileSync(card, 'utf8')) as { title: string };
  writeFileSync(card, JSON.stringify({ ...orc, title: 'Another orc' }));
  await cards.writeIndex(root, await cards.buildIndex(root));
  expect(source.snapshot!.isCurrent()).toBe(false);
  expect(await list()).toEqual([]);
  source = await publish();
  expect(await list()).toEqual(['["visual"]']);
  expect(checks).toHaveBeenCalledTimes(4);
});
