import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { AGENT_SCOPES, type AgentScope } from '@ogm/contracts/agents';
import { schema } from '@ogm/db';
import { verifyGrant } from '@ogm/room-protocol';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import { catalogMediaRoutes } from '../src/catalog/media.js';
import type { CatalogSource } from '../src/catalog/cache.js';
import type { ApiBindings } from '../src/app/types.js';
import { createRoom } from '../src/rooms/rooms.js';
import { ensureMainBranch } from '../src/design/store.js';
import { getNotifyRuntime } from '../src/notify/routes.js';
import { agentFixture, errorOf, EMAIL, GAME, OTHERS_GAME } from './agents.fixture.js';
import { ids } from './budget/fixture.js';
import { makeApp, makeDeps } from './helpers.js';
import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { classifiedBuild } from './release-fixtures.js';
import { checkout, cleanupSceneRoots, setup } from './scenes-fixture.js';

afterEach(() => {
  vi.unstubAllGlobals();
  cleanupSceneRoots();
});

const agentPrincipal = (userId: string, scopes: readonly AgentScope[] = ['read', 'make']) =>
  ({
    kind: 'user',
    userId,
    displayName: 'Owner',
    platformRole: 'none',
    capability: 'creator',
    agent: { id: 'agt_01JF0000000000000000000000', scopes },
  }) as const;

describe('what an agent reaches', () => {
  it('refuses an unlisted route, and tells which scope a listed one needs', async () => {
    const deps = makeDeps();
    deps.registry.principalResolvers.push(async () => agentPrincipal('u'));
    const app = createApp(deps);
    const routes = new Hono<ApiBindings>().get('/new-thing', (c) => c.text('open')).get('/me', (c) => c.text('me'));
    app.route('/api/v1', routes);
    expect(await errorOf(await app.request('/api/v1/new-thing'))).toEqual([403, 'agent_route_closed']);
    expect(await errorOf(await app.request('/api/v1/nowhere'))).toEqual([403, 'agent_route_closed']);
    expect((await app.request('/api/v1/new-thing', { method: 'HEAD' })).status).toBe(403);
    expect(await (await app.request('/api/v1/me')).text()).toBe('me');
  });

  it('keeps the closed routes closed with every scope', async () => {
    const { agent, role, send } = await agentFixture();
    role(EMAIL, 'admin');
    const { headers } = await agent([...AGENT_SCOPES]);
    for (const [method, path] of [
      ['GET', '/internal/qa/cards'],
      ['POST', '/internal/operator/games'],
      ['GET', '/auth/get-session'],
      ['GET', '/auth/list-sessions'],
      ['POST', '/auth/sign-out'],
      ['POST', '/auth/ws-token'],
      ['GET', '/auth/passkey/generate-register-options'],
      ['POST', '/auth/passkey/delete-passkey'],
      ['POST', '/api/v1/devices/pair-tokens'],
      ['GET', '/api/v1/me/devices'],
      ['GET', '/api/v1/admin/mail'],
      ['POST', '/api/v1/voice/dictation-token'],
      ['PATCH', '/api/v1/me/name'],
      ['POST', '/api/v1/push/subscriptions'],
      ['POST', `/api/v1/games/${GAME}/builds/b/input-override`],
    ] as const) {
      const path_ = path.startsWith('/api') ? path : `http://localhost${path}`;
      const response = await send(path_, headers, method === 'GET' ? undefined : {}, method);
      expect([path, ...(await errorOf(response))]).toEqual([path, 403, 'agent_route_closed']);
    }
  });

  it('works without a scope nowhere that needs it', async () => {
    const { agent, send } = await agentFixture();
    const reader = await agent(['read']);
    const maker = await agent(['read', 'make']);
    const missing = async (response: Response) => {
      const { error, details } = (await response.json()) as { error: string; details?: { scope: string } };
      return [response.status, error, details?.scope];
    };
    expect((await send('/games', reader.headers)).status).toBe(200);
    const rename = () => ({ title: 'Renamed' });
    expect(await missing(await send(`/games/${GAME}`, reader.headers, rename(), 'PATCH'))).toEqual([
      403,
      'agent_scope_missing',
      'make',
    ]);
    expect((await send(`/games/${GAME}`, maker.headers, rename(), 'PATCH')).status).toBe(200);
    expect(await missing(await send(`/games/${GAME}/publish`, maker.headers, {}))).toEqual([
      403,
      'agent_scope_missing',
      'publish',
    ]);
    expect(await missing(await send('/invites', maker.headers, {}))).toEqual([403, 'agent_scope_missing', 'share']);
    const access = await send(`/games/${GAME}/access/sam@example.com`, maker.headers, { access: 'play' }, 'PUT');
    expect(await missing(access)).toEqual([403, 'agent_scope_missing', 'share']);
    expect(await missing(await send('/admin/users', maker.headers))).toEqual([403, 'agent_scope_missing', 'admin']);
  });

  it('brings no game to players through a side door without the publish scope', async () => {
    const { agent, deps, send } = await agentFixture();
    const maker = await agent(['read', 'make']);
    for (const change of [{ visibility: 'listed' }, { releaseState: 'coming_soon' }, { demo: true }]) {
      const response = await send(`/games/${GAME}`, maker.headers, { title: 'x', ...change }, 'PATCH');
      expect(await errorOf(response)).toEqual([403, 'agent_scope_missing']);
    }
    // An approved review of an edit promotes it.
    const answers = [`review-rounds/r/answer`, `previews/1/answer`, `commands/d/answer`];
    for (const path of answers)
      expect(await errorOf(await send(`/games/${GAME}/${path}`, maker.headers, {}))).toEqual([
        403,
        'agent_scope_missing',
      ]);
    expect(deps.db.select().from(schema.games).where(eq(schema.games.id, GAME)).get()).toMatchObject({
      title: 'Own game',
      visibility: 'private',
    });
    const publisher = await agent(['read', 'make', 'publish']);
    const paused = await send(`/games/${GAME}`, publisher.headers, { releaseState: 'coming_soon' }, 'PATCH');
    expect(paused.status).toBe(200);
  });
});

