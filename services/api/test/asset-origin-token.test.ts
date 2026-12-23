import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import artifacts from '../src/artifacts/routes.js';
import { blobRoutes } from '../src/blobs/routes.js';
import { ids, insertBuild, setup } from './release-fixtures.js';

// #3305: the public app proxies /api and /auth through Netlify, so its session cookie lives on the app host. Asset
// bytes must never cross Netlify; the app reads them from the API's own (cross-site) origin, where no cookie arrives.
// These tests pin that a signed token, bound to a live session, is the only way in there.

const appOrigin = 'https://app.example.test';
const assetOrigin = 'https://assets.example.test:8443';
const buildId = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';

afterEach(() => vi.unstubAllGlobals());

// Always changes the signature: a fixed ending like "AA" is the real one once in 1024 runs.
const tampered = (token: string) => `${token.slice(0, -2)}${token.at(-2) === 'A' ? 'B' : 'A'}${token.at(-1)}`;

async function fixture() {
  const { deps, source } = setup();
  insertBuild(deps, source, { id: buildId });
  deps.config.appOrigin = appOrigin;
  deps.config.assetOrigin = assetOrigin;
  const created = { createdAt: new Date(), updatedAt: new Date() };
  deps.db
    .insert(schema.user)
    .values({ id: ids.user, email: 'owner@example.test', name: 'Owner', emailVerified: true, ...created })
    .onConflictDoNothing()
    .run();
  deps.db
    .insert(schema.session)
    .values({
      id: 'owner-session',
      userId: ids.user,
      token: 'owner-token',
      expiresAt: new Date(Date.now() + 24 * 3_600_000),
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .run();
  const owner = { kind: 'user', userId: ids.user, displayName: 'Owner', platformRole: 'none', capability: 'creator' };
  deps.registry.principalResolvers = [
    async (c) => {
      const cookie = c.req.header('cookie') === 'session=owner';
      const bearer = c.req.header('authorization') === 'Bearer owner-token';
      if (!cookie && !bearer) return null;
      const row = deps.db.select().from(schema.session).where(eq(schema.session.id, 'owner-session')).get();
      if (!row) return null;
      c.set('sessionId', row.id);
      return owner as never;
    },
  ];
  const image = await deps.blobStore.put(new TextEncoder().encode('test image'), 'image/png');
  const app = createApp(deps)
    .route('/api/v1/artifacts', artifacts)
    .route(
      '/blobs',
      blobRoutes(async (hash) => hash === image.hash),
    );
  // Netlify forwards the app's /api requests to the same API host, same-origin from the browser's view.
  const proxied = { origin: appOrigin, cookie: 'session=owner', 'sec-fetch-site': 'same-origin' };
  const passResponse = await app.request(`${assetOrigin}/api/v1/artifacts/asset-pass`, { headers: proxied });
  expect(passResponse.status).toBe(200);
  const { pass } = (await passResponse.json()) as { pass: string };
  const bindingResponse = await app.request(`${assetOrigin}/api/v1/artifacts/frame-bindings`, {
    method: 'POST',
    headers: { ...proxied, 'content-type': 'application/json', 'x-ogm-artifact-request': '1' },
    body: JSON.stringify({ id: 'c'.repeat(32), kind: 'build', game: ids.game, build: buildId }),
  });
  expect(bindingResponse.status).toBe(200);
  const { binding } = (await bindingResponse.json()) as { binding: string };
  return { deps, app, pass, binding, blobUrl: `${assetOrigin}/blobs/sha256/${image.hash.slice(7)}` };
}

it('serves frame bytes on the asset origin from the frame binding alone, never a cookie', async () => {
  const { deps, app, binding } = await fixture();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('asset', { headers: { 'x-ogm-transformed-integrity': 'identity' } })),
  );
  const url = `${assetOrigin}/api/v1/artifacts/bytes/${ids.game}/${buildId}/main.js`;
  const broker = {
    origin: appOrigin,
    'sec-fetch-site': 'cross-site',
    'x-ogm-artifact-request': '1',
    'x-ogm-frame-binding': binding,
  };

  const response = await app.request(url, { headers: broker });
  expect(response.status).toBe(200);
  expect(response.headers.get('access-control-allow-origin')).toBe(appOrigin);
  expect(await response.text()).toBe('asset');
  // A cookie this host set for another app (the tailnet preview shares the host) neither helps nor hurts.
  expect((await app.request(url, { headers: { ...broker, cookie: 'session=other' } })).status).toBe(200);

  for (const headers of [
    { origin: appOrigin, 'sec-fetch-site': 'cross-site', 'x-ogm-artifact-request': '1', cookie: 'session=owner' },
    { ...broker, origin: 'https://evil.example.test' },
    { ...broker, 'x-ogm-frame-binding': tampered(binding) },
  ])
    expect((await app.request(url, { headers })).status).toBe(404);

  deps.db.delete(schema.session).where(eq(schema.session.id, 'owner-session')).run();
  expect((await app.request(url, { headers: broker })).status).toBe(404);
});

