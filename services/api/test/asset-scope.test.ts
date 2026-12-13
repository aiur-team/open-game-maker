import { expect, it, vi } from 'vitest';
import { schema } from '@ogm/db';
import type { CatalogIndex } from '@ogm/asset-cards';
import { EMPTY_ASSET_SCOPE, type AssetScope } from '@ogm/contracts';

import { createApp } from '../src/app/app.js';
import { assetScopeRoutes, prefix, scopeOptions } from '../src/asset-scope/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

const creator = 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X7';
const other = 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X8';
const game = 'g_01K8Z6Y7X8P9Q0R1S2T3V4W5X9';
const url = `/api/v1/games/${game}/assets/scope`;

it('shows the scope with its options and lets only the editor replace it', async () => {
  const deps = makeDeps();
  installUsers(
    deps,
    [creator, other].map((userId) => ({
      kind: 'user' as const,
      userId,
      email: `${userId}@example.test`,
      displayName: 'Creator',
      platformRole: 'none' as const,
      capability: 'creator' as const,
    })),
  );
  deps.db
    .insert(schema.games)
    .values({
      id: game,
      ownerId: creator,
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
  const pack = (id: string, vendor: string, artist: string, styles: string[], subpacks: string[] = []) => ({
    id,
    vendor,
    title: id,
    counts: { model: 2 },
    artist,
    styles,
    subpacks,
  });
  const index = {
    assets: [
      {
        id: 't1:kenney-castle-kit/walls/wall-a@1',
        pack: { id: 'kenney-castle-kit' },
        previews: { thumb: '/api/catalog/assets/wall/media/thumb' },
      },
      { id: 't1:kenney-castle-kit/towers/tower@1', pack: { id: 'kenney-castle-kit' }, previews: {} },
      {
        id: 't1:kenney-castle-kit@1',
        cardType: 'collection',
        pack: { id: 'kenney-castle-kit' },
        previews: { sheet: '/api/catalog/assets/kit/media/sheet' },
      },
    ],
    packs: [
      pack(
        'kenney-castle-kit',
        'kenney',
        'kenney',
        ['chunky-low-poly', 'kenney-lowpoly-3d'],
        ['kenney-castle-kit/walls'],
      ),
      pack('kenney-tiny-dungeon', 'Kenney', 'kenney', ['kenney-tiny']),
      pack('kaykit-dungeon-pack', 'kaykit', 'kaykit', ['kaykit']),
    ],
  } as unknown as CatalogIndex;
  let stored: AssetScope = EMPTY_ASSET_SCOPE;
  const execute = vi.fn(async (op: { scope?: AssetScope }) => {
    if (op.scope) stored = op.scope;
    return { ok: true as const, sha: 'commit', allowlist: { version: 1 as const, assets: [] }, scope: stored };
  });
  const app = createApp(deps);
  app.route(
    prefix,
    assetScopeRoutes(
      async () => index,
      () => ({ execute }),
    ),
  );
  const put = (user: string, scope: unknown) =>
    app.request(url, {
      method: 'PUT',
      headers: { ...asUser(user), 'content-type': 'application/json' },
      body: JSON.stringify({ scope }),
    });

  expect((await app.request(url)).status).toBe(401);
  const shown = await app.request(url, { headers: asUser(creator) });
  expect(shown.status).toBe(200);
  const view = (await shown.json()) as Record<string, unknown>;
  expect(view).toMatchObject({
    gameSlug: 'sample',
    scope: EMPTY_ASSET_SCOPE,
    resolved: { packs: ['kaykit-dungeon-pack', 'kenney-castle-kit', 'kenney-tiny-dungeon'] },
    artists: [
      { id: 'kaykit', label: 'KayKit', packs: 1, assets: 2 },
      { id: 'kenney', label: 'Kenney', packs: 2, assets: 4 },
    ],
    styles: [
      { id: 'chunky-low-poly', label: 'Chunky low poly', packs: 1, assets: 2 },
      { id: 'kaykit', label: 'KayKit Complete', packs: 1, assets: 2 },
      { id: 'kenney-lowpoly-3d', label: 'Kenney low-poly 3D', packs: 1, assets: 2 },
      { id: 'kenney-tiny', label: 'Kenney Tiny', packs: 1, assets: 2 },
    ],
  });
  expect((view.packs as { id: string }[]).find((item) => item.id === 'kenney-castle-kit')).toMatchObject({
    subpacks: [{ id: 'kenney-castle-kit/walls', label: 'walls', assets: 1 }],
    previews: { sheet: '/api/catalog/assets/kit/media/sheet' },
  });
  expect(execute).toHaveBeenCalledWith(expect.objectContaining({ includeScope: true, gameId: game }));

  const kenney3d: AssetScope = {
    ...EMPTY_ASSET_SCOPE,
    include: { ...EMPTY_ASSET_SCOPE.include, artists: ['kenney'], styles: ['kenney-lowpoly-3d'] },
  };
  expect((await put(other, kenney3d)).status).toBe(404);
  expect((await put(creator, { ...kenney3d, extra: true })).status).toBe(400);
  const typo = await put(creator, { ...kenney3d, include: { ...kenney3d.include, artists: ['kenny'] } });
  expect(typo.status).toBe(400);
  expect(await typo.json()).toEqual({ error: 'unknown_scope_id', ids: ['kenny'] });
  expect(execute.mock.calls.some(([op]) => op.scope)).toBe(false);

  const saved = await put(creator, kenney3d);
  expect(saved.status).toBe(200);
  expect(await saved.json()).toMatchObject({ scope: kenney3d, resolved: { packs: ['kenney-castle-kit'] } });
  expect(execute).toHaveBeenLastCalledWith({
    kind: 'update_asset_allowlist',
    gameId: game,
    additions: [],
    removals: [],
    includeScope: true,
    scope: kenney3d,
  });
});

// The first visit to the scope screen counts every sub-pack's assets on the API's event loop. The real library
// (hundreds of thousands of assets, ~300 sub-packs) took 189 s and stalled every other request (#2382, 2026-12-11).
it('counts sub-pack assets across a full-size library without stalling the API', () => {
  const packs = Array.from({ length: 100 }, (_, p) => ({
    id: `pack-${p}`,
    vendor: 'Kenney',
    title: `pack-${p}`,
    counts: { model: 1 },
    artist: 'kenney',
    styles: [],
    subpacks: Array.from({ length: 10 }, (_, s) => `pack-${p}/kit-${s}`),
  }));
  const assets = Array.from({ length: 200_000 }, (_, i) => {
    const p = i % 100;
    return { id: `t1:pack-${p}/kit-${i % 10}/models/item-${i}@1`, pack: { id: `pack-${p}` }, previews: {} };
  });
  // Nested and '@'-terminated sub-pack ids still count; a collection card never does.
  packs[0]!.subpacks.push('pack-0/kit-0/models');
  assets.push({ id: 't1:pack-0/kit-1@1', pack: { id: 'pack-0' }, previews: {} }, {
    id: 't1:pack-0/kit-2/x@1',
    cardType: 'collection',
    pack: { id: 'pack-0' },
    previews: {},
  } as never);
  const started = performance.now();
  const options = scopeOptions({ assets, packs } as unknown as CatalogIndex);
  expect(performance.now() - started).toBeLessThan(5_000);
  const counts = new Map(options.packs.flatMap((pack) => pack.subpacks.map((item) => [item.id, item.assets])));
  expect(counts.get('pack-0/kit-0')).toBe(2_000);
  expect(counts.get('pack-0/kit-0/models')).toBe(2_000);
  expect(counts.get('pack-0/kit-1')).toBe(1);
  expect(counts.get('pack-0/kit-2')).toBe(0);
  expect(counts.get('pack-37/kit-7')).toBe(2_000);
});
