import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

import { FsCdnTarget, publishBuildObjects } from '@ogm/asset-cdn';
import { schema } from '@ogm/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import { asUser, installUsers, makeDeps, type TestUser } from './helpers.js';
import { testTempDir } from '../../../scripts/test/temp-directories.js';

const TOKEN = 'promotion-token-for-tests-0123456789';
const GAME = 'g-promoted';
const owner: TestUser = {
  kind: 'user',
  userId: 'u-owner',
  displayName: 'Owner',
  email: 'owner@example.test',
  platformRole: 'none',
  capability: 'creator',
};

// A filesystem CDN store served over loopback HTTP, as prod reads the real CDN.
const storeDir = testTempDir('ogm-promotions-cdn-');
const store = new FsCdnTarget(storeDir);
let server: Server;
let cdnRoot: string;

beforeAll(async () => {
  server = createServer((request, response) => {
    const name = (request.url ?? '').slice(1);
    let bytes: Buffer;
    try {
      bytes = readFileSync(join(storeDir, name.replaceAll('/', '')));
    } catch {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-length': bytes.length });
    response.end(request.method === 'HEAD' ? undefined : bytes);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cdnRoot = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

/** What `gm publish` leaves on the studio: a build's objects and manifest uploaded and HEAD-verified on the CDN. */
async function publishedBuild(files: Record<string, string>) {
  const root = testTempDir('ogm-promotions-build-');
  const entries = Object.entries(files).map(([path, text]) => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
    return { url: path, sha256: createHash('sha256').update(text).digest('hex'), bytes: Buffer.byteLength(text) };
  });
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'assets', 'cache-plan.json'), JSON.stringify({ entries }));
  const { manifest } = await publishBuildObjects(store, root);
  return {
    manifestSha: manifest.slice(0, 64),
    keys: entries.map((entry) => `${entry.sha256}.${entry.url.split('.').pop()}`),
  };
}

async function world() {
  const deps = makeDeps();
  deps.config.promotionToken = TOKEN;
  deps.config.assetCdnRoot = cdnRoot;
  installUsers(deps, [owner]);
  deps.db
    .insert(schema.games)
    .values({
      id: GAME,
      ownerId: owner.userId,
      title: 'Promoted',
      visibility: 'listed',
      repoVisibility: 'private',
      createdAt: '2026-12-01T00:00:00.000Z',
    })
    .run();
  // Prod is the role that serves promotions: mount exactly what it mounts.
  const app = createApp(deps);
  await scanRoutes(app, { deps, role: 'prod' });
  const promote = (version: string, manifestSha: string, token = TOKEN) =>
    app.request('/internal/promotions', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        gameId: GAME,
        version,
        manifestSha,
        manifestUrl: `${cdnRoot}${manifestSha}.json`,
        notes: `release ${version}`,
        idempotencyKey: `${GAME}:${version}:${manifestSha}`,
      }),
    });
  const history = async () =>
    (await (
      await app.request(`/internal/promotions?gameId=${GAME}`, { headers: { authorization: `Bearer ${TOKEN}` } })
    ).json()) as { live: { version: string } | null; history: { version: string }[] };
  return { app, deps, promote, history };
}