it('serves blobs on the asset origin only with a live, unexpired asset pass', async () => {
  const { deps, app, pass, binding, blobUrl } = await fixture();
  const image = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' };
  const withPass = `${blobUrl}?ogm_pass=${encodeURIComponent(pass)}`;

  const response = await app.request(withPass, { headers: image });
  expect(response.status).toBe(200);
  // The app is another site, so an <img> needs a cross-origin resource policy to embed it.
  expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
  await response.body?.cancel();

  expect((await app.request(blobUrl, { headers: { ...image, cookie: 'session=owner' } })).status).toBe(401);
  expect((await app.request(tampered(withPass), { headers: image })).status).toBe(401);
  // The pass is only honoured on the asset origin, not on any other host the API answers.
  const elsewhere = withPass.replace(assetOrigin, 'https://assets.example.test:8444');
  expect((await app.request(elsewhere, { headers: image })).status).toBe(401);

  // A frame binding names the same session but opens only frame bytes, never the user's blobs.
  expect((await app.request(blobUrl, { headers: { ...image, 'x-ogm-frame-binding': binding } })).status).toBe(401);

  // The pass expires on its own, and signing out ends it at once.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 13 * 3_600_000 });
  try {
    expect((await app.request(withPass, { headers: image })).status).toBe(401);
  } finally {
    vi.useRealTimers();
  }
  expect((await app.request(withPass, { headers: image })).status).toBe(200);
  deps.db.delete(schema.session).where(eq(schema.session.id, 'owner-session')).run();
  expect((await app.request(withPass, { headers: image })).status).toBe(401);
});

it('sends a file in parts on the asset origin, each only with a live pass', async () => {
  const { deps, app, pass, blobUrl } = await fixture();
  const embed = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' };
  const withPass = `${blobUrl}?ogm_pass=${encodeURIComponent(pass)}`;
  const first = await app.request(withPass, { headers: { ...embed, range: 'bytes=0-3' } });
  expect(first.status).toBe(206);
  expect(first.headers.get('content-range')).toBe('bytes 0-3/10');
  // Without this the browser throws the part away: the app is another site.
  expect(first.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
  expect(first.headers.get('vary')?.toLowerCase()).toContain('sec-fetch-dest');
  expect(await first.text()).toBe('test');
  // The app's own cards ask in CORS mode instead.
  const card = { origin: appOrigin, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors', range: 'bytes=5-' };
  const rest = await app.request(withPass, { headers: card });
  expect(rest.status).toBe(206);
  expect(rest.headers.get('access-control-allow-origin')).toBe(appOrigin);
  expect(await rest.text()).toBe('image');

  expect((await app.request(blobUrl, { headers: { ...embed, range: 'bytes=5-' } })).status).toBe(401);
  deps.db.delete(schema.session).where(eq(schema.session.id, 'owner-session')).run();
  const next = await app.request(withPass, { headers: { ...embed, range: 'bytes=5-' } });
  expect(next.status).toBe(401);
  expect(next.headers.get('content-range')).toBeNull();
});

it('serves game media on the asset origin with the pass, embeddable by the app, and answers only its CORS preflight', async () => {
  const { app, pass } = await fixture();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('png', { headers: { 'content-type': 'image/png' } })),
  );
  const media = `${assetOrigin}/api/v1/artifacts/media/d/${ids.game}/${buildId}/media/cover.png`;
  const image = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' };
  const response = await app.request(`${media}?ogm_pass=${encodeURIComponent(pass)}`, { headers: image });
  expect(response.status).toBe(200);
  expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
  expect((await app.request(media, { headers: image })).status).toBe(404);

  const preflight = (origin: string) =>
    app.request(media, {
      method: 'OPTIONS',
      headers: { origin, 'access-control-request-method': 'GET', 'access-control-request-headers': 'range' },
    });
  const allowed = await preflight(appOrigin);
  expect(allowed.status).toBe(204);
  expect(allowed.headers.get('access-control-allow-origin')).toBe(appOrigin);
  expect((await preflight('https://evil.example.test')).status).toBe(404);
});

it('issues no asset pass without a session or when no asset origin is configured', async () => {
  const { deps, app } = await fixture();
  const url = `${assetOrigin}/api/v1/artifacts/asset-pass`;
  expect((await app.request(url, { headers: { 'sec-fetch-site': 'same-origin' } })).status).toBe(404);
  deps.config.assetOrigin = undefined;
  expect((await app.request(url, { headers: { cookie: 'session=owner' } })).status).toBe(404);
});
