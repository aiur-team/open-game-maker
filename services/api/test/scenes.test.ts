import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AssetsLock, SceneDoc, SceneRevision } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { commitScene, emptyScene, sha256Canonical } from '@ogm/design-log';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';

import { createApp } from '../src/app/app.js';
import { mintPreviewToken } from '../src/builds/preview-token.js';
import { agentSceneRoutes } from '../src/internal/agent-scenes.js';
import { hookIdentityFiles, managedTicketAccess } from '../src/internal/bundle.js';
import { creatorAuthor } from '../src/scenes/store.js';
import { modelUrls } from '../src/scenes/routes.js';
import { readSceneFiles } from '../src/scenery/source.js';
import { ids, insertJob } from './budget/fixture.js';
import { asUser, makeApp } from './helpers.js';
import { cave, checkout, CHEST, cleanupSceneRoots, GROUND, json, roots, setup } from './scenes-fixture.js';

afterEach(cleanupSceneRoots);

/** The internal routes as the game's daemon (hook secret `own`) sees them for ticket 1300. */
function agentApp(deps: ReturnType<typeof setup>, options?: Parameters<typeof agentSceneRoutes>[0]) {
  insertJob(deps, { id: ids.running });
  deps.registry.ticketJobResolver = async (repo, ticket) =>
    repo === 'instance/games' && ticket === '1300'
      ? {
          jobId: ids.running,
          gameId: ids.game,
          repo,
          kind: 'feature',
          game: { title: 'Dusk Helm', family: 'any', pov: 'iso', genre: 'adventure', multiplayer: false },
        }
      : null;
  const internal = createApp(deps);
  internal.route(
    '/internal',
    agentSceneRoutes(
      options ?? {
        identityForSecret: async (secret) =>
          secret === 'own'
            ? { repo: 'instance/games', slug: 'dusk-helm' }
            : secret === 'other'
              ? { repo: 'instance/games', slug: 'other' }
              : null,
      },
    ),
  );
  return internal;
}

