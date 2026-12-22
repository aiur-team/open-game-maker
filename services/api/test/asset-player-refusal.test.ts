import { expect, it, vi } from 'vitest';
import type { CatalogIndex } from '@ogm/asset-cards';
import { EMPTY_ASSET_SCOPE } from '@ogm/contracts';
import { schema } from '@ogm/db';

import { createApp } from '../src/app/app.js';
import { allowlistRoutes, prefix } from '../src/asset-allowlist/routes.js';
import { assetScopeRoutes } from '../src/asset-scope/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

const owner = 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X7';
const player = 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X8';
const qa = 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X6';
const game = 'g_01K8Z6Y7X8P9Q0R1S2T3V4W5X9';

/* The app hides the Assets tile from players and QA (#3645); the API is what keeps them out. */
it.each([
  ['a player who may play it', player],
  ['QA, who may read its builds and reviews', qa],
])('refuses a game’s assets and scope to %s', async (_, viewer) => {
  const deps = makeDeps();
  installUsers(
    deps,
    [owner, player, qa].map((userId) => ({
      kind: 'user' as const,
      userId,
      email: `${userId.toLowerCase()}@example.test`,
      displayName: 'Person',
      platformRole: userId === qa ? ('qa' as const) : ('none' as const),
      capability: userId === owner ? ('creator' as const) : ('player' as const),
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
      visibility: 'listed',
      repoVisibility: 'private',
      createdAt: '2026-12-01T00:00:00.000Z',
    })
    .run();
  const index = { assets: [], packs: [] } as unknown as CatalogIndex;
  const execute = vi.fn(async () => ({
    ok: true as const,
    sha: 'commit',
    allowlist: { version: 1 as const, assets: [] },
    scope: EMPTY_ASSET_SCOPE,
  }));
  const app = createApp(deps);
  for (const routes of [allowlistRoutes, assetScopeRoutes])
    app.route(
      prefix,
      routes(
        async () => index,
        () => ({ execute }),
      ),
    );
  const status = async (user: string, path: string, method = 'GET', body?: unknown) => {
    const init = { method, headers: { ...asUser(user), 'content-type': 'application/json' } };
    return (await app.request(`/api/v1/games/${game}${path}`, body ? { ...init, body: JSON.stringify(body) } : init))
      .status;
  };

  expect(await status(owner, '/assets/allowlist')).toBe(200);
  expect(await status(owner, '/assets/scope')).toBe(200);
  execute.mockClear();
  // 403, not 404: they can see this listed game, so only their role keeps them out.
  expect(await status(viewer, '/assets/allowlist')).toBe(403);
  expect(await status(viewer, '/assets/allowlist', 'POST', { ids: ['asset-a'] })).toBe(403);
  expect(await status(viewer, '/assets/scope')).toBe(403);
  expect(await status(viewer, '/assets/scope', 'PUT', { scope: EMPTY_ASSET_SCOPE })).toBe(403);
  expect(execute).not.toHaveBeenCalled();
});
