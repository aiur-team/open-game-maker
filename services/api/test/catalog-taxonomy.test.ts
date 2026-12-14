import { mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import {
  buildIndex,
  INDEX_PATH,
  openPublishedCatalog,
  writeCatalogSnapshot,
  writeIndex,
  type CatalogIndex,
} from '@ogm/asset-cards';
import { afterEach, expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import { allowlistRoutes, prefix } from '../src/asset-allowlist/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it.each([false, true])('serves scoped taxonomy (SQLite: %s)', checkScopedTaxonomy, 60_000);

async function checkScopedTaxonomy(published: boolean) {
  const creator = 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X7';
  const other = 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X8';
  const game = 'g_01K8Z6Y7X8P9Q0R1S2T3V4W5X9';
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
  const asset = {
    title: 'Asset',
    kind: 'sprite',
    style: 'pixel-art',
    license: 'CC0-1.0',
    rights: { uses: ['in-game'] },
    pack: { id: 'pack' },
    previews: {},
    tags: [],
    usedIn: [],
    clips: [],
  };
  const catalog = {
    assets: [
      {
        ...asset,
        id: 'one',
        usedIn: [
          { game: 'sample', file: 'scene.ts', line: 4 },
          { game: 'other-game', file: 'private.ts', line: 8 },
        ],
      },
      { ...asset, id: 'two' },
      { ...asset, id: 'three', pack: { id: 'other' } },
    ],
    packs: [],
    catalogPackCount: 0,
    generation: 'fixture',
    recovered: new Map(),
    toolRecoveryInputs: [],
    uncardedRoots: [],
  } as unknown as CatalogIndex;
  const execute = vi.fn(async () => ({
    ok: true as const,
    sha: 'commit',
    allowlist: { version: 1 as const, assets: [{ id: 'three', addedBy: creator }] },
    packRules: { version: 1 as const, packs: [{ id: 'pack', addedBy: creator }], excluded: ['two'] },
    decisions: {
      version: 1 as const,
      assets: [
        {
          id: 'two',
          state: 'disliked' as const,
          at: '2026-12-11T20:00:00.000Z',
          decidedBy: creator,
          note: 'Too loud',
          sourceCard: 'review-42',
        },
        {
          id: 'one',
          state: 'disliked' as const,
          at: '2026-12-11T20:00:00.000Z',
          decidedBy: creator,
          note: 'Wrong tone',
          sourceCard: 'review-42',
        },
      ],
    },
  }));
  const root = published ? mkdtempSync(join(tmpdir(), 'catalog-taxonomy-published-')) : undefined;
  if (root) roots.push(root);
  const publish = async () => {
    if (!root) return catalog;
    const index = await buildIndex(root);
    await writeIndex(root, index);
    await writeCatalogSnapshot(root, catalog, index, Date.now());
    const snapshot = openPublishedCatalog(root);
    expect(snapshot?.assets).toEqual([]);
    snapshot!.usedIn = new Map(catalog.assets.map(({ id, usedIn }) => [id, usedIn]));
    return snapshot!;
  };
  let source = await publish();
  const app = createApp(deps);
  app.route(
    prefix,
    allowlistRoutes(
      async () => source,
      () => ({ execute }),
    ),
  );
  const url = `/api/v1/games/${game}/assets/taxonomy`;
  expect((await app.request(url)).status).toBe(401);
  expect((await app.request(url, { headers: asUser(other) })).status).toBe(404);
  const response = await app.request(url, { headers: asUser(creator) });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ scope: 'allowed', total: 2, version: 1 });
  const all = await app.request(`${url}?scope=all`, { headers: asUser(creator) });
  expect(await all.json()).toMatchObject({ scope: 'all', total: 3 });
  const disliked = await app.request(`${url}?scope=all&state=disliked`, { headers: asUser(creator) });
  expect(await disliked.json()).toMatchObject({ scope: 'all', total: 1 });
  const notYet = await app.request(`${url}?scope=all&state=not-yet`, { headers: asUser(creator) });
  expect(await notYet.json()).toMatchObject({ scope: 'all', total: 0 });
  const allowedState = await app.request(`${url}?scope=all&state=allowed`, { headers: asUser(creator) });
  expect(await allowedState.json()).toMatchObject({ scope: 'all', total: 2 });
  const concurrent = await Promise.all([
    app.request(`${url}?scope=all&license=CC0-1.0`, { headers: asUser(creator) }),
    app.request(`${url}?scope=allowed&license=CC0-1.0`, { headers: asUser(creator) }),
  ]);
  expect(concurrent.map((response) => response.status)).toEqual([200, 200]);
  expect((await app.request(`${url}?view=unknown`, { headers: asUser(creator) })).status).toBe(400);
  const branch = `${url}/assets?type=visual&look=pixel-art&family=pixel-art&content=unknown&pack=pack`;
  expect((await app.request(branch, { headers: asUser(other) })).status).toBe(404);
  const [firstPage, parallelPage] = await Promise.all([
    app.request(`${branch}&scope=all&limit=1`, { headers: asUser(creator) }),
    app.request(`${branch}&scope=all&limit=2`, { headers: asUser(creator) }),
  ]);
  expect(parallelPage.status).toBe(200);
  expect(await parallelPage.json()).toMatchObject({ assets: [{ id: 'one' }, { id: 'two' }] });
  expect(firstPage.status).toBe(200);
  const firstBody = (await firstPage.json()) as {
    assets: { id: string; usedIn: { game: string; file: string; line: number }[] }[];
    nextCursor: string;
  };
  expect(firstBody.assets.map(({ id }) => id)).toEqual(['one']);
  expect(firstBody.assets[0]?.usedIn).toEqual([{ game: 'sample', file: 'scene.ts', line: 4 }]);
  expect(firstBody.nextCursor).toBeTruthy();
  const secondPage = await app.request(`${branch}&scope=all&limit=1&cursor=${firstBody.nextCursor}`, {
    headers: asUser(creator),
  });
  expect(await secondPage.json()).toMatchObject({ assets: [{ id: 'two' }], nextCursor: null });
  const allowedPage = await app.request(branch, { headers: asUser(creator) });
  expect(await allowedPage.json()).toMatchObject({ assets: [{ id: 'one' }], nextCursor: null });
  const dislikedPage = await app.request(`${branch}&scope=all&state=disliked`, { headers: asUser(creator) });
  expect(await dislikedPage.json()).toMatchObject({ assets: [{ id: 'two' }], nextCursor: null });
  const sidePage = await app.request(`${branch}&scope=all&view=side`, { headers: asUser(creator) });
  expect(await sidePage.json()).toMatchObject({ assets: [], nextCursor: null });
  expect(
    (
      await app.request(`${branch}&scope=all&state=disliked&cursor=${firstBody.nextCursor}`, {
        headers: asUser(creator),
      })
    ).status,
  ).toBe(409);
  catalog.assets.push({
    ...asset,
    id: 'track',
    kind: 'music',
    genres: ['ambient'],
    pack: { id: 'audio' },
  } as unknown as CatalogIndex['assets'][number]);
  source = await publish();
  const audio = await app.request(`${url}/assets?scope=all&type=audio&audioKind=music&audioStyle=ambient&pack=audio`, {
    headers: asUser(creator),
  });
  expect(await audio.json()).toMatchObject({ assets: [{ id: 'track' }], nextCursor: null });
  const decisionUrl = `/api/v1/games/${game}/assets/decisions`;
  expect((await app.request(`${decisionUrl}?id=one`, { headers: asUser(other) })).status).toBe(404);
  const states = await app.request(`${decisionUrl}?id=one&id=two`, { headers: asUser(creator) });
  expect(await states.json()).toMatchObject({
    assets: [
      { id: 'one', state: 'allowed', at: null },
      { id: 'two', state: 'disliked', at: '2026-12-11T20:00:00.000Z', note: 'Too loud', sourceCard: 'review-42' },
    ],
  });
  const decision = await app.request(decisionUrl, {
    method: 'PATCH',
    headers: { ...asUser(creator), 'content-type': 'application/json' },
    body: JSON.stringify({ ids: ['one'], state: 'disliked', note: 'Wrong tone', sourceCard: 'review-42' }),
  });
  expect(decision.status).toBe(200);
  expect(await decision.json()).toMatchObject({
    assets: [{ id: 'one', state: 'disliked', at: '2026-12-11T20:00:00.000Z', sourceCard: 'review-42' }],
  });
  expect(execute).toHaveBeenLastCalledWith(
    expect.objectContaining({
      removals: ['one'],
      exclusions: ['one'],
      decisions: [
        expect.objectContaining({
          id: 'one',
          state: 'disliked',
          note: 'Wrong tone',
          sourceCard: 'review-42',
          at: expect.any(String),
        }),
      ],
    }),
  );
  // A completed decision changes both the allowed selection and the cached
  // state-filtered trees on the next request.
  execute.mockResolvedValue({
    ok: true,
    sha: 'next-commit',
    allowlist: { version: 1, assets: [{ id: 'three', addedBy: creator }] },
    packRules: { version: 1, packs: [{ id: 'pack', addedBy: creator }], excluded: ['one', 'two'] },
    decisions: {
      version: 1,
      assets: [
        {
          id: 'two',
          state: 'disliked',
          at: '2026-12-11T20:00:00.000Z',
          decidedBy: creator,
          note: 'Too loud',
          sourceCard: 'review-42',
        },
        {
          id: 'one',
          state: 'disliked',
          at: '2026-12-11T20:00:00.000Z',
          decidedBy: creator,
          note: 'Wrong tone',
          sourceCard: 'review-42',
        },
      ],
    },
  });
  expect(await (await app.request(url, { headers: asUser(creator) })).json()).toMatchObject({ total: 1 });
  expect(
    await (await app.request(`${url}?scope=all&state=disliked`, { headers: asUser(creator) })).json(),
  ).toMatchObject({ total: 2 });
  expect(
    await (await app.request(`${branch}&scope=all&state=disliked`, { headers: asUser(creator) })).json(),
  ).toMatchObject({
    assets: [{ id: 'one' }, { id: 'two' }],
  });
  execute.mockResolvedValueOnce({
    ok: true,
    sha: 'restored',
    allowlist: {
      version: 1,
      assets: [
        { id: 'three', addedBy: creator },
        { id: 'one', addedBy: creator },
      ],
    },
    packRules: { version: 1, packs: [{ id: 'pack', addedBy: creator }], excluded: ['two'] },
    decisions: {
      version: 1,
      assets: [
        {
          id: 'two',
          state: 'disliked',
          at: '2026-12-11T20:00:00.000Z',
          decidedBy: creator,
          note: 'Too loud',
          sourceCard: 'review-42',
        },
        {
          id: 'one',
          state: 'allowed',
          at: '2026-12-11T21:00:00.000Z',
          decidedBy: creator,
          note: 'Fits now',
          sourceCard: 'review-43',
        },
      ],
    },
  } as unknown as Awaited<ReturnType<typeof execute>>);
  const restored = await app.request(decisionUrl, {
    method: 'PATCH',
    headers: { ...asUser(creator), 'content-type': 'application/json' },
    body: JSON.stringify({ ids: ['one'], state: 'allowed', note: 'Fits now', sourceCard: 'review-43' }),
  });
  expect(restored.status).toBe(200);
  expect(await restored.json()).toMatchObject({ assets: [{ id: 'one', state: 'allowed', sourceCard: 'review-43' }] });
  expect(execute).toHaveBeenLastCalledWith(
    expect.objectContaining({
      additions: [{ id: 'one', addedBy: creator, note: 'Fits now' }],
      removals: [],
      restore: ['one'],
      decisions: [expect.objectContaining({ id: 'one', state: 'allowed', sourceCard: 'review-43' })],
    }),
  );
  const oldDislike = { id: 'two', at: '2026-12-10T20:00:00.000Z', source: 'Game assets', note: 'Old rating' };
  const snapshot = await execute();
  execute.mockResolvedValue({
    ...snapshot,
    decisions: { version: 1, assets: [] },
    dislikes: [oldDislike],
  } as typeof snapshot);
  const fallback = await app.request(`${decisionUrl}?id=two`, { headers: asUser(creator) });
  expect(await fallback.json()).toMatchObject({
    assets: [
      { id: 'two', state: 'disliked', at: oldDislike.at, note: oldDislike.note, decidedBy: null, sourceCard: null },
    ],
  });
  const legacyPage = await app.request(`${branch}&scope=all&state=disliked`, { headers: asUser(creator) });
  expect(await legacyPage.json()).toMatchObject({ assets: [{ id: 'two' }], nextCursor: null });
  if (root) {
    const path = join(root, INDEX_PATH);
    renameSync(path, `${path}.older`);
    execute.mockClear();
    const staleGrant = await app.request(decisionUrl, {
      method: 'PATCH',
      headers: { ...asUser(creator), 'content-type': 'application/json' },
      body: JSON.stringify({ ids: ['one'], state: 'allowed' }),
    });
    expect(staleGrant.status).toBe(503);
    expect(execute).not.toHaveBeenCalled();
    const staleRead = await app.request(`${url}?scope=all`, { headers: asUser(creator) });
    expect(await staleRead.json()).toMatchObject({ total: 4 });
  }
}