describe('whose rights an agent has', () => {
  it('gives an administrator’s agent no rights over other games without the admin scope', async () => {
    const { agent, role, send, user } = await agentFixture();
    role(EMAIL, 'admin');
    expect((await send(`/games/${OTHERS_GAME}`, user.headers)).status).toBe(200);
    const plain = await agent(['read', 'make', 'publish', 'share']);
    expect((await send(`/games/${OTHERS_GAME}`, plain.headers)).status).toBe(404);
    expect((await send(`/games/${OTHERS_GAME}`, plain.headers, { title: 'Taken' }, 'PATCH')).status).toBe(404);
    expect(await (await send('/me', plain.headers)).json()).toMatchObject({ platformRole: 'none' });
    const admin = await agent([...AGENT_SCOPES]);
    expect((await send(`/games/${OTHERS_GAME}`, admin.headers)).status).toBe(200);
  });
});

describe('what ends with an agent', () => {
  it('closes its open streams', async () => {
    const { agent, deps, send, user } = await agentFixture();
    const { agentId, headers } = await agent();
    const stream = await send('/notifications/stream', headers);
    expect(stream.headers.get('content-type')).toContain('text/event-stream');
    const reader = stream.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('retry:');
    await send(`/me/agents/${agentId}`, user.headers, undefined, 'DELETE');
    // The next part the server sends, at most a keepalive away, ends the stream instead of reaching the agent.
    getNotifyRuntime(deps).stream.publish(user.id, 'data: private\n\n');
    expect(await reader.read()).toMatchObject({ done: true });
  });

  it('gives play grants and media passes that die with it', async () => {
    const { agent, app, deps, send, user } = await agentFixture();
    deps.config.allowLegacyFrameAssets = true;
    deps.config.assetOrigin = 'https://assets.example.test';
    const buildId = 'agent-build';
    const artifactPath = join(deps.config.gamesRoot, GAME, buildId);
    mkdirSync(artifactPath, { recursive: true });
    writeFileSync(join(artifactPath, '.complete'), 'complete');
    const at = '2026-12-01T00:00:00.000Z';
    ensureMainBranch(deps.sqlite, GAME, { id: 'agent-main', now: new Date(at) });
    deps.db
      .insert(schema.builds)
      .values({
        ...{ id: buildId, gameId: GAME, branchId: 'agent-main', ...classifiedBuild('a'.repeat(40)) },
        ...{ status: 'tested', artifact: 'present', artifactPath, createdAt: at },
        ...{ sdkVersion: '1.0.0', saveSchemaVersion: 1, achievementCatalogHash: 'b'.repeat(64) },
      })
      .run();
    const { agentId, headers } = await agent(['read']);
    const build = { gameId: GAME, buildId };
    expect(await (await send('/artifacts/access', headers, build)).json()).toEqual({ allowed: true });
    expect((await send('/artifacts/access', headers, { ...build, gameId: OTHERS_GAME })).status).toBe(404);
    const granted = await send('/artifacts/grant', headers, build);
    expect(granted.status).toBe(200);
    const { grant } = (await granted.json()) as { grant: string };
    const allowed = async () =>
      ((await (await send('/artifacts/authorize', user.headers, { ...build, grant })).json()) as { allowed: boolean })
        .allowed;
    expect(await allowed()).toBe(true);
    const { pass } = (await (await send('/artifacts/asset-pass', headers)).json()) as { pass: string };
    // The pass signs in on the asset origin while the agent lives: an unknown blob is then not found, not refused.
    const passed = async () =>
      (await app.request(`https://assets.example.test/blobs/sha256/${'c'.repeat(64)}?ogm_pass=${pass}`)).status;
    expect(await passed()).toBe(404);

    await send(`/me/agents/${agentId}`, user.headers, undefined, 'DELETE');
    expect(await allowed()).toBe(false);
    expect(await passed()).toBe(401);
    expect((await send('/artifacts/access', headers, build)).status).toBe(401);
  });

  it('names the agent in room grants and tells the rooms service to drop it', async () => {
    const { agent, deps, send, user } = await agentFixture();
    const options = { protocol: 2, mode: 'host', teams: 'none', spectators: 'off', pauseOnDisconnect: true };
    const relay = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith('/internal/rooms')) return Response.json({ roomId: 'room-1' }, { status: 201 });
      if (String(url).endsWith('/options')) return Response.json({ ...options, rulesetHash: '', ownerCanRejoin: true });
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal('fetch', relay);
    const owner = { ...agentPrincipal(user.id), agent: undefined };
    await createRoom(deps, owner, {
      gameId: GAME,
      branchId: 'main',
      buildId: 'build-1',
      initialPhase: 'playing',
      protocol: 2,
    });
    const { agentId, headers } = await agent(['read']);
    const response = await send('/rooms/room-1/grant', headers);
    expect(response.status).toBe(200);
    const { grant } = (await response.json()) as { grant: string };
    const claims = await verifyGrant(grant, deps.config.roomGrantSecret);
    expect(claims).toMatchObject({ ok: true, grant: { sub: user.id, agentId } });
    const own = (await (await send('/rooms/room-1/grant', user.headers)).json()) as { grant: string };
    expect(await verifyGrant(own.grant, deps.config.roomGrantSecret)).not.toHaveProperty('grant.agentId');

    relay.mockClear();
    expect((await send(`/me/agents/${agentId}`, user.headers, undefined, 'DELETE')).status).toBe(204);
    expect(relay.mock.calls.map(([url]) => String(url))).toEqual([
      `${deps.config.roomsInternalUrl}/internal/devices/${agentId}/revoke`,
    ]);
  });
});

