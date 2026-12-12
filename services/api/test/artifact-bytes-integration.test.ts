import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { createApp } from '../src/app/app.js';
import routes from '../src/artifacts/routes.js';
import { createApp as createGamesHost } from '../../games-host/src/server.js';
import { ids, insertBuild, setup } from './release-fixtures.js';
import { APP_ORIGIN, signIn } from './auth-helpers.js';
import { makeApp } from './helpers.js';

it('serves authorized build bytes through the host and denies them immediately after revocation', async () => {
  const { deps, source } = setup();
  const buildId = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';
  insertBuild(deps, source, { id: buildId });
  writeFileSync(join(deps.config.gamesRoot, ids.game, buildId, 'game.js'), 'export const ok = true;');
  let signedIn = true;
  deps.registry.principalResolvers = [
    async (c) =>
      signedIn && c.req.header('cookie') === 'session=owner'
        ? { kind: 'user', userId: ids.user, displayName: 'Owner', platformRole: 'none', capability: 'creator' }
        : null,
  ];
  const app = createApp(deps);
  app.route('/api/v1/artifacts', routes);
  const host = createGamesHost({
    root: deps.config.gamesRoot,
    appOrigin: 'https://app.example.test',
    version: 'test',
    workerScript: join(deps.config.gamesRoot, 'unused'),
    artifactProofSecret: deps.config.artifactProofSecret,
    authorize: async (body) => {
      const response = await app.request('/api/v1/artifacts/authorize', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return (await response.json()) as { allowed: boolean };
    },
  });
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (target: URL, init: RequestInit) => {
      calls.push(target.href);
      return host.request(target.href, init);
    }),
  );
  try {
    const headers = { cookie: 'session=owner', 'sec-fetch-site': 'same-origin', 'x-ogm-artifact-request': '1' };
    const path = `/api/v1/artifacts/bytes/${ids.game}/${buildId}/game.js`;
    const responses = await Promise.all(Array.from({ length: 100 }, () => app.request(path, { headers })));
    expect(responses.every((response) => response.status === 200)).toBe(true);
    expect(await responses[0]!.text()).toBe('export const ok = true;');
    expect(calls).toHaveLength(100);
    expect(calls.every((url) => url === `https://games.example.test/h/${ids.game}/${buildId}/game.js`)).toBe(true);
    signedIn = false;
    expect((await app.request(path, { headers })).status).toBe(404);
    expect(calls).toHaveLength(100);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('rejects an actual session cookie after sign-out', async () => {
  const { deps, source } = setup();
  const buildId = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';
  insertBuild(deps, source, { id: buildId });
  const { app } = await makeApp(deps);
  const outbox = () =>
    deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY created_at').all() as { text: string }[];
  const { session } = await signIn(app, outbox, 'kevin@example.com');
  const user = deps.db.select().from(schema.user).where(eq(schema.user.email, 'kevin@example.com')).get()!;
  deps.db.update(schema.games).set({ ownerId: user.id }).where(eq(schema.games.id, ids.game)).run();
  const fetch = vi.fn(async () => new Response('asset'));
  vi.stubGlobal('fetch', fetch);
  try {
    const path = `/api/v1/artifacts/bytes/${ids.game}/${buildId}/game.js`;
    const headers = { cookie: session, 'sec-fetch-site': 'same-origin', 'x-ogm-artifact-request': '1' };
    expect((await app.request(path, { headers })).status).toBe(200);
    expect(
      (await app.request('/auth/sign-out', { method: 'POST', headers: { cookie: session, origin: APP_ORIGIN } }))
        .status,
    ).toBe(200);
    expect((await app.request(path, { headers })).status).toBe(404);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
