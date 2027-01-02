import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { verifyGrant } from '@ogm/room-protocol';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import { setOriginalsSetting } from '../src/asset-originals/policy.js';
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

const agentPrincipal = (userId: string) =>
  ({
    kind: 'user',
    userId,
    displayName: 'Owner',
    platformRole: 'none',
    capability: 'creator',
    agent: { id: 'agt_01JF0000000000000000000000' },
  }) as const;

describe('what an agent reaches', () => {
  it('refuses an unlisted route', async () => {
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

  it('keeps the closed routes closed, an administrator’s agent included', async () => {
    const { agent, role, send } = await agentFixture();
    role(EMAIL, 'admin');
    const { headers } = await agent();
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
    ] as const) {
      const path_ = path.startsWith('/api') ? path : `http://localhost${path}`;
      const response = await send(path_, headers, method === 'GET' ? undefined : {}, method);
      expect([path, ...(await errorOf(response))]).toEqual([path, 403, 'agent_route_closed']);
    }
  });
});

describe('whose rights an agent has', () => {
  it('does what its owner may do, and is refused what its owner is refused', async () => {
    const { agent, role, send, user } = await agentFixture();
    const { headers } = await agent();
    const tries = [
      ['PATCH', `/games/${GAME}`, { title: 'Renamed', releaseState: 'coming_soon' }, 200],
      ['PUT', `/games/${GAME}/access/sam@example.com`, { access: 'play' }, 200],
      ['PATCH', '/me/name', { name: 'New name' }, 200],
      ['GET', `/games/${OTHERS_GAME}`, undefined, 404],
      ['PATCH', `/games/${OTHERS_GAME}`, { title: 'Taken' }, 404],
      ['GET', '/admin/users', undefined, 403],
    ] as const;
    for (const [method, path, body, status] of tries)
      for (const who of [user.headers, headers])
        expect([path, (await send(path, who, body, method)).status]).toEqual([path, status]);

    role(EMAIL, 'admin');
    expect((await send('/admin/users', headers)).status).toBe(200);
    expect((await send(`/games/${OTHERS_GAME}`, headers)).status).toBe(200);
  });

  it('reads Commands and the task list for an administrator, and not for a maker', async () => {
    const { agent, role, send } = await agentFixture();
    const { headers } = await agent();
    const statuses = async () => {
      const seen = [];
      for (const path of ['/me/commands', '/me/tasks', '/me/executor/thread'])
        seen.push((await send(path, headers)).status);
      return seen;
    };
    expect(await statuses()).toEqual([403, 403, 403]);
    role(EMAIL, 'admin');
    expect(await statuses()).toEqual([200, 200, 403]);
  });

  it('leaves the word that an input fault may pass to the instance owner in person', async () => {
    const { agent, deps, send, user } = await agentFixture();
    deps.config.instanceOwnerId = user.id;
    const { headers } = await agent();
    const override = (who: Record<string, string>) =>
      send(`/games/${GAME}/builds/none/input-override`, who, { reason: 'Checked by hand' });
    expect(await errorOf(await override(user.headers))).toEqual([404, 'build_not_found']);
    expect(await errorOf(await override(headers))).toEqual([403, 'not_allowed']);
  });

  it('writes the agent’s name with each thing it does in the log, and nothing of an agent for its owner', async () => {
    const { agent, deps, send, user } = await agentFixture();
    const { agentId, headers } = await agent();
    const logged = async (who: Record<string, string>, path = `/games/${GAME}`) => {
      await send(path, who, { title: 'Renamed' }, 'PATCH');
      return deps.lines.at(-1);
    };
    const by = { userId: user.id, agentId, agent: 'Test agent' };
    expect(await logged(headers)).toMatchObject({ event: 'request', method: 'PATCH', status: 200, ...by });
    expect(await logged(headers, '/me/devices/dev_x')).toMatchObject({ event: 'request', status: 403, ...by });
    expect(await logged(user.headers)).not.toHaveProperty('agentId');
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
    const { agentId, headers } = await agent();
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
    const { agentId, headers } = await agent();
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
      agent ? agentPrincipal('u') : { ...agentPrincipal('u'), agent: undefined },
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
    agent = true;
    setOriginalsSetting(deps.db, 'members');
    for (const role of ['source', 'source-file-0', 'sheet']) expect(await read(role)).toBe(200);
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
    setOriginalsSetting(deps.db, 'members');
    expect((await app.request(url)).status).toBe(200);
  });
});