describe('original files', () => {
  it.each([
    ['none', 403],
    ['in-build', 403],
    ['free', 200],
  ])('leave the catalogue with redistribution %s: %i', async (redistribution, status) => {
    const root = testTempDir('ogm-agent-originals-');
    const extracted = join(root, 'packs/sample/1/extracted');
    mkdirSync(extracted, { recursive: true });
    mkdirSync(join(root, 'previews'));
    writeFileSync(join(extracted, 'orc.png'), 'original');
    writeFileSync(join(root, 'previews/orc.png'), 'preview');
    const id = 't1:sample/orc@1';
    const media = {
      rights: { uses: ['in-game'], redistribution },
      sourcePath: 'packs/sample/1/extracted/orc.png',
      sourceFiles: ['packs/sample/1/extracted/orc.png'],
      previews: { thumb: 'previews/orc.png', sheet: 'packs/sample/1/extracted/orc.png' },
    };
    const catalogue = { atlas: { cards: { collections: {}, cards: [] } }, recovered: new Map([[id, media]]) };
    const deps = makeDeps();
    let agent = true;
    deps.registry.principalResolvers.push(async () =>
      agent ? agentPrincipal('u', AGENT_SCOPES) : { ...agentPrincipal('u'), agent: undefined },
    );
    const app = createApp(deps);
    app.route(
      '/api/catalog',
      catalogMediaRoutes(root, async () => catalogue as unknown as CatalogSource),
    );
    const read = async (role: string) =>
      (await app.request(`/api/catalog/assets/${encodeURIComponent(id)}/media/${role}`)).status;
    expect(await read('source')).toBe(status);
    expect(await read('source-file-0')).toBe(status);
    // A preview that is the original again, not a smaller picture of it.
    expect(await read('sheet')).toBe(status);
    expect(await read('thumb')).toBe(200);
    agent = false;
    expect(await read('source')).toBe(200);
  });

  it.each([
    ['none', 403],
    ['in-build', 403],
    ['free', 200],
  ])('leave the editor with redistribution %s: %i', async (redistribution, status) => {
    const { root, game } = checkout();
    const bytes = Buffer.from('model fixture');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const lockFile = join(game, 'assets.lock.json');
    const lock = JSON.parse(readFileSync(lockFile, 'utf8')) as { assets: { id: string }[] };
    const added = {
      id: 't3:dusk-helm/models/arch',
      path: 'arch.glb',
      source: 'vendored',
      sha256,
      license: 'fixture',
      rights: { uses: [], audience: 'private', redistribution, attribution: null },
      added: '2026-11-01',
    };
    lock.assets = [...lock.assets, added].sort((a, b) => (a.id < b.id ? -1 : 1));
    writeFileSync(lockFile, JSON.stringify(lock));
    writeFileSync(join(game, 'arch.glb'), bytes);
    const deps = setup(root);
    deps.registry.principalResolvers.unshift(async (c) => {
      c.set('agentAuthenticated', true);
      return agentPrincipal(ids.creator);
    });
    const { app } = await makeApp(deps);
    const index = lock.assets.findIndex(({ id }) => id === added.id);
    const url = `/api/v1/games/${ids.game}/scenery/assets/${index}/${sha256}/arch.glb`;
    expect((await app.request(url)).status).toBe(status);
  });
});
