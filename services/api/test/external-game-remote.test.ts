import { randomUUID } from 'node:crypto';

import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';

import { createGameRow } from '../src/games/games.js';
import { X, seededApp } from './admin-fixture.js';
import { asUser } from './helpers.js';

const imported = 'a'.repeat(40);
const current = 'b'.repeat(40);
const latest = 'c'.repeat(40);

async function fixture() {
  const { app, deps } = await seededApp();
  const game = createGameRow(deps.db, {
    ownerId: X.creator.userId,
    title: 'Imported game',
    repoVisibility: 'private',
    repository: { owner: 'alice', name: 'game' },
  });
  const id = `imp_${randomUUID()}`;
  deps.db
    .insert(schema.gameImports)
    .values({
      id,
      requestedBy: X.admin.userId,
      idempotencyKey: 'remote-fixture',
      request: { upstreamUrl: 'https://github.com/upstream/example', slug: 'game', title: game.title },
      revision: 1,
      view: {
        schemaVersion: 1,
        id,
        revision: 1,
        attempt: 1,
        status: 'complete',
        currentStage: 'complete',
        source: { repository: 'upstream/example', id: 123, revision: imported },
        target: { repository: 'alice/game', visibility: 'private', id: 456, revision: 'd'.repeat(40) },
        blockers: [],
        receipts: [],
        gameId: game.id,
        cancelRequested: false,
        updatedAt: '2026-12-15T12:00:00.000Z',
      },
    })
    .run();
  return { app, deps, game, path: `/api/v1/games/${game.id}/upstream-update` };
}

afterEach(() => vi.unstubAllGlobals());

it('checks the recorded remote identities without relying on a local checkout', async () => {
  const { app, deps, game, path } = await fixture();
  const fetcher = vi.fn(async () =>
    Response.json({ status: 'available', currentRevision: current, upstreamRevision: latest }),
  );
  vi.stubGlobal('fetch', fetcher);
  const response = await app.request(path, { headers: asUser(X.creator.userId) });
  expect(await response.json()).toEqual({ status: 'available', currentRevision: current, upstreamRevision: latest });
  expect(fetcher).toHaveBeenCalledOnce();
  const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe(`${deps.config.commitInternalUrl}/internal/external-games/${game.id}/update`);
  expect(init.method).toBe('POST');
  expect(init.headers).toEqual({
    authorization: `Bearer ${deps.config.commitServiceToken}`,
    'content-type': 'application/json',
  });
  expect(JSON.parse(String(init.body))).toEqual({
    upstream: 'upstream/example',
    sourceId: 123,
    targetId: 456,
    importedRevision: imported,
  });
  expect((await app.request(path, { headers: asUser(X.player.userId) })).status).toBe(404);
  expect(fetcher).toHaveBeenCalledOnce();
});

it('does not treat an installation connection as proof of private repository access', async () => {
  const { app, deps, path } = await fixture();
  deps.db
    .insert(schema.githubConnections)
    .values({
      userId: X.creator.userId,
      login: 'upstream',
      installationId: '42',
      connectedAt: '2026-12-15T12:00:00.000Z',
    })
    .run();
  const revalidate = vi.fn(async () => 'upstream' as string | null);
  deps.registry.githubInstallations = { loginFor: vi.fn(), revalidate };
  const fetcher = vi.fn(async () => Response.json({ status: 'unknown' }));
  vi.stubGlobal('fetch', fetcher);
  await app.request(path, { headers: asUser(X.creator.userId) });
  expect(JSON.parse(String((fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].body))).not.toHaveProperty(
    'allowPrivate',
  );
  expect(revalidate).not.toHaveBeenCalled();
});

it('reports an unavailable or malformed remote check as a failure', async () => {
  const { app, path } = await fixture();
  const fetcher = vi.fn(async () => new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', fetcher);
  expect((await app.request(path, { headers: asUser(X.creator.userId) })).status).toBe(503);
  fetcher.mockResolvedValueOnce(
    Response.json({ status: 'available', currentRevision: 'bad', upstreamRevision: latest }),
  );
  expect((await app.request(path, { headers: asUser(X.creator.userId) })).status).toBe(503);
});
