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
    async (c) => {
      c.set('sessionId', 'fixture-session');
      return signedIn && c.req.header('cookie') === 'session=owner'
        ? { kind: 'user', userId: ids.user, displayName: 'Owner', platformRole: 'none', capability: 'creator' }
        : null;
    },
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
    const base = { cookie: 'session=owner', 'sec-fetch-site': 'same-origin', 'x-ogm-artifact-request': '1' };
    const registration = await app.request('/api/v1/artifacts/frame-bindings', {
      method: 'POST',
      headers: base,
      body: JSON.stringify({ id: 'a'.repeat(32), kind: 'build', game: ids.game, build: buildId }),
    });
    expect(registration.status).toBe(200);
    const { binding } = (await registration.json()) as { binding: string };
    const headers = { ...base, 'x-ogm-frame-binding': binding };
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
  const fetch = vi.fn(async () => new Response('asset', { headers: { 'x-ogm-transformed-integrity': 'identity' } }));
  vi.stubGlobal('fetch', fetch);
  try {
    const path = `/api/v1/artifacts/bytes/${ids.game}/${buildId}/game.js`;
    const base = { cookie: session, 'sec-fetch-site': 'same-origin', 'x-ogm-artifact-request': '1' };
    const registration = await app.request('/api/v1/artifacts/frame-bindings', {
      method: 'POST',
      headers: base,
      body: JSON.stringify({ id: 'b'.repeat(32), kind: 'build', game: ids.game, build: buildId }),
    });
    expect(registration.status).toBe(200);
    const { binding } = (await registration.json()) as { binding: string };
    const headers = { ...base, 'x-ogm-frame-binding': binding };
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

it('preserves HEAD and media ranges through the authenticated host without exposing an executable response type', async () => {
  const { deps, source } = setup();
  const buildId = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';
  insertBuild(deps, source, { id: buildId });
  writeFileSync(join(deps.config.gamesRoot, ids.game, buildId, 'trailer.mp4'), 'abcde');
  deps.registry.principalResolvers = [
    async (c) => {
      c.set('sessionId', 'fixture-session');
      return { kind: 'user', userId: ids.user, displayName: 'Owner', platformRole: 'none', capability: 'creator' };
    },
  ];
  const app = createApp(deps);
  app.route('/api/v1/artifacts', routes);
  const host = createGamesHost({
    root: deps.config.gamesRoot,
    appOrigin: 'https://app.example.test',
    version: 'test',
    workerScript: join(deps.config.gamesRoot, 'unused'),
    artifactProofSecret: deps.config.artifactProofSecret,
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (target: URL, init: RequestInit) => host.request(target.href, init)),
  );
  try {
    const path = `/api/v1/artifacts/bytes/${ids.game}/${buildId}/trailer.mp4`;
    const base = { 'sec-fetch-site': 'same-origin', 'x-ogm-artifact-request': '1' };
    const registration = await app.request('/api/v1/artifacts/frame-bindings', {
      method: 'POST',
      headers: base,
      body: JSON.stringify({ id: 'c'.repeat(32), kind: 'build', game: ids.game, build: buildId }),
    });
    expect(registration.status).toBe(200);
    const { binding } = (await registration.json()) as { binding: string };
    const headers = { ...base, 'x-ogm-frame-binding': binding };
    const head = await app.request(path, { method: 'HEAD', headers });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-length')).toBe('5');
    expect(await head.text()).toBe('');
    expect(head.headers.get('x-ogm-asset-content-type')).toBe('video/mp4');
    expect(head.headers.get('content-type')).toBe('application/octet-stream');
    expect(head.headers.get('content-disposition')).toBe('attachment');
    const partial = await app.request(path, { headers: { ...headers, range: 'bytes=1-3' } });
    expect(partial.status).toBe(206);
    expect(partial.headers.get('content-range')).toBe('bytes 1-3/5');
    expect(await partial.text()).toBe('bcd');
    const invalid = await app.request(path, { headers: { ...headers, range: 'bytes=10-' } });
    expect(invalid.status).toBe(416);
    expect(invalid.headers.get('content-range')).toBe('bytes */5');
  } finally {
    vi.unstubAllGlobals();
  }
});
