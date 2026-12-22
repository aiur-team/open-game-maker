import { expect, it, vi } from 'vitest';
import type { CatalogIndex } from '@ogm/asset-cards';
import { schema } from '@ogm/db';
import type { CommitResult } from '@ogm/contracts';

import { createApp } from '../src/app/app.js';
import { allowlistRoutes, prefix } from '../src/asset-allowlist/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

it('logs the commit gate reason when adding an asset to a game is refused', async () => {
  const deps = makeDeps();
  const userId = 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X7';
  const gameId = 'g_01K8Z6Y7X8P9Q0R1S2T3V4W5X9';
  installUsers(deps, [
    {
      kind: 'user',
      userId,
      email: 'creator@example.test',
      displayName: 'Creator',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  deps.db
    .insert(schema.games)
    .values({
      id: gameId,
      ownerId: userId,
      slug: 'sample',
      githubOwner: 'example',
      githubRepo: 'repo',
      githubPath: 'games/sample',
      title: 'Sample',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: '2026-12-20T00:00:00.000Z',
    })
    .run();
  const index = {
    assets: [{ id: 'asset-a', pack: { id: 'pack' }, rights: { uses: ['in-game'] } }],
    packs: [],
  } as unknown as CatalogIndex;
  const refusal = {
    ok: false,
    verdict: { allowed: false, reasons: [{ code: 'denylist', detail: 'gate error: UnsafePathError' }] },
  } satisfies CommitResult;
  const app = createApp(deps);
  app.route(
    prefix,
    allowlistRoutes(
      async () => index,
      () => ({ execute: vi.fn(async () => refusal) }),
    ),
  );
  const response = await app.request(`/api/v1/games/${gameId}/assets/allowlist`, {
    method: 'POST',
    headers: { ...asUser(userId), 'content-type': 'application/json' },
    body: JSON.stringify({ ids: ['asset-a'], note: 'private selection note' }),
  });

  expect(response.status).toBe(403);
  expect(await response.json()).toEqual(refusal);
  expect(deps.lines).toContainEqual({
    event: 'asset_allowlist_refused',
    gameId,
    reasons: refusal.verdict.reasons,
  });
  expect(JSON.stringify(deps.lines)).not.toContain('private selection note');
});
