import { expect, it, vi } from 'vitest';
import { schema } from '@ogm/db';
import type { CatalogIndex } from '@ogm/asset-cards';

import { createApp } from '../src/app/app.js';
import { allowlistRoutes, prefix } from '../src/asset-allowlist/routes.js';
import { CommitUnavailable } from '../src/releases/commit-client.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

const creator = 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X7';
const other = 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X8';
const game = 'g_01K8Z6Y7X8P9Q0R1S2T3V4W5X9';
const url = `/api/v1/games/${game}/assets/allowlist`;

it('allows only the game editor to add catalogue assets and reads used-in data', async () => {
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
  const now = '2026-11-01T00:00:00.000Z';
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
      createdAt: now,
    })
    .run();
  const asset = {
    id: 'asset-a',
    title: 'A',
    kind: 'sprite',
    rights: { uses: ['in-game'] },
    usedIn: [
      { game: 'sample', file: 'src/a.ts', line: 1 },
      { game: 'other', file: 'src/b.ts', line: 2 },
    ],
  };
  const index = {
    assets: [asset, { ...asset, id: 'generated', aiGenerated: true }],
    packs: [],
  } as unknown as CatalogIndex;
  const execute = vi.fn(async () => ({
    ok: true as const,
    sha: 'commit',
    allowlist: { version: 1 as const, assets: [{ id: 'asset-a', addedBy: creator }] },
  }));
  const app = createApp(deps);
  app.route(
    prefix,
    allowlistRoutes(
      async () => index,
      () => ({ execute }),
    ),
  );
  const post = (user: string, ids: string[]) =>
    app.request(url, {
      method: 'POST',
      headers: { ...asUser(user), 'content-type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
  expect((await app.request(url)).status).toBe(401);
  expect((await post(other, ['asset-a'])).status).toBe(404);
  expect((await post(creator, ['missing'])).status).toBe(400);

  expect(execute).not.toHaveBeenCalled();
  expect((await post(creator, ['asset-a'])).status).toBe(200);
  expect(execute).toHaveBeenCalledWith({
    kind: 'update_asset_allowlist',
    gameId: game,
    additions: [{ id: 'asset-a', addedBy: creator }],
    removals: [],
  });
  const dislike = (user: string, ids: string[]) =>
    app.request(`${url}/dislikes`, {
      method: 'POST',
      headers: { ...asUser(user), 'content-type': 'application/json' },
      body: JSON.stringify({ ids, note: 'Too large', source: 'Game assets' }),
    });
  expect((await dislike(other, ['asset-a'])).status).toBe(404);
  expect((await dislike(creator, ['missing'])).status).toBe(400);
  expect((await dislike(creator, ['asset-a', 'asset-a'])).status).toBe(200);
  expect(execute).toHaveBeenLastCalledWith(
    expect.objectContaining({
      dislikes: [{ id: 'asset-a', at: expect.any(String), note: 'Too large', source: 'Game assets' }],
    }),
  );
  const remove = (user: string, ids: string[]) =>
    app.request(url, {
      method: 'DELETE',
      headers: { ...asUser(user), 'content-type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
  expect((await app.request(url, { method: 'DELETE' })).status).toBe(401);
  expect((await remove(other, ['asset-a'])).status).toBe(404);
  expect((await remove(creator, [])).status).toBe(400);
  expect((await remove(creator, ['asset-a'])).status).toBe(200);
  expect(execute).toHaveBeenLastCalledWith({
    kind: 'update_asset_allowlist',
    gameId: game,
    additions: [],
    removals: ['asset-a'],
  });
  const atlas = 'angais-pixel-art-atlas';
  index.packs.push({ id: atlas } as CatalogIndex['packs'][number]);
  index.atlas = {
    root: 'fixture',
    cards: {
      collections: {
        't1:angais-pixel-art-atlas@1.4m': { status: 'published', resolved: { rights: { uses: ['in-game'] } } },
      },
    },
  } as unknown as CatalogIndex['atlas'];
  const patchRules = (user: string) =>
    app.request(`${url}/rules`, {
      method: 'PATCH',
      headers: { ...asUser(user), 'content-type': 'application/json' },
      body: JSON.stringify({ packAdditions: [atlas] }),
    });
  expect((await patchRules(other)).status).toBe(404);
  expect((await patchRules(creator)).status).toBe(200);
  expect(execute).toHaveBeenLastCalledWith(
    expect.objectContaining({ packAdditions: [{ id: atlas, addedBy: creator }] }),
  );
  const atlasSprite = `t1:${atlas}/sprites/1@1.4m`;
  index.assets.push({ ...asset, id: atlasSprite, aiGenerated: true } as CatalogIndex['assets'][number]);
  expect((await post(creator, [atlasSprite])).status).toBe(200);
  expect(execute).toHaveBeenLastCalledWith(expect.objectContaining({ restore: [atlasSprite] }));
  expect((await remove(creator, [atlasSprite])).status).toBe(200);
  expect(execute).toHaveBeenLastCalledWith(expect.objectContaining({ exclusions: [atlasSprite] }));
  // A game whose code uses catalogue assets shows them even with no allowlist file (#2095).
  const usedHere = { game: 'sample', file: 'src/c.ts', line: 3 };
  const usedElsewhere = { game: 'other', file: 'src/d.ts', line: 4 };
  index.assets.push(
    { ...asset, id: 'used-here', usedIn: [usedHere, usedElsewhere] } as CatalogIndex['assets'][number],
    { ...asset, id: 'used-elsewhere', usedIn: [usedElsewhere] } as CatalogIndex['assets'][number],
    { ...asset, id: 'used-collection', cardType: 'collection', usedIn: [usedHere] } as CatalogIndex['assets'][number],
  );
  index.usedIn = new Map([
    ['asset-a', asset.usedIn],
    ['used-here', [usedHere, usedElsewhere]],
    ['used-elsewhere', [usedElsewhere]],
    ['used-collection', [usedHere]],
    ['t3:sample/uncarded', [usedHere]],
  ]);
  const listed = await (await app.request(url, { headers: asUser(creator) })).json();
  // Used assets stay out of `assets`, so the New Game adjust step and Add picker still read it as the allowlist.
  expect(listed.assets).toEqual([
    expect.objectContaining({ id: 'asset-a', asset: expect.objectContaining({ usedIn: [asset.usedIn[0]] }) }),
  ]);
  expect(listed.used).toEqual([expect.objectContaining({ id: 'used-here', usedIn: [usedHere] })]);
  expect((await post(creator, ['generated'])).status).toBe(200);
  execute.mockRejectedValueOnce(new CommitUnavailable('offline'));
  expect((await app.request(url, { headers: asUser(creator) })).status).toBe(502);
  execute.mockRejectedValueOnce(new CommitUnavailable('offline'));
  expect((await post(creator, ['asset-a'])).status).toBe(502);
  execute.mockRejectedValueOnce(new CommitUnavailable('offline'));
  expect((await remove(creator, ['asset-a'])).status).toBe(502);
});