describe('shared scene store', () => {
  it('reports an unavailable repository instead of a partial or empty runtime pool', async () => {
    const { root, game } = checkout();
    const deps = setup(root);
    const { app } = await makeApp(deps);
    const headers = asUser(ids.creator);
    const base = `/api/v1/games/${ids.game}`;
    const daemon = deps.db.select().from(schema.gameDaemons).get();
    if (!daemon) throw new Error('fixture');

    renameSync(join(game, 'scenes'), join(game, 'scenes-offline'));
    expect(await (await app.request(`${base}/scenes`, { headers })).json()).toEqual({ scenes: [] });
    renameSync(join(game, 'scenes-offline'), join(game, 'scenes'));

    // A missing registration must not hide the repository-only scene as an empty pool.
    deps.db.delete(schema.gameDaemons).where(eq(schema.gameDaemons.slug, daemon.slug)).run();
    expect((await app.request(`${base}/scenes`, { headers })).status).toBe(503);
    deps.db.insert(schema.gameDaemons).values(daemon).run();

    // Once the scene is in the shared store, the same outage must not return a partial pool either.
    expect((await app.request(`${base}/editor/scenes/goblin-cave`, { headers })).status).toBe(200);
    deps.db.delete(schema.gameDaemons).where(eq(schema.gameDaemons.slug, daemon.slug)).run();
    expect((await app.request(`${base}/scenes`, { headers })).status).toBe(503);
    deps.db.insert(schema.gameDaemons).values(daemon).run();

    // A dangling scenes directory is unavailable; an actually absent directory remains an empty pool.
    renameSync(join(game, 'scenes'), join(game, 'scenes-offline'));
    symlinkSync(join(game, 'missing-scenes'), join(game, 'scenes'));
    expect((await app.request(`${base}/scenes`, { headers })).status).toBe(503);
    rmSync(join(game, 'scenes'));
    renameSync(join(game, 'scenes-offline'), join(game, 'scenes'));
    expect(await (await app.request(`${base}/scenes`, { headers })).json()).toMatchObject({
      scenes: [{ scene: 'goblin-cave', rev: 1 }],
    });
  });

  it('reports unreadable repository scene files instead of returning an empty pool or missing head', async () => {
    const { root, game } = checkout();
    const log = join(game, 'scenes', 'goblin-cave.revs.jsonl');
    rmSync(log);
    mkdirSync(log);
    const { app } = await makeApp(setup(root));
    const headers = asUser(ids.creator);
    const base = `/api/v1/games/${ids.game}/scenes`;
    expect((await app.request(base, { headers })).status).toBe(503);
    expect((await app.request(`${base}/goblin-cave?rev=1&hash=${sha256Canonical(cave())}`, { headers })).status).toBe(
      503,
    );
  });

  it.each([
    ['a malformed head', 'scene.json', '{invalid'],
    ['a malformed log', 'revs.jsonl', '{invalid'],
    ['a truncated log', 'revs.jsonl', ''],
  ])('reports %s in a saved repository scene as unavailable', async (_reason, suffix, content) => {
    const { root, game } = checkout();
    const { app } = await makeApp(setup(root));
    const headers = asUser(ids.creator);
    const base = `/api/v1/games/${ids.game}/scenes`;
    const ref = { scene: 'goblin-cave', rev: 1, hash: sha256Canonical(cave()) };
    const read = `${base}/${ref.scene}?rev=${ref.rev}&hash=${ref.hash}`;
    expect(await (await app.request(base, { headers })).json()).toEqual({ scenes: [ref] });

    writeFileSync(join(game, 'scenes', `goblin-cave.${suffix}`), content);
    expect((await app.request(base, { headers })).status).toBe(503);
    expect((await app.request(read, { headers })).status).toBe(503);
  });

  it('reports repository scene files outside the scenes directory as unavailable', async () => {
    const { root, game } = checkout();
    const log = join(game, 'scenes', 'goblin-cave.revs.jsonl');
    renameSync(log, join(game, 'goblin-cave.revs.jsonl'));
    symlinkSync('../goblin-cave.revs.jsonl', log);
    const { app } = await makeApp(setup(root));
    const headers = asUser(ids.creator);
    const base = `/api/v1/games/${ids.game}/scenes`;
    const read = `${base}/goblin-cave?rev=1&hash=${sha256Canonical(cave())}`;
    expect((await app.request(base, { headers })).status).toBe(503);
    expect((await app.request(read, { headers })).status).toBe(503);
  });

  it('serves locked model previews when unrelated scenery data is invalid', async () => {
    const { root, game } = checkout();
    const bytes = Buffer.from('model preview fixture');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const id = 't3:dusk-helm/models/arch';
    const lockFile = join(game, 'assets.lock.json');
    const lock = JSON.parse(readFileSync(lockFile, 'utf8')) as { assets: { id: string; [key: string]: unknown }[] };
    lock.assets.push({
      id,
      path: 'arch.glb',
      source: 'vendored',
      sha256,
      license: 'fixture',
      rights: { uses: [], audience: 'private', redistribution: 'in-build', attribution: null },
      added: '2026-11-01',
    });
    lock.assets.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    writeFileSync(lockFile, JSON.stringify(lock));
    writeFileSync(join(game, 'arch.glb'), bytes);
    writeFileSync(join(game, 'scenery.json'), '{invalid');

    const { app } = await makeApp(setup(root));
    const headers = asUser(ids.creator);
    const scene = await app.request(`/api/v1/games/${ids.game}/editor/scenes/goblin-cave`, { headers });
    const data = (await scene.json()) as { models: Record<string, string> };
    expect(data.models[id]).toBeDefined();
    const model = await app.request(data.models[id]!, { headers });
    expect(model.status).toBe(200);
    expect(model.headers.get('content-type')).toBe('model/gltf-binary');
    expect(Buffer.from(await model.arrayBuffer())).toEqual(bytes);
  });

  it('lists and reads a repository scene before the editor has opened it', async () => {
    const { root } = checkout();
    const deps = setup(root);
    const { app } = await makeApp(deps);
    const path = `/api/v1/games/${ids.game}/scenes`;
    const headers = asUser(ids.creator);
    expect(await (await app.request(path, { headers })).json()).toEqual({
      scenes: [{ scene: 'goblin-cave', rev: 1, hash: sha256Canonical(cave()) }],
    });
    expect(
      await (await app.request(`${path}/goblin-cave?rev=1&hash=${sha256Canonical(cave())}`, { headers })).json(),
    ).toEqual({
      head: { rev: 1, doc: cave() },
    });
    expect((await app.request(`${path}/goblin-cave?rev=2&hash=${sha256Canonical(cave())}`, { headers })).status).toBe(
      409,
    );
    expect(deps.db.select().from(schema.sceneHeads).all()).toEqual([]);
    const original = await readSceneFiles(root, 'games/dusk-helm', 'goblin-cave');
    if (!original) throw new Error('fixture');
    const changed = structuredClone(original.head.doc);
    changed.layers.floor!.tiles!['2,2'] = { asset: GROUND };
    const next = commitScene({
      ...original,
      doc: changed,
      baseRev: 1,
      author: 'agent:1208',
      source: 'cli',
      label: 'updated',
      now: new Date(),
    });
    if (!next.ok || !next.revision) throw new Error('fixture');
    const sceneRoot = join(root, 'games', 'dusk-helm', 'scenes');
    writeFileSync(join(sceneRoot, 'goblin-cave.scene.json'), JSON.stringify(next.head));
    writeFileSync(
      join(sceneRoot, 'goblin-cave.revs.jsonl'),
      [...original.log, next.revision].map((revision) => JSON.stringify(revision)).join('\n') + '\n',
    );
    expect(await (await app.request(path, { headers })).json()).toEqual({
      scenes: [{ scene: 'goblin-cave', rev: 2, hash: sha256Canonical(next.head.doc) }],
    });
    expect(
      await (await app.request(`${path}/goblin-cave?rev=2&hash=${sha256Canonical(next.head.doc)}`, { headers })).json(),
    ).toEqual({ head: next.head });
    expect(deps.db.select().from(schema.sceneHeads).all()).toEqual([]);
  });

  it('uses saved repository history when an unsaved shared head exists', async () => {
    const { root, game } = checkout();
    const deps = setup(root);
    const scenes = join(game, 'scenes');
    renameSync(scenes, `${scenes}-pending`);
    const internal = agentApp(deps);
    const agentUrl = '/internal/jobs/by-ticket/1300/scenes/goblin-cave/scoped';
    const agentHeaders = { authorization: 'Bearer own', 'x-ogm-scene-game': 'dusk-helm' };
    const blank = { head: { rev: 0, doc: emptyScene('dusk-helm', 'goblin-cave', 'smallscaleint') }, log: [] };
    const seed = await internal.request(`${agentUrl}/seed`, json(blank, agentHeaders));
    expect(seed.status).toBe(200);
    expect(await (await internal.request(agentUrl, { headers: agentHeaders })).json()).toEqual(blank);
    renameSync(`${scenes}-pending`, scenes);

    const { app } = await makeApp(deps);
    const base = `/api/v1/games/${ids.game}/scenes`;
    const headers = asUser(ids.creator);
    const ref = { scene: 'goblin-cave', rev: 1, hash: sha256Canonical(cave()) };
    expect(await (await app.request(base, { headers })).json()).toEqual({ scenes: [ref] });
    const response = await app.request(`${base}/${ref.scene}?rev=${ref.rev}&hash=${ref.hash}`, { headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ head: { rev: 1, doc: cave() } });
    expect(deps.db.select().from(schema.sceneHeads).all()).toMatchObject([{ rev: 0 }]);
    expect(deps.db.select().from(schema.sceneRevisions).all()).toEqual([]);

    const editor = `/api/v1/games/${ids.game}/editor/scenes/goblin-cave`;
    expect(await (await app.request(editor, { headers })).json()).toMatchObject({ rev: 1, doc: cave() });
    expect(await (await internal.request(agentUrl, { headers: agentHeaders })).json()).toMatchObject({
      head: { rev: 1, doc: cave() },
      log: [{ rev: 1, author: 'agent:1208' }],
    });
    const edited = cave();
    edited.layers.floor!.tiles!['1,0'] = { asset: GROUND, facing: 'E' };
    const save = await app.request(`${editor}/revisions`, json({ baseRev: 1, doc: edited }, headers));
    expect(save.status).toBe(200);
    expect(await save.json()).toMatchObject({ rev: 2, saved: true });
  });

  it('lists, reads and opens an unseeded repository scene after its game is renamed', async () => {
    const { root } = checkout();
    const deps = setup(root);
    const { app } = await makeApp(deps);
    deps.db
      .insert(schema.gameSlugs)
      .values({ slug: 'dusk-helm', gameId: ids.game, createdAt: new Date().toISOString() })
      .run();
    deps.db.update(schema.games).set({ slug: 'renamed-game' }).where(eq(schema.games.id, ids.game)).run();
    const headers = asUser(ids.creator);
    const base = `/api/v1/games/${ids.game}`;
    const ref = { scene: 'goblin-cave', rev: 1, hash: sha256Canonical(cave()) };
    expect(await (await app.request(`${base}/editor/scenes`, { headers })).json()).toMatchObject({
      scenes: [{ id: 'goblin-cave', rev: 1 }],
    });
    expect(await (await app.request(`${base}/scenes`, { headers })).json()).toEqual({ scenes: [ref] });
    expect(await (await app.request(`${base}/scenes/${ref.scene}?rev=1&hash=${ref.hash}`, { headers })).json()).toEqual(
      {
        head: { rev: 1, doc: cave() },
      },
    );
    const internal = agentApp(deps);
    const agentUrl = 'http://127.0.0.1/internal/jobs/by-ticket/1300/scenes/goblin-cave/scoped';
    expect((await internal.request(agentUrl, { headers: { authorization: 'Bearer own' } })).status).toBe(403);
    expect(
      (
        await internal.request(agentUrl, {
          headers: { authorization: 'Bearer other', 'x-ogm-scene-game': 'dusk-helm' },
        })
      ).status,
    ).toBe(404);
    expect(
      (await internal.request(agentUrl, { headers: { authorization: 'Bearer own', 'x-ogm-scene-game': 'dusk-helm' } }))
        .status,
    ).toBe(200);
    expect(
      (
        await internal.request(agentUrl, {
          headers: { authorization: 'Bearer own', 'x-ogm-scene-game': 'renamed-game' },
        })
      ).status,
    ).toBe(200);
    expect((await app.request(`${base}/editor/scenes/${ref.scene}`, { headers })).status).toBe(200);
  });
  it('does not let a shared repository daemon read another game’s scene', async () => {
    const { root } = checkout();
    const deps = setup(root);
    const sibling = 'sibling-game';
    deps.db
      .insert(schema.games)
      .values({
        id: sibling,
        ownerId: ids.other,
        slug: 'sibling',
        title: 'Sibling',
        visibility: 'private',
        repoVisibility: 'private',
        githubOwner: 'instance',
        githubRepo: 'games',
        githubPath: 'games/dusk-helm',
        createdAt: new Date().toISOString(),
      })
      .run();
    insertJob(deps, { id: 'sibling-job', gameId: sibling });
    deps.db
      .insert(schema.sceneHeads)
      .values({
        gameId: sibling,
        scene: 'goblin-cave',
        rev: 1,
        doc: JSON.stringify({ ...cave(), game: 'sibling' }),
        updatedAt: new Date().toISOString(),
      })
      .run();
    deps.registry.ticketJobResolver = async () => ({
      jobId: 'sibling-job',
      gameId: sibling,
      repo: 'instance/games',
      kind: 'feature',
      game: { title: 'Sibling', family: 'any', pov: 'iso', genre: 'adventure', multiplayer: false },
    });
    const internal = createApp(deps);
    internal.route(
      '/internal',
      agentSceneRoutes({ identityForSecret: async () => ({ repo: 'instance/games', slug: 'dusk-helm' }) }),
    );
    const url = 'http://127.0.0.1/internal/jobs/by-ticket/1300/scenes/goblin-cave/scoped';
    expect(
      (await internal.request(url, { headers: { authorization: 'Bearer own', 'x-ogm-scene-game': 'dusk-helm' } }))
        .status,
    ).toBe(404);
  });
  it('allows the assigned shared daemon to pull an editor save only with its ticket-scoped workspace grant', async () => {
    const { root } = checkout();
    const deps = setup(root);
    deps.db
      .update(schema.games)
      .set({ githubOwner: 'instance', githubRepo: 'games' })
      .where(eq(schema.games.id, ids.game))
      .run();
    const home = mkdtempSync(join(tmpdir(), 'ogm-scenes-grant-'));
    roots.push(home);
    // Registering a second game to reuse a repository daemon leaves the first game's daemon slug unchanged.
    const daemon = join(home, '.config/ogm/daemons/dusk-helm');
    const workspace = 'a'.repeat(64);
    const grant = '12345678-1234-1234-1234-123456789abc';
    const secret = 'test-shared-daemon-secret';
    mkdirSync(join(daemon, 'preview-grants'), { recursive: true });
    writeFileSync(join(daemon, 'hook-secret'), secret);
    writeFileSync(
      join(daemon, 'preview-grants', `${workspace}.json`),
      JSON.stringify({ ticket: '1300', game: 'dusk-helm', grant, expires: Date.now() + 60_000 }),
    );
    const token = mintPreviewToken(secret, '1300', grant, 'dusk-helm');
    const ticketAccess = vi.fn(managedTicketAccess(home));
    const internal = agentApp(deps, { identityForSecret: hookIdentityFiles(home), ticketAccess });
    const sibling = 'other-shared-game';
    deps.db
      .insert(schema.games)
      .values({
        id: sibling,
        ownerId: ids.other,
        slug: 'other-shared',
        title: 'Other game',
        visibility: 'private',
        repoVisibility: 'private',
        githubOwner: 'instance',
        githubRepo: 'games',
        githubPath: 'games/other-shared',
        createdAt: new Date().toISOString(),
      })
      .run();
    insertJob(deps, { id: 'other-shared-job', gameId: sibling });
    deps.registry.ticketJobResolver = async (repo, ticket) =>
      repo === 'instance/games' && (ticket === '1300' || ticket === '1301')
        ? {
            jobId: ticket === '1300' ? ids.running : 'other-shared-job',
            gameId: ticket === '1300' ? ids.game : sibling,
            repo,
            kind: 'feature',
            game: { title: 'Game', family: 'any', pov: 'iso', genre: 'adventure', multiplayer: false },
          }
        : null;
    const { app } = await makeApp(deps);
    const editor = `/api/v1/games/${ids.game}/editor/scenes/goblin-cave`;
    const creator = asUser(ids.creator);
    const doc = cave();
    doc.layers.floor!.tiles!['2,2'] = { asset: GROUND };
    expect((await app.request(editor, { headers: creator })).status).toBe(200);
    expect((await app.request(`${editor}/revisions`, json({ baseRev: 1, doc }, creator))).status).toBe(200);

    const url = 'http://127.0.0.1/internal/jobs/by-ticket/1300/scenes/goblin-cave/scoped';
    const headers = {
      authorization: `Bearer ${secret}`,
      'x-ogm-preview-token': token,
      'x-ogm-workspace': workspace,
      'x-ogm-scene-game': 'dusk-helm',
    };
    expect(
      (await internal.request(url, { headers: { authorization: `Bearer ${secret}`, 'x-ogm-scene-game': 'dusk-helm' } }))
        .status,
    ).toBe(404);
    expect((await internal.request(url, { headers: { ...headers, 'x-ogm-workspace': 'b'.repeat(64) } })).status).toBe(
      404,
    );
    expect((await internal.request(url.replace('/1300/', '/1301/'), { headers })).status).toBe(404);
    expect(ticketAccess).toHaveBeenCalledWith(token, workspace, 'instance/games', '1301', deps);
    const siblingHeaders = { ...headers, 'x-ogm-scene-game': 'other-shared' };
    expect((await internal.request(url, { headers: siblingHeaders })).status).toBe(403);
    expect((await internal.request(`${url}/seed`, json({}, siblingHeaders))).status).toBe(403);
    expect((await internal.request(`${url}`, json({}, siblingHeaders))).status).toBe(403);
    const wrongGame = { ...cave(), game: 'another-game', scene: 'stolen' };
    const wrongPush = await internal.request(
      `${url.replace('/goblin-cave', '/stolen')}`,
      json({ baseRev: 0, doc: wrongGame }, headers),
    );
    expect(wrongPush.status).toBe(400);
    expect(deps.db.select().from(schema.sceneHeads).where(eq(schema.sceneHeads.scene, 'stolen')).all()).toEqual([]);
    const blank = await internal.request(
      `${url.replace('/goblin-cave', '/blank')}`,
      json({ baseRev: 0, doc: emptyScene('dusk-helm', 'blank', 'smallscaleint') }, headers),
    );
    expect(await blank.json()).toMatchObject({ ok: true, revision: null, store: null });
    expect(deps.db.select().from(schema.sceneHeads).where(eq(schema.sceneHeads.scene, 'blank')).all()).toEqual([]);
    const zero = emptyScene('dusk-helm', 'zero', 'smallscaleint');
    const zeroUrl = url.replace('/goblin-cave', '/zero');
    expect(
      (await internal.request(`${zeroUrl}/seed`, json({ head: { rev: 0, doc: zero }, log: [] }, headers))).status,
    ).toBe(200);
    const noChange = await internal.request(`${zeroUrl}`, json({ baseRev: 0, doc: zero }, headers));
    expect(await noChange.json()).toMatchObject({ ok: true, revision: null, store: null });
    const read = await internal.request(url, { headers });
    expect(read.headers.get('x-ogm-scene-game')).toBe('dusk-helm');
    const missing = await internal.request(url.replace('/goblin-cave', '/missing'), { headers });
    expect(missing.status).toBe(404);
    expect(missing.headers.get('x-ogm-scene-game')).toBe('dusk-helm');
    expect(read.status).toBe(200);
    const pulled = (await read.json()) as { head: { rev: number; doc: SceneDoc } };
    expect(pulled).toMatchObject({
      head: { rev: 2, doc: { layers: { floor: { tiles: { '2,2': { asset: GROUND } } } } } },
    });
    pulled.head.doc.layers.extra = { kind: 'objects', order: 3 };
    pulled.head.doc.objects.torch = { asset: 'torch', layer: 'extra', pose: { x: 1, y: 1 } };
    const push = await internal.request(`${url}`, json({ baseRev: pulled.head.rev, doc: pulled.head.doc }, headers));
    expect(await push.json()).toMatchObject({
      ok: true,
      head: { rev: 3 },
      store: { head: { rev: 3 }, log: [{}, {}, {}] },
    });

    const siblingWorkspace = 'b'.repeat(64);
    writeFileSync(
      join(daemon, 'preview-grants', `${siblingWorkspace}.json`),
      JSON.stringify({ ticket: '1301', game: 'dusk-helm', grant, expires: Date.now() + 60_000 }),
    );
    const ownSiblingHeaders = {
      ...siblingHeaders,
      'x-ogm-preview-token': mintPreviewToken(secret, '1301', grant, 'dusk-helm'),
      'x-ogm-workspace': siblingWorkspace,
    };
    const siblingUrl = url.replace('/1300/', '/1301/');
    mkdirSync(join(root, 'games', 'other-shared'));
    const siblingDoc = { ...cave(), game: 'other-shared' };
    const siblingPush = await internal.request(siblingUrl, json({ baseRev: 0, doc: siblingDoc }, ownSiblingHeaders));
    expect(await siblingPush.json()).toMatchObject({ ok: true, head: { rev: 1, doc: siblingDoc } });

    // A game with its own daemon is never accessible through another daemon's scoped ticket.
    const shared = deps.db.select().from(schema.gameDaemons).where(eq(schema.gameDaemons.slug, 'dusk-helm')).get();
    if (!shared) throw new Error('fixture');
    deps.db
      .insert(schema.gameDaemons)
      .values({ ...shared, slug: 'other-shared', port: shared.port + 1 })
      .run();
    expect((await internal.request(siblingUrl, { headers: ownSiblingHeaders })).status).toBe(404);
  });
  it('does not treat an unavailable repository as a missing scene for agent reads or writes', async () => {
    const { root, game } = checkout();
    const files = await readSceneFiles(root, 'games/dusk-helm', 'goblin-cave');
    if (!files) throw new Error('fixture');
    const deps = setup(root);
    const internal = agentApp(deps);
    const url = 'http://127.0.0.1/internal/jobs/by-ticket/1300/scenes/goblin-cave/scoped';
    const headers = { authorization: 'Bearer own', 'x-ogm-scene-game': 'dusk-helm' };
    renameSync(game, `${game}-offline`);
    expect((await internal.request(url, { headers })).status).toBe(503);
    expect((await internal.request(`${url}/seed`, json(files, headers))).status).toBe(503);
    expect((await internal.request(`${url}`, json({ baseRev: 0, doc: cave() }, headers))).status).toBe(503);
    expect(deps.db.select().from(schema.sceneHeads).all()).toEqual([]);
    renameSync(`${game}-offline`, game);
    const restored = await internal.request(url, { headers });
    expect(restored.status).toBe(200);
    expect(await restored.json()).toMatchObject({ head: files.head });
  });
  it('creates a blank model scene for the editor without replacing an existing scene', async () => {
    const { root } = checkout();
    const { app } = await makeApp(setup(root));
    const path = `/api/v1/games/${ids.game}/editor/scenes/new-room`;
    const options = { method: 'POST', headers: asUser(ids.creator) };
    const response = await app.request(path, options);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      rev: 1,
      doc: { game: 'dusk-helm', scene: 'new-room', packAdapter: 'models-3d', layers: { objects: { kind: 'objects' } } },
    });
    expect((await app.request(path, options)).status).toBe(409);
    expect((await app.request(path, { method: 'POST', headers: asUser(ids.other) })).ok).toBe(false);
  });
  it('keeps missing pre-existing scenes distinct from creation conflicts', async () => {
    const { root } = checkout();
    const { app } = await makeApp(setup(root));
    const doc = { ...cave(), scene: 'missing' };
    const response = await app.request(
      `/api/v1/games/${ids.game}/editor/scenes/missing/revisions`,
      json({ baseRev: 1, doc }, asUser(ids.creator)),
    );
    expect(response.status).toBe(404);
  });
  it('keeps the creator layer protected while agents can add their own model layer', async () => {
    const { root } = checkout();
    const deps = setup(root);
    const { app } = await makeApp(deps);
    const created = await app.request(`/api/v1/games/${ids.game}/editor/scenes/new-room`, {
      method: 'POST',
      headers: asUser(ids.creator),
    });
    const head = (await created.json()) as { rev: number; doc: SceneDoc };
    expect(head.doc.layers.objects?.lockedBy).toBe('creator');
    const internal = agentApp(deps);
    const path = 'http://127.0.0.1/internal/jobs/by-ticket/1300/scenes/new-room/scoped';
    const headers = { authorization: 'Bearer own', 'x-ogm-scene-game': 'dusk-helm' };
    const blocked = structuredClone(head.doc);
    blocked.objects.wall = { asset: 't1:kenney/wall', layer: 'objects', pose: { x: 1, y: 1 } };
    expect(
      await (await internal.request(`${path}`, json({ baseRev: head.rev, doc: blocked }, headers))).json(),
    ).toMatchObject({
      ok: false,
      conflicts: [expect.objectContaining({ unit: 'object:wall', reason: 'creator_locked' })],
    });
    const allowed = structuredClone(head.doc);
    allowed.layers['agent-objects'] = { kind: 'objects', order: 1 };
    allowed.objects.wall = { asset: 't1:kenney/wall', layer: 'agent-objects', pose: { x: 1, y: 1 } };
    expect(
      await (await internal.request(`${path}`, json({ baseRev: head.rev, doc: allowed }, headers))).json(),
    ).toMatchObject({
      ok: true,
      head: { rev: head.rev + 1 },
    });
  });
  it('does not create a scene when the repository checkout is unavailable', async () => {
    const { root, game } = checkout();
    const deps = setup(root);
    const { app } = await makeApp(deps);
    renameSync(game, `${game}-offline`);
    const response = await app.request(`/api/v1/games/${ids.game}/editor/scenes/goblin-cave`, {
      method: 'POST',
      headers: asUser(ids.creator),
    });
    expect(response.status).toBe(503);
    const revision = await app.request(
      `/api/v1/games/${ids.game}/editor/scenes/goblin-cave/revisions`,
      json({ baseRev: 0, doc: cave() }, asUser(ids.creator)),
    );
    expect(revision.status).toBe(503);
    expect(deps.db.select().from(schema.sceneHeads).all()).toEqual([]);
    renameSync(`${game}-offline`, game);
    expect((await readSceneFiles(root, 'games/dusk-helm', 'goblin-cave'))?.head.doc).toEqual(cave());
  });
  it('does not shadow a repository scene whose revision log cannot be read', async () => {
    const { root, game } = checkout();
    const deps = setup(root);
    const { app } = await makeApp(deps);
    writeFileSync(join(game, 'scenes', 'goblin-cave.revs.jsonl'), 'not valid json\n');
    const response = await app.request(`/api/v1/games/${ids.game}/editor/scenes/goblin-cave`, {
      method: 'POST',
      headers: asUser(ids.creator),
    });
    expect(response.status).toBe(409);
    const revision = await app.request(
      `/api/v1/games/${ids.game}/editor/scenes/goblin-cave/revisions`,
      json({ baseRev: 0, doc: cave() }, asUser(ids.creator)),
    );
    expect(revision.status).toBe(409);
    expect(deps.db.select().from(schema.sceneHeads).all()).toEqual([]);
  });
  it('does not create a scene while its scenes directory is a dangling symlink', async () => {
    const { root, game } = checkout();
    const deps = setup(root);
    const { app } = await makeApp(deps);
    renameSync(join(game, 'scenes'), join(game, 'scenes-offline'));
    symlinkSync('missing-target', join(game, 'scenes'));
    const response = await app.request(`/api/v1/games/${ids.game}/editor/scenes/goblin-cave`, {
      method: 'POST',
      headers: asUser(ids.creator),
    });
    expect(response.status).toBe(503);
    expect(deps.db.select().from(schema.sceneHeads).all()).toEqual([]);
  });
  it('offers only locked GLB models through the authenticated asset route', () => {
    const lock = {
      assets: [
        { id: 'model', path: 'Models/Stone Wall.GLB', sha256: 'a'.repeat(64) },
        { id: 'texture', path: 'texture.png', sha256: 'b'.repeat(64) },
      ],
    } as AssetsLock;
    expect(modelUrls('game', lock)).toEqual({
      model: `/api/v1/games/game/scenery/assets/0/${'a'.repeat(64)}/Models/Stone%20Wall.GLB`,
    });
  });
  it('creates a model scene as the creator and exposes its saved revision', async () => {
    const { root } = checkout();
    const deps = setup(root);
    const { app } = await makeApp(deps);
    const doc: SceneDoc = {
      schemaVersion: 1,
      game: 'dusk-helm',
      scene: 'new-room',
      packAdapter: 'models-3d',
      bounds: { width: 4, height: 4 },
      layers: { objects: { kind: 'objects', order: 0 } },
      objects: { wall: { asset: 't1:kenney/wall', layer: 'objects', pose: { x: 1, y: 2 }, rotation: 90 } },
      hd2d: {},
    };
    const headers = asUser(ids.creator);
    const path = `/api/v1/games/${ids.game}`;
    const saved = await app.request(`${path}/editor/scenes/new-room/revisions`, json({ baseRev: 0, doc }, headers));
    expect(saved.status).toBe(200);
    const result = (await saved.json()) as { rev: number; doc: SceneDoc };
    expect(result.rev).toBe(1);
    const read = await app.request(`${path}/scenes/new-room?rev=${result.rev}&hash=${sha256Canonical(result.doc)}`, {
      headers,
    });
    expect(await read.json()).toEqual({ head: { rev: result.rev, doc: result.doc } });
    expect(
      (await app.request(`${path}/editor/scenes/other/revisions`, json({ baseRev: 0, doc }, headers))).status,
    ).toBe(400);
  });
  it('exposes the saved scene head for play without granting editing or leaking other games', async () => {
    const { root } = checkout();
    const deps = setup(root);
    const { app } = await makeApp(deps);
    const editor = `/api/v1/games/${ids.game}/editor/scenes/goblin-cave`;
    const runtime = `/api/v1/games/${ids.game}/scenes`;
    const headers = asUser(ids.creator);
    const opened = (await (await app.request(editor, { headers })).json()) as { rev: number; doc: SceneDoc };
    const doc = structuredClone(opened.doc);
    doc.layers.floor!.tiles!['2,2'] = { asset: GROUND };
    const saved = (await (
      await app.request(`${editor}/revisions`, json({ baseRev: opened.rev, doc }, headers))
    ).json()) as { rev: number; doc: SceneDoc };
    expect((await app.request(runtime)).status).toBe(401);
    expect((await app.request(runtime, { headers: asUser(ids.other) })).status).toBe(404);
    const result = await app.request(runtime, { headers });
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({
      scenes: [{ scene: 'goblin-cave', rev: saved.rev, hash: sha256Canonical(saved.doc) }],
    });
    const read = await app.request(`${runtime}/goblin-cave?rev=${saved.rev}&hash=${sha256Canonical(saved.doc)}`, {
      headers,
    });
    expect(await read.json()).toEqual({ head: { rev: saved.rev, doc: saved.doc } });
    expect(
      (await app.request(`${runtime}/goblin-cave?rev=${opened.rev}&hash=${sha256Canonical(saved.doc)}`, { headers }))
        .status,
    ).toBe(409);
    expect((await app.request(`${runtime}/missing?rev=1&hash=${sha256Canonical(saved.doc)}`, { headers })).status).toBe(
      404,
    );
    const now = new Date('2026-11-01T00:00:00Z');
    deps.db
      .insert(schema.user)
      .values({
        id: ids.other,
        email: `${ids.other}@example.test`,
        name: 'Someone',
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    deps.db
      .insert(schema.gameAccess)
      .values({
        gameId: ids.game,
        email: `${ids.other}@example.test`,
        access: 'play',
        updatedBy: ids.creator,
        updatedAt: now.toISOString(),
      })
      .run();
    expect((await app.request(runtime, { headers: asUser(ids.other) })).ok).toBe(false);
    expect((await app.request(`${editor}/revisions`, json({ baseRev: saved.rev, doc }, asUser(ids.other)))).ok).toBe(
      false,
    );
  });
  it('does not expose live editor heads to QA users who own or have an edit grant', async () => {
    const { root } = checkout();
    const deps = setup(root);
    const now = new Date();
    deps.db
      .insert(schema.user)
      .values({
        id: ids.other,
        email: `${ids.other}@example.test`,
        name: 'QA',
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    deps.db
      .insert(schema.gameAccess)
      .values({
        gameId: ids.game,
        email: `${ids.other}@example.test`,
        access: 'edit',
        updatedBy: ids.creator,
        updatedAt: now.toISOString(),
      })
      .run();
    deps.registry.principalResolvers.unshift(async (c) => {
      const id = c.req.header('x-qa-user');
      return id === ids.creator || id === ids.other
        ? { kind: 'user', userId: id, displayName: 'QA', platformRole: 'qa', capability: 'creator' }
        : null;
    });
    const { app } = await makeApp(deps);
    for (const id of [ids.creator, ids.other]) {
      const headers = { 'x-qa-user': id };
      expect((await app.request(`/api/v1/games/${ids.game}/scenes`, { headers })).status).toBe(404);
      expect((await app.request(`/api/v1/games/${ids.game}/editor/scenes/goblin-cave`, { headers })).status).toBe(403);
    }
  });
  it('reads a saved runtime head without loading the scene revision history', async () => {
    const { root } = checkout();
    const deps = setup(root);
    const { app } = await makeApp(deps);
    const headers = asUser(ids.creator);
    const base = `/api/v1/games/${ids.game}`;
    const opened = await app.request(`${base}/editor/scenes/goblin-cave`, { headers });
    expect(opened.status).toBe(200);
    deps.db
      .update(schema.sceneRevisions)
      .set({ revision: 'unreadable' })
      .where(eq(schema.sceneRevisions.gameId, ids.game))
      .run();
    const response = await app.request(`${base}/scenes/goblin-cave?rev=1&hash=${sha256Canonical(cave())}`, { headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ head: { rev: 1, doc: cave() } });
  });
  it('rejects a different scene document that reuses the listed revision number', async () => {
    const { root } = checkout();
    const deps = setup(root);
    const { app } = await makeApp(deps);
    const headers = asUser(ids.creator);
    const path = `/api/v1/games/${ids.game}/scenes`;
    const listed = (await (await app.request(path, { headers })).json()) as {
      scenes: { scene: string; rev: number; hash: string }[];
    };
    const ref = listed.scenes[0]!;
    expect(ref.hash).toBe(sha256Canonical(cave()));
    const replacement = cave();
    replacement.layers.floor!.tiles!['2,2'] = { asset: GROUND };
    deps.db
      .insert(schema.sceneHeads)
      .values({
        gameId: ids.game,
        scene: ref.scene,
        rev: ref.rev,
        doc: JSON.stringify(replacement),
        updatedAt: new Date().toISOString(),
      })
      .run();
    const response = await app.request(`${path}/${ref.scene}?rev=${ref.rev}&hash=${ref.hash}`, { headers });
    expect(response.status).toBe(409);
  });
  it("saves Kevin's map edits as his revisions, which the agent pulls and cannot overwrite", async () => {
    const { root } = checkout();
    const deps = setup(root);
    const { app } = await makeApp(deps);
    const sceneUrl = `/api/v1/games/${ids.game}/editor/scenes/goblin-cave`;

    expect((await app.request(sceneUrl)).status).toBe(401);
    expect((await app.request(sceneUrl, { headers: asUser(ids.other) })).status).toBe(404);
    const opened = await app.request(sceneUrl, { headers: asUser(ids.creator) });
    expect(opened.status).toBe(200);
    const open = (await opened.json()) as { rev: number; doc: SceneDoc; author: string; sprites: unknown };
    // The first open starts the shared store from the repository's copy, history included.
    expect(open).toMatchObject({ rev: 1, author: 'agent:1208', doc: cave() });
    // A game-made floor drawn once is drawn from its own file; a locked image the scene does not use is not offered.
    expect(open.sprites).toEqual({
      [GROUND]: { facings: { E: `/api/v1/games/${ids.game}/scenery/assets/1/${'c'.repeat(64)}/ground.png` } },
      [CHEST]: {
        facings: {
          E: `/api/v1/games/${ids.game}/scenery/assets/0/${'a'.repeat(64)}/Chest%20A1_E.png`,
          N: `/api/v1/games/${ids.game}/scenery/assets/0/${'a'.repeat(64)}/Chest%20A1_N.png`,
        },
      },
    });

    // Kevin moves the chest and paints a floor cell.
    const edited = structuredClone(open.doc);
    delete edited.layers.decor!.tiles!['1,1'];
    edited.layers.decor!.tiles!['2,2'] = { asset: CHEST, facing: 'N' };
    edited.layers.floor!.tiles!['1,0'] = { asset: GROUND, facing: 'E' };
    const saveUrl = `${sceneUrl}/revisions`;
    expect((await app.request(saveUrl, json({ baseRev: 1, doc: edited }, asUser(ids.other)))).status).toBe(404);
    const saved = await app.request(
      saveUrl,
      json({ baseRev: 1, doc: edited, label: 'Moved the chest' }, asUser(ids.creator)),
    );
    expect(saved.status).toBe(200);
    const after = (await saved.json()) as { rev: number; doc: SceneDoc };
    expect(after.rev).toBe(2);
    expect(after.doc.layers.decor!.tiles!['2,2']).toEqual({ asset: CHEST, facing: 'N', lockedBy: 'creator' });

    // Reload: the store, not the repository copy, is what opens and what the scene chips list.
    const reopened = (await (await app.request(sceneUrl, { headers: asUser(ids.creator) })).json()) as {
      rev: number;
      author: string;
    };
    expect(reopened).toMatchObject({ rev: 2, author: 'kevin' });
    const list = await app.request(`/api/v1/games/${ids.game}/editor/scenes`, { headers: asUser(ids.creator) });
    expect(((await list.json()) as { scenes: unknown[] }).scenes).toEqual([
      expect.objectContaining({ id: 'goblin-cave', rev: 2, author: 'kevin' }),
    ]);

    // The agent's daemon reads the same store for its own ticket.
    const internal = agentApp(deps);
    const agentUrl = 'http://127.0.0.1/internal/jobs/by-ticket/1300/scenes/goblin-cave/scoped';
    const auth = (secret: string) => ({ authorization: `Bearer ${secret}`, 'x-ogm-scene-game': 'dusk-helm' });
    expect((await internal.request(agentUrl)).status).toBe(401);
    expect((await internal.request(agentUrl, { headers: auth('other') })).status).toBe(404);
    expect((await internal.request(agentUrl.replace('1300', '9'), { headers: auth('own') })).status).toBe(404);
    const pulled = (await (await internal.request(agentUrl, { headers: auth('own') })).json()) as {
      head: { rev: number; doc: SceneDoc };
      log: { author: string; source: string }[];
    };
    expect(pulled.head.rev).toBe(2);
    expect(pulled.log.map(({ author, source }) => [author, source])).toEqual([
      ['agent:1208', 'cli'],
      ['creator', 'editor'],
    ]);

    // Starting from the old base, the agent's change to Kevin's chest is refused; its other edit, alone, applies.
    const mine = cave();
    mine.layers.decor!.tiles!['2,2'] = { asset: CHEST, facing: 'W' };
    const refused = await internal.request(`${agentUrl}`, json({ baseRev: 1, doc: mine }, auth('own')));
    expect(await refused.json()).toMatchObject({
      ok: false,
      conflicts: [expect.objectContaining({ unit: 'tile:decor:2,2', reason: 'creator_locked', by: 'kevin' })],
    });
    const next = structuredClone(pulled.head.doc);
    next.layers.floor!.tiles!['3,3'] = { asset: GROUND, facing: 'E' };
    const pushed = (await (
      await internal.request(`${agentUrl}`, json({ baseRev: 2, doc: next }, auth('own')))
    ).json()) as {
      ok: boolean;
      head: { rev: number; doc: SceneDoc };
      revision: { author: string };
    };
    expect(pushed).toMatchObject({ ok: true, head: { rev: 3 }, revision: { author: 'agent:1300' } });
    expect(pushed.head.doc.layers.decor!.tiles!['2,2']).toEqual({ asset: CHEST, facing: 'N', lockedBy: 'creator' });

    // The push lists at once (#1212): the scene chips credit #1208, which started it, and #1300's review card finds rev 3.
    const listed = await app.request(`/api/v1/games/${ids.game}/editor/scenes`, { headers: asUser(ids.creator) });
    expect(((await listed.json()) as { scenes: unknown[] }).scenes).toEqual([
      expect.objectContaining({
        id: 'goblin-cave',
        rev: 3,
        author: 'agent:1300',
        ticket: '1208',
        agents: { '1208': 1, '1300': 3 },
      }),
    ]);

    // A seed never overwrites a store that exists.
    const seed = await internal.request(
      `${agentUrl}/seed`,
      json({ head: { rev: 0, doc: cave() }, log: [] }, auth('own')),
    );
    expect(((await seed.json()) as { head: { rev: number } }).head.rev).toBe(3);
  });

  it("refuses to start a shared scene from history that isn't this game's agents' own", async () => {
    const { root, game } = checkout();
    const deps = setup(root);
    const { app } = await makeApp(deps);
    // A scene file copied in from another game is not this game's scene: it neither opens nor lists.
    const stolen = { ...cave(), game: 'other-game', scene: 'stolen' };
    const first = commitScene({
      head: { rev: 0, doc: emptyScene('other-game', 'stolen', 'smallscaleint') },
      log: [],
      doc: stolen,
      baseRev: 0,
      author: 'agent:7',
      source: 'cli',
      label: '',
      now: new Date('2026-11-22T00:00:00Z'),
    });
    if (!first.ok || !first.revision) throw new Error('fixture');
    writeFileSync(join(game, 'scenes', 'stolen.scene.json'), JSON.stringify(first.head));
    writeFileSync(join(game, 'scenes', 'stolen.revs.jsonl'), `${JSON.stringify(first.revision)}\n`);
    const opened = await app.request(`/api/v1/games/${ids.game}/editor/scenes/stolen`, {
      headers: asUser(ids.creator),
    });
    expect(opened.status).toBe(404);
    const list = await app.request(`/api/v1/games/${ids.game}/editor/scenes`, { headers: asUser(ids.creator) });
    expect(((await list.json()) as { scenes: { id: string }[] }).scenes.map((scene) => scene.id)).toEqual([
      'goblin-cave',
    ]);

    // An agent's seed may carry only agents' revisions, in order: a revision it names as Kevin's would lock units
    // against every other agent, and only the API records Kevin's saves.
    const internal = agentApp(deps);
    const url = 'http://127.0.0.1/internal/jobs/by-ticket/1300/scenes/crypt/scoped';
    const seed = (log: SceneRevision[]) =>
      internal.request(
        `${url}/seed`,
        json(
          { head: { rev: log.length, doc: { ...cave(), scene: 'crypt' } }, log },
          { authorization: 'Bearer own', 'x-ogm-scene-game': 'dusk-helm' },
        ),
      );
    const revision = (rev: number, author: string): SceneRevision => ({
      rev,
      parentRev: rev - 1,
      baseRev: rev - 1,
      author,
      source: author === 'kevin' ? 'editor' : 'cli',
      label: '',
      createdAt: '2026-11-22T00:00:00.000Z',
      changes: [],
      docHash: 'a'.repeat(64),
    });
    expect((await seed([revision(1, 'agent:1208'), revision(2, 'kevin')])).status).toBe(400);
    expect((await seed([revision(2, 'agent:1208'), revision(1, 'agent:1208')])).status).toBe(400);
    expect(
      (await internal.request(url, { headers: { authorization: 'Bearer own', 'x-ogm-scene-game': 'dusk-helm' } }))
        .status,
    ).toBe(404);
    const ok = await seed([revision(1, 'agent:1208')]);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { head: { rev: number } }).head.rev).toBe(1);
  });

  it('lists a created scene on reload and while the game checkout is offline', async () => {
    const { root, game } = checkout();
    const { app } = await makeApp(setup(root));
    const listUrl = `/api/v1/games/${ids.game}/editor/scenes`;
    const created = await app.request(`${listUrl}/scene-1`, { method: 'POST', headers: asUser(ids.creator) });
    expect(created.status).toBe(201);

    const list = await app.request(listUrl, { headers: asUser(ids.creator) });
    expect(await list.json()).toMatchObject({
      scenes: expect.arrayContaining([expect.objectContaining({ id: 'scene-1', rev: 1, author: 'kevin' })]),
    });

    // The shared history keeps the scene list usable while the repository checkout is offline.
    renameSync(game, `${game}-offline`);
    const offlineList = await app.request(listUrl, { headers: asUser(ids.creator) });
    expect(offlineList.status).toBe(200);
    expect(await offlineList.json()).toMatchObject({ scenes: [{ id: 'scene-1', rev: 1, author: 'kevin' }] });
    expect((await app.request(listUrl, { headers: asUser(ids.other) })).status).toBe(404);
  });

  it('reports the scene source unavailable when the checkout is offline and nothing is shared', async () => {
    const { root, game } = checkout();
    const { app } = await makeApp(setup(root));
    const listUrl = `/api/v1/games/${ids.game}/editor/scenes`;
    renameSync(game, `${game}-offline`);
    const list = await app.request(listUrl, { headers: asUser(ids.creator) });
    expect(list.status).toBe(404);
    expect(await list.json()).toMatchObject({ error: 'scenery_source_unavailable' });
  });

  it('names the creator by a slug of their display name', () => {
    expect(creatorAuthor('Kevin')).toBe('kevin');
    expect(creatorAuthor('Ana María Ruiz')).toBe('ana-maria-ruiz');
    expect(creatorAuthor('42')).toBe('creator');
  });
});
