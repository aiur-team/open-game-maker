import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { catalogRoutes, prefix, type StyleFamilyApi } from '../src/catalog/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

const creator = {
  kind: 'user' as const,
  userId: 'u_catalog_drawn_creator',
  email: 'catalog-drawn@example.test',
  displayName: 'Drawn Creator',
  platformRole: 'none' as const,
  capability: 'creator' as const,
};

it('offers Drawn with its companion packs and serves its GIF to signed-in users', async () => {
  const assetsRoot = await mkdtemp(join(tmpdir(), 'ogm-drawn-'));
  const setId = 'pixelfrog-tiny-swords';
  const showcase = join(assetsRoot, 'sets', 'drawn', 'showcase');
  const media = join(showcase, 'out', 'media');
  const file = '1-river-keep.tile.256.gif';
  const url = `${prefix}/style-sets/${setId}/showcase/${file}`;
  try {
    await mkdir(media, { recursive: true });
    await symlink('drawn', join(assetsRoot, 'sets', setId), 'dir');
    await writeFile(
      join(showcase, 'sequence.json'),
      JSON.stringify({
        stops: [{ tile: 'river-keep', sheet: 'drawn-sprites', seconds: 2.4 }],
      }),
    );
    await writeFile(join(media, file), 'GIF89a');

    const deps = makeDeps();
    installUsers(deps, [creator]);
    const app = createApp(deps);
    app.route(prefix, catalogRoutes({ assetsRoot }));
    const response = await app.request(`${prefix}/style-families`, { headers: asUser(creator.userId) });
    expect(response.status).toBe(200);
    const families = (await response.json()) as StyleFamilyApi[];
    const family = families.find(({ id }) => id === 'pixel-art');
    expect(family?.creationChoice).toBe(true);
    const set = family?.sets.find(({ id }) => id === setId);
    expect(set).toMatchObject({
      label: 'Drawn',
      requiresPrivateRepository: true,
      showcasePack: setId,
      showcase: { stops: [{ tileFallbackUrl: url }] },
    });
    const packIds = [setId, `${setId}-enemy`, `${setId}-warfare`];
    expect(set?.packs.map(({ id, compatibleWith }) => ({ id, compatibleWith }))).toEqual(
      packIds.map((id) => ({ id, compatibleWith: packIds.filter((peer) => peer !== id) })),
    );

    expect((await app.request(url)).status).toBe(401);
    const preview = await app.request(url, { headers: asUser(creator.userId) });
    expect(preview.status).toBe(200);
    expect(preview.headers.get('content-type')).toBe('image/gif');
    expect(preview.headers.get('cache-control')).toMatch(/^private\b/);
    expect(await preview.text()).toBe('GIF89a');
  } finally {
    await rm(assetsRoot, { recursive: true, force: true });
  }
});

it('exposes curated Flat cartoon sets as Adjust choices', async () => {
  const deps = makeDeps();
  installUsers(deps, [creator]);
  const app = createApp(deps);
  app.route(prefix, catalogRoutes({}));
  const response = await app.request(`${prefix}/style-families`, { headers: asUser(creator.userId) });
  expect(response.status).toBe(200);
  const families = (await response.json()) as StyleFamilyApi[];
  const flat = families.find((family) => family.id === 'flat-cartoon');
  expect(flat?.sets.find((set) => set.id === 'kenney-platformer-art-remastered')).toMatchObject({
    creationChoice: false,
    packs: [expect.objectContaining({ id: 'kenney-platformer-pack-remastered' })],
  });
});