describe('game version promotion', () => {
  it('promotes, treats a retry as a no-op and rolls back to the previous version', async () => {
    const { app, promote, history } = await world();
    const v1 = await publishedBuild({ 'index.html': '<p>one</p>', 'main.js': 'one()' });
    const v2 = await publishedBuild({ 'index.html': '<p>two</p>', 'main.js': 'two()' });

    const first = await promote('1.0.0', v1.manifestSha);
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({ changed: true, liveVersion: { version: '1.0.0' } });

    const retry = await promote('1.0.0', v1.manifestSha);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ changed: false, liveVersion: { version: '1.0.0' } });
    // The live key reused for other content is refused, not answered as a no-op.
    const reused = await app.request('/internal/promotions', {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        gameId: GAME,
        version: '1.1.0',
        manifestSha: v2.manifestSha,
        manifestUrl: `${cdnRoot}${v2.manifestSha}.json`,
        idempotencyKey: `${GAME}:1.0.0:${v1.manifestSha}`,
      }),
    });
    expect(reused.status).toBe(409);
    expect((await history()).history).toHaveLength(1);

    expect((await promote('1.1.0', v2.manifestSha)).status).toBe(201);
    expect((await history()).live?.version).toBe('1.1.0');

    // Rollback: the previous version's hashes are still on the CDN, so it is promoted again.
    expect((await promote('1.0.0', v1.manifestSha)).status).toBe(201);
    expect((await history()).history.map(({ version }) => version)).toEqual(['1.0.0', '1.1.0', '1.0.0']);

    const games = (await (await app.request('/api/v1/games', { headers: asUser(owner.userId) })).json()) as {
      games: { id: string; liveVersion?: { version: string; manifestSha: string } }[];
    };
    expect(games.games.find((game) => game.id === GAME)?.liveVersion).toMatchObject({
      version: '1.0.0',
      manifestSha: v1.manifestSha,
    });
    const manifest = await app.request(`/api/v1/games/${GAME}/manifest`, { headers: asUser(owner.userId) });
    expect(manifest.status).toBe(200);
    expect(await manifest.json()).toEqual({
      version: '1.0.0',
      manifestSha: v1.manifestSha,
      entries: [
        { path: 'index.html', sha256: expect.stringMatching(/^[0-9a-f]{64}$/u), size: 10 },
        { path: 'main.js', sha256: expect.stringMatching(/^[0-9a-f]{64}$/u), size: 5 },
      ],
    });
  });
});

describe('game version promotion refusals', () => {
  it('refuses a manifest with a missing object with 409 and keeps the old version live', async () => {
    const { promote, history } = await world();
    const v1 = await publishedBuild({ 'index.html': '<p>kept</p>' });
    const v2 = await publishedBuild({ 'index.html': '<p>broken</p>', 'main.js': 'broken()' });
    expect((await promote('1.0.0', v1.manifestSha)).status).toBe(201);
    await store.delete(v2.keys[1]!);

    const refused = await promote('2.0.0', v2.manifestSha);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      error: 'manifest_not_verified',
      message: `object_missing:${v2.keys[1]}`,
    });
    expect((await history()).history.map(({ version }) => version)).toEqual(['1.0.0']);
  });

  it('refuses a manifest whose bytes do not hash to the given sha', async () => {
    const { promote } = await world();
    const v1 = await publishedBuild({ 'index.html': '<p>tampered</p>' });
    writeFileSync(join(storeDir, `${v1.manifestSha}.json`), '{"version":1,"entries":[]}\n');
    const refused = await promote('1.0.0', v1.manifestSha);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ message: 'manifest_hash_mismatch' });
  });

  it('accepts only the promotion token and a manifest URL on the configured CDN', async () => {
    const { app, deps, promote } = await world();
    const v1 = await publishedBuild({ 'index.html': '<p>auth</p>' });
    expect((await promote('1.0.0', v1.manifestSha, 'wrong-token-0123456789')).status).toBe(401);
    expect(
      (
        await app.request('/internal/promotions', {
          method: 'POST',
          headers: { 'x-ogm-internal': deps.config.internalToken, 'content-type': 'application/json' },
          body: '{}',
        })
      ).status,
    ).toBe(401);
    const elsewhere = await app.request('/internal/promotions', {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        gameId: GAME,
        version: '1.0.0',
        manifestSha: v1.manifestSha,
        manifestUrl: `https://elsewhere.example.test/${v1.manifestSha}.json`,
        idempotencyKey: 'k',
      }),
    });
    expect(elsewhere.status).toBe(400);
    deps.config.promotionToken = undefined;
    expect((await promote('1.0.0', v1.manifestSha)).status).toBe(503);
    expect((await app.request(`/api/v1/games/${GAME}/manifest`, { headers: asUser(owner.userId) })).status).toBe(404);
  });
});
