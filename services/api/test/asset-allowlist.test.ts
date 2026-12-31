import { expect, it, vi } from 'vitest';
import { schema } from '@ogm/db';
import type { CatalogIndex } from '@ogm/asset-cards';
import { GitHubRequestError } from '../../commit/src/github-request.js';
import type { OperationContext } from '../../commit/src/ops/context.js';
import { updateAssetAllowlist } from '../../commit/src/ops/update-asset-allowlist.js';

import { createApp } from '../src/app/app.js';
import { allowlistRoutes, prefix } from '../src/asset-allowlist/routes.js';
import { CommitUnavailable, type CommitClient } from '../src/releases/commit-client.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

const creator = 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X7';
const other = 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X8';
const game = 'g_01K8Z6Y7X8P9Q0R1S2T3V4W5X9';
const url = `/api/v1/games/${game}/assets/allowlist`;

it('keeps game editor access, used-in data, and the asset decision views consistent', async () => {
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
    pack: { id: 'pack' },
    rights: { uses: ['in-game'] },
    usedIn: [
      { game: 'sample', file: 'src/a.ts', line: 1 },
      { game: 'other', file: 'src/b.ts', line: 2 },
    ],
  };
  const index = {
    assets: [
      asset,
      { ...asset, id: 'generated', aiGenerated: true },
      { ...asset, id: 'reference-only', rights: { uses: ['style-reference'] } },
    ],
    packs: [],
  } as unknown as CatalogIndex;
  const execute = vi.fn<CommitClient['execute']>(async () => ({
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
  expect((await post(creator, ['reference-only'])).status).toBe(400);
  expect(
    (
      await app.request(`/api/v1/games/${game}/assets/decisions`, {
        method: 'PATCH',
        headers: { ...asUser(creator), 'content-type': 'application/json' },
        body: JSON.stringify({ ids: ['reference-only'], state: 'allowed' }),
      })
    ).status,
  ).toBe(400);

  expect(execute).not.toHaveBeenCalled();
  expect((await post(creator, ['asset-a'])).status).toBe(200);
  expect(execute).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: 'update_asset_allowlist',
      gameId: game,
      additions: [{ id: 'asset-a', addedBy: creator }],
      removals: [],
      restore: ['asset-a'],
      decisions: [
        expect.objectContaining({ id: 'asset-a', state: 'allowed', decidedBy: creator, at: expect.any(String) }),
      ],
    }),
  );
  const dislike = (user: string, ids: string[]) =>
    app.request(`${url}/dislikes`, {
      method: 'POST',
      headers: { ...asUser(user), 'content-type': 'application/json' },
      body: JSON.stringify({ ids, note: 'Too large', source: 'Game assets' }),
    });
  expect((await dislike(other, ['asset-a'])).status).toBe(404);
  expect((await dislike(creator, ['missing'])).status).toBe(400);
  expect((await dislike(creator, ['asset-a', 'asset-a'])).status).toBe(200);
  const operation = execute.mock.lastCall?.[0];
  expect(operation?.kind).toBe('update_asset_allowlist');
  const dislikeTime = operation?.kind === 'update_asset_allowlist' ? operation.dislikes?.[0]?.at : undefined;
  expect(execute).toHaveBeenLastCalledWith(
    expect.objectContaining({
      dislikes: [{ id: 'asset-a', at: expect.any(String), note: 'Too large', source: 'Game assets' }],
      decisions: [{ id: 'asset-a', at: dislikeTime, state: 'disliked', decidedBy: creator, note: 'Too large' }],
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
  expect(execute).toHaveBeenLastCalledWith(
    expect.objectContaining({
      kind: 'update_asset_allowlist',
      gameId: game,
      additions: [],
      removals: ['asset-a'],
      decisions: [
        expect.objectContaining({ id: 'asset-a', state: 'not-yet', decidedBy: creator, at: expect.any(String) }),
      ],
    }),
  );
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
  index.assets.push({
    ...asset,
    id: atlasSprite,
    pack: { id: atlas },
    aiGenerated: true,
  } as CatalogIndex['assets'][number]);
  expect(
    (
      await app.request(`${url}/rules`, {
        method: 'PATCH',
        headers: { ...asUser(creator), 'content-type': 'application/json' },
        body: JSON.stringify({ restore: [atlasSprite] }),
      })
    ).status,
  ).toBe(200);
  expect(execute).toHaveBeenLastCalledWith(
    expect.objectContaining({
      restore: [atlasSprite],
      decisions: [expect.objectContaining({ id: atlasSprite, state: 'not-yet', decidedBy: creator })],
    }),
  );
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

  const files = new Map([
    [
      'games/sample/assets.pack-rules.json',
      JSON.stringify({ version: 1, packs: [{ id: atlas, addedBy: creator }], excluded: [] }),
    ],
  ]);
  const request = vi.fn(async (route: string, args: Record<string, unknown> = {}) => {
    if (route.includes('/git/ref/')) return { data: { object: { sha: 'base' } } };
    if (route.includes('/contents/')) {
      const content = files.get(String(args.path));
      if (!content) throw new GitHubRequestError('missing', 404);
      return { data: { encoding: 'base64', content: Buffer.from(content).toString('base64') } };
    }
    if (route.includes('/git/commits/{commit_sha}')) return { data: { tree: { sha: 'tree' } } };
    if (route.includes('/git/trees')) {
      for (const { path, content } of args.tree as { path: string; content: string }[]) files.set(path, content);
      return { data: { sha: 'tree2' } };
    }
    if (route.endsWith('/git/commits')) return { data: { sha: 'commit' } };
    if (route.includes('/git/refs/')) return { data: {} };
    throw new Error(`unexpected ${route}`);
  });
  const context = {
    repos: { resolve: async () => ({ owner: 'example', name: 'repo', visibility: 'private', path: 'games/sample' }) },
    app: { forOwner: async () => ({ request }), identity: async () => ({ name: 'bot', email: 'bot@example.test' }) },
    gate: { evaluate: async () => ({ allowed: true, reasons: [] }) },
  } as unknown as OperationContext;
  execute.mockImplementation((op) => {
    if (op.kind !== 'update_asset_allowlist') throw new Error('unexpected operation');
    return updateAssetAllowlist(op, context);
  });
  const decisionsUrl = `/api/v1/games/${game}/assets/decisions?id=${encodeURIComponent(atlasSprite)}`;
  const read = async (path: string) => (await app.request(path, { headers: asUser(creator) })).json();
  expect((await dislike(creator, [atlasSprite])).status).toBe(200);
  expect(await read(url)).toMatchObject({
    dislikes: [{ id: atlasSprite, note: 'Too large', source: 'Game assets' }],
    packRules: { excluded: [atlasSprite] },
  });
  expect(await read(decisionsUrl)).toMatchObject({
    assets: [{ id: atlasSprite, state: 'disliked', decidedBy: creator }],
  });
  expect(
    (
      await app.request(`${url}/rules`, {
        method: 'PATCH',
        headers: { ...asUser(creator), 'content-type': 'application/json' },
        body: JSON.stringify({ restore: [atlasSprite] }),
      })
    ).status,
  ).toBe(200);
  expect(await read(url)).toMatchObject({ dislikes: [], packRules: { excluded: [] }, allowlist: { assets: [] } });
  expect(await read(decisionsUrl)).toMatchObject({ assets: [{ id: atlasSprite, state: 'allowed' }] });
});
