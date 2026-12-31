import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { buildIndex, writeIndex } from '@ogm/asset-cards';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BlobHash, BlobStore } from '@ogm/blob-store';
import { schema } from '@ogm/db';
import { emptyScene } from '@ogm/design-log';
import { createApp } from '../src/app/app.js';
import { sceneryRoutes } from '../src/scenery/routes.js';
import { listSceneDocs, readSceneryFile, readScenerySource } from '../src/scenery/source.js';
import { insertChatRow } from '../src/build-chat/store.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const roots: string[] = [];
const LIBRARY_FIXTURE = fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url));
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'ogm-scenery-source-'));
  roots.push(root);
  const game = join(root, 'games', 'fixture');
  mkdirSync(join(game, 'models'), { recursive: true });
  const model = Buffer.from('locked model');
  writeFileSync(join(game, 'models', 'tree model.glb'), model);
  const id = 't3:fixture/models/tree';
  const lock = {
    version: 1,
    family: 'chunky-low-poly',
    pov: 'follow',
    assets: [
      {
        id,
        path: 'models/tree model.glb',
        source: 'vendored',
        sha256: createHash('sha256').update(model).digest('hex'),
        license: 'fixture',
        rights: { uses: [], audience: 'private', redistribution: 'in-build', attribution: null },
        added: '2026-11-01',
      },
    ],
  };
  writeFileSync(join(game, 'assets.lock.json'), JSON.stringify(lock));
  const blobStore = { open: async () => null } as unknown as BlobStore;
  return { root, game, id, blobStore };
}

function revision(rev: number, author: string) {
  return JSON.stringify({
    rev,
    parentRev: rev - 1,
    baseRev: rev - 1,
    author,
    source: author === 'kevin' ? 'editor' : 'cli',
    label: `rev ${rev}`,
    createdAt: `2026-11-0${rev}T00:00:00.000Z`,
    changes: [],
    docHash: 'a'.repeat(64),
  });
}

function writeScene(
  game: string,
  id: string,
  rev: number,
  log: string[],
  doc: unknown = emptyScene('fixture', id, 'iso'),
) {
  mkdirSync(join(game, 'scenes'), { recursive: true });
  writeFileSync(join(game, 'scenes', `${id}.scene.json`), JSON.stringify({ rev, doc }));
  writeFileSync(join(game, 'scenes', `${id}.revs.jsonl`), log.map((line) => `${line}\n`).join(''));
}

describe('scene documents for the editor scene strip', () => {
  it('lists each scene with the author of its committed head, not of a write that never committed', async () => {
    const { root, game } = fixture();
    expect(await listSceneDocs(root, 'games/fixture')).toEqual([]);
    /* The head is the commit point: an agent line logged after rev 2 never committed, so Kevin still owns the head. */
    writeScene(game, 'graveyard', 2, [revision(1, 'agent:1208'), revision(2, 'kevin'), revision(3, 'agent:1208')]);
    writeScene(game, 'cave', 1, [revision(1, 'agent:1208')]);
    /* Unreadable scenes drop out rather than hide every other chip. */
    writeScene(game, 'torn', 2, [revision(1, 'kevin'), '{"rev":2,']);
    writeScene(game, 'Bad Name', 1, [revision(1, 'kevin')]);
    writeFileSync(join(game, 'scenes', 'cave.lock'), '');
    /* Scenes `gm scene pull` would refuse never become chips: a head holding another scene or no document, a log
       missing a revision, and a head with no log. */
    writeScene(game, 'copied', 1, [revision(1, 'kevin')], emptyScene('fixture', 'cave', 'iso'));
    writeScene(game, 'blank', 1, [revision(1, 'kevin')], {});
    writeScene(game, 'gap', 2, [revision(2, 'kevin')]);
    writeScene(game, 'lost', 1, []);
    rmSync(join(game, 'scenes', 'lost.revs.jsonl'));
    /* The writer skips blank lines, so a blank line before the head revision doesn't move the head's author. */
    writeScene(game, 'spaced', 2, [revision(1, 'agent:1208'), '', revision(2, 'kevin')]);
    expect(await listSceneDocs(root, 'games/fixture')).toEqual([
      {
        id: 'cave',
        rev: 1,
        author: 'agent:1208',
        updatedAt: '2026-11-01T00:00:00.000Z',
        ticket: '1208',
        agents: { '1208': 1 },
      },
      {
        id: 'graveyard',
        rev: 2,
        author: 'kevin',
        updatedAt: '2026-11-02T00:00:00.000Z',
        ticket: '1208',
        agents: { '1208': 1 },
      },
      {
        id: 'spaced',
        rev: 2,
        author: 'kevin',
        updatedAt: '2026-11-02T00:00:00.000Z',
        ticket: '1208',
        agents: { '1208': 1 },
      },
    ]);
  });

  it('keeps the ticket that started a scene and the latest revision each agent ticket wrote', async () => {
    const { root, game } = fixture();
    /* Started by #1208, edited by Kevin, then twice by #1212: the strip credits #1208 as the origin even though
       another ticket wrote the head, and #1212's review card opens rev 4, its own latest push. */
    writeScene(game, 'cave', 4, [
      revision(1, 'agent:1208'),
      revision(2, 'kevin'),
      revision(3, 'agent:1212'),
      revision(4, 'agent:1212'),
    ]);
    /* A scene Kevin started has no originating ticket, but an agent that pushed to it still finds it. */
    writeScene(game, 'yard', 2, [revision(1, 'kevin'), revision(2, 'agent:1212')]);
    const listed = await listSceneDocs(root, 'games/fixture');
    expect(listed.map(({ id, ticket, agents }) => ({ id, ticket, agents }))).toEqual([
      { id: 'cave', ticket: '1208', agents: { '1208': 1, '1212': 4 } },
      { id: 'yard', ticket: undefined, agents: { '1212': 2 } },
    ]);
  });
});

describe('no-build scenery source', () => {
  it('reads the selected branch lock and vendored bytes without using the checkout', async () => {
    const { root, game, blobStore } = fixture();
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args]);
    git('init', '-q');
    git('add', '.');
    git('commit', '-qm', 'main');
    const originalLock = readFileSync(join(game, 'assets.lock.json'));
    const bytes = Buffer.from('branch-only model');
    writeFileSync(join(game, 'models', 'tree model.glb'), bytes);
    const lockPath = join(game, 'assets.lock.json');
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    lock.assets[0].sha256 = createHash('sha256').update(bytes).digest('hex');
    writeFileSync(lockPath, JSON.stringify(lock));
    git('add', '.');
    git('commit', '-qm', 'side asset');
    git('branch', 'side');
    const branch = await readScenerySource(root, 'games/fixture', false, 'refs/heads/side');
    writeFileSync(lockPath, originalLock);
    writeFileSync(join(game, 'models', 'tree model.glb'), 'locked model');
    const result = await readSceneryFile({
      root: branch.root,
      lock: branch.lock,
      assetId: lock.assets[0].id,
      path: lock.assets[0].path,
      blobStore,
      commit: branch.commit,
    });
    expect(Buffer.from(result)).toEqual(bytes);
  });
  it("waits for a slow git, and gives no date instead of the checkout's when it takes too long (#5078)", async () => {
    const [slow, stuck] = [fixture(), fixture()];
    const camera = { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 };
    const scene = { version: 1, items: [], terrain: [], lighting: 'warm-forest', camera };
    for (const { game } of [slow, stuck]) writeFileSync(join(game, 'scenery.json'), JSON.stringify(scene));
    const answer = 'sleep 3; echo 2026-11-01T00:00:00Z';
    writeFileSync(
      join(slow.root, 'git'),
      `#!/bin/sh\ncase "$*" in *${stuck.root}*' log '*) exec sleep 60 ;; *' log '*) ${answer} ;; esac\n`,
      { mode: 0o755 },
    );
    vi.stubEnv('PATH', `${slow.root}:/usr/bin:/bin`);
    const read = ({ root }: { root: string }) => readScenerySource(root, 'games/fixture');
    const [late, never] = await Promise.all([read(slow), read(stuck)]);
    expect(late.updatedAt).toBe('2026-11-01T00:00:00.000Z');
    expect(never.updatedAt).toBeUndefined();
  }, 20_000);
  it('uses the tracked scene commit time rather than checkout file time', async () => {
    const { root, game } = fixture();
    const scenePath = join(game, 'scenery.json');
    writeFileSync(
      scenePath,
      JSON.stringify({
        version: 1,
        items: [],
        terrain: [],
        lighting: 'warm-forest',
        camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
      }),
    );
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args], {
        // The temporary Git fixture needs a deterministic committer timestamp.
        // eslint-disable-next-line no-restricted-properties
        env: { ...process.env, GIT_AUTHOR_DATE: '2026-11-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-11-01T00:00:00Z' },
      });
    git('init', '-q');
    git('add', 'games/fixture/scenery.json');
    git('commit', '-qm', 'scene');
    utimesSync(scenePath, new Date('2026-11-12T00:00:00Z'), new Date('2026-11-12T00:00:00Z'));
    expect((await readScenerySource(root, 'games/fixture')).updatedAt).toBe('2026-11-01T00:00:00.000Z');
    writeFileSync(
      scenePath,
      JSON.stringify({
        version: 1,
        items: [],
        terrain: [],
        lighting: 'night',
        camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
      }),
    );
    utimesSync(scenePath, new Date('2026-11-12T00:00:00Z'), new Date('2026-11-12T00:00:00Z'));
    expect((await readScenerySource(root, 'games/fixture')).updatedAt).toBe('2026-11-12T00:00:00.000Z');
  });
  it('authorizes the owner and exposes only locked file URLs', async () => {
    const { root, game } = fixture();
    const ids = {
      creator: 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X7',
      other: 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X8',
      game: 'g_01K8Z6Y7X8P9Q0R1S2T3V4W5X9',
    };
    const user = (userId: string): TestUser => ({
      kind: 'user',
      userId,
      email: `${userId}@example.test`,
      displayName: 'Creator',
      platformRole: 'none',
      capability: 'creator',
    });
    const deps = makeDeps();
    installUsers(deps, [user(ids.creator), user(ids.other)]);
    const now = '2026-11-01T00:00:00.000Z';
    deps.db
      .insert(schema.games)
      .values({
        id: ids.game,
        ownerId: ids.creator,
        slug: 'fixture',
        githubPath: 'games/fixture',
        title: 'Fixture',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: now,
      })
      .run();
    deps.db
      .insert(schema.gameDaemons)
      .values({
        slug: 'fixture',
        repo: 'example/repo',
        checkoutPath: root,
        unit: 'fixture.service',
        envFile: '/fixture.env',
        port: 34567,
        status: 'idle',
        createdAt: now,
      })
      .run();
    const { app } = await makeApp(deps);
    writeScene(game, 'graveyard', 1, [revision(1, 'kevin')]);
    const scenesUrl = `/api/v1/games/${ids.game}/editor/scenes`;
    expect((await app.request(scenesUrl)).status).toBe(401);
    expect((await app.request(scenesUrl, { headers: asUser(ids.other) })).status).toBe(404);
    const scenes = await app.request(scenesUrl, { headers: asUser(ids.creator) });
    expect(scenes.status).toBe(200);
    const graveyard = { id: 'graveyard', rev: 1, author: 'kevin', updatedAt: '2026-11-01T00:00:00.000Z', agents: {} };
    expect(await scenes.json()).toEqual({ scenes: [{ ...graveyard, fields: {}, inPool: true, checked: false }] });
    const url = `/api/v1/games/${ids.game}/scenery/source`;
    expect((await app.request(url)).status).toBe(401);
    expect((await app.request(url, { headers: asUser(ids.other) })).status).toBe(404);
    const fallbackUrl = `/api/v1/games/${ids.game}/editor/fallback`;
    const fallbackLockPath = join(game, 'assets.lock.json');
    const fallbackLock = JSON.parse(readFileSync(fallbackLockPath, 'utf8'));
    fallbackLock.assets[0].meta = {
      generation: { method: 'ai', tool: 'fixture' },
      generated: {
        made_by: 'ogm',
        method: 'procedural',
        derived_from: [],
        agent: { backend: 'codex', model: 'test', effort: 'high' },
        skills: [],
        tools: [],
        recipe: { path: 'recipe.json', seed: 1, parameters: {} },
        scores: {},
        ticket: 1036,
        created_at: '2026-11-20T00:00:00Z',
        approved_by_creator: true,
        verdict_quote: 'Matches',
      },
    };
    writeFileSync(fallbackLockPath, JSON.stringify(fallbackLock));
    expect((await app.request(fallbackUrl)).status).toBe(401);
    expect((await app.request(fallbackUrl, { headers: asUser(ids.other) })).status).toBe(404);
    const fallback = await app.request(fallbackUrl, { headers: asUser(ids.creator) });
    expect(fallback.status).toBe(200);
    const fallbackBody = await fallback.json();
    expect(fallbackBody).toMatchObject({
      mode: 'request',
      palette: { items: [{ prefab: 't3:fixture/models/tree', madeByGameMaker: true, aiGenerated: true }] },
    });
    expect(JSON.stringify(fallbackBody)).not.toContain(root);

    const library = mkdtempSync(join(tmpdir(), 'ogm-fallback-library-'));
    roots.push(library);
    cpSync(LIBRARY_FIXTURE, library, { recursive: true });
    const index = await buildIndex(library);
    const thumb = await deps.blobStore.put(Buffer.from('fixture thumbnail'), 'image/webp');
    index.collections['t1:kenney-music-loops@1.1']!.previews = { blob: { thumb: thumb.hash } };
    await writeIndex(library, index);
    rmSync(join(library, 'packs'), { recursive: true });
    const track = 't1:kenney-music-loops/loops/night-patrol@1.1';
    writeFileSync(
      fallbackLockPath,
      JSON.stringify({ ...fallbackLock, assets: [{ ...fallbackLock.assets[0], id: track }] }),
    );
    const indexedApp = createApp(deps).route('/api/v1', sceneryRoutes(library));
    const indexedFallback = await indexedApp.request(fallbackUrl, { headers: asUser(ids.creator) });
    expect(indexedFallback.status).toBe(200);
    expect(await indexedFallback.json()).toMatchObject({
      palette: {
        items: [
          {
            prefab: track,
            category: 'audio',
            label: 'Night Patrol',
            thumbnail: `/blobs/sha256/${thumb.hash.slice(7)}`,
          },
        ],
      },
    });
    writeFileSync(fallbackLockPath, JSON.stringify(fallbackLock));

    const response = await app.request(url, { headers: asUser(ids.creator) });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { assets: { url: string; sha256: string }[] };
    expect(JSON.stringify(body)).not.toContain(root);
    expect(body.assets[0]?.sha256).toBe(createHash('sha256').update('locked model').digest('hex'));
    const asset = await app.request(body.assets[0]!.url, { headers: asUser(ids.creator) });
    expect(asset.status).toBe(200);
    expect(await asset.text()).toBe('locked model');
    writeFileSync(join(game, 'models/tree model.glb'), 'tampered');
    expect((await app.request(body.assets[0]!.url, { headers: asUser(ids.creator) })).status).toBe(404);
    const scenePath = join(game, 'scenery.json');
    writeFileSync(
      scenePath,
      JSON.stringify({
        version: 1,
        items: [],
        terrain: [],
        lighting: 'warm-forest',
        camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
      }),
    );
    utimesSync(scenePath, new Date('2026-11-01T00:00:00Z'), new Date('2026-11-01T00:00:00Z'));
    const datedScene = await app.request(url, { headers: asUser(ids.creator) });
    expect(await datedScene.json()).toMatchObject({ updatedAt: '2026-11-01T00:00:00.000Z' });
    deps.db
      .insert(schema.branches)
      .values({
        id: 'main-branch',
        gameId: ids.game,
        name: 'main',
        gitRef: 'main',
        status: 'active',
        createdBy: ids.creator,
        createdAt: now,
      })
      .run();
    deps.db
      .insert(schema.designTransactions)
      .values({
        id: 'scene-edit',
        gameId: ids.game,
        branchId: 'main-branch',
        rev: 1,
        baseRev: 0,
        leaseToken: 1,
        actor: ids.creator,
        kind: 'manual',
        label: 'Edit scene',
        baseBuildId: 'none',
        commandsJson: '[]',
        patchesJson: JSON.stringify([{ op: 'replace', path: ['globals', 'scenery.terrain'], value: [] }]),
        inverseJson: '[]',
        createdAt: '2026-11-12T00:00:00.000Z',
      })
      .run();
    expect(await (await app.request(url, { headers: asUser(ids.creator) })).json()).toMatchObject({
      updatedAt: '2026-11-12T00:00:00.000Z',
    });
    expect((await app.request(`${url}?branch=side`, { headers: asUser(ids.creator) })).status).toBe(404);
    const unavailableFork = await app.request(`/api/v1/games/${ids.game}/branches`, {
      method: 'POST',
      headers: { ...asUser(ids.creator), 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'unavailable fork' }),
    });
    expect(unavailableFork.status).toBe(503);
    expect(
      deps.db
        .select()
        .from(schema.branches)
        .all()
        .map((branch) => branch.name),
    ).not.toContain('unavailable fork');
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.test', ...args]);
    git('init', '-q');
    git('add', '.');
    git('commit', '-qm', 'main');
    const forkResponse = await app.request(`/api/v1/games/${ids.game}/branches`, {
      method: 'POST',
      headers: { ...asUser(ids.creator), 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'forked' }),
    });
    expect(forkResponse.status).toBe(201);
    const fork = await forkResponse.json();
    expect(fork.forkPoint.gitSha).toBe(git('rev-parse', 'HEAD').toString().trim());
    const branchModel = Buffer.from('side model');
    writeFileSync(join(game, 'models', 'tree model.glb'), branchModel);
    const lockPath = join(game, 'assets.lock.json');
    const oldLock = readFileSync(lockPath);
    const sideLock = JSON.parse(oldLock.toString());
    sideLock.assets[0].sha256 = createHash('sha256').update(branchModel).digest('hex');
    writeFileSync(lockPath, JSON.stringify(sideLock));
    git('add', '.');
    git('commit', '-qm', 'side');
    git('branch', 'side');
    const inheritedResponse = await app.request(`${url}?branch=${fork.id}`, { headers: asUser(ids.creator) });
    expect(inheritedResponse.status).toBe(200);
    const inherited = await inheritedResponse.json();
    expect(inherited.assets[0].sha256).not.toBe(sideLock.assets[0].sha256);
    writeFileSync(lockPath, oldLock);
    writeFileSync(join(game, 'models', 'tree model.glb'), 'locked model');
    deps.db
      .insert(schema.branches)
      .values({
        id: 'side-branch',
        gameId: ids.game,
        name: 'side',
        gitRef: 'refs/heads/side',
        status: 'active',
        createdBy: ids.creator,
        createdAt: now,
      })
      .run();
    const sideResponse = await app.request(`${url}?branch=side`, { headers: asUser(ids.creator) });
    expect(sideResponse.status).toBe(200);
    const side = await sideResponse.json();
    expect(side.assets[0].sha256).toBe(sideLock.assets[0].sha256);
    const sideAsset = await app.request(side.assets[0].url, { headers: asUser(ids.creator) });
    expect(Buffer.from(await sideAsset.arrayBuffer())).toEqual(branchModel);
    deps.db
      .insert(schema.builds)
      .values({
        id: 'published-build',
        gameId: ids.game,
        branchId: 'side-branch',
        gitSha: git('rev-parse', 'side').toString().trim(),
        sdkVersion: '1',
        saveSchemaVersion: 0,
        achievementCatalogHash: 'hash',
        status: 'tested',
        artifact: 'present',
        artifactPath: 'build',
        createdAt: now,
      })
      .run();
    const buildResponse = await app.request(`${url}?build=published-build`, { headers: asUser(ids.creator) });
    expect(buildResponse.status).toBe(200);
    const built = await buildResponse.json();
    expect(built.assets[0].sha256).toBe(sideLock.assets[0].sha256);
    const builtAsset = await app.request(built.assets[0].url, { headers: asUser(ids.creator) });
    expect(Buffer.from(await builtAsset.arrayBuffer())).toEqual(branchModel);
    const previewId = 'preview-12345678-1234-1234-1234-123456789abc';
    const previewDir = join(deps.config.gamesRoot, '.previews', ids.game);
    mkdirSync(previewDir, { recursive: true });
    writeFileSync(
      join(previewDir, '12.json'),
      JSON.stringify({
        gameId: ids.game,
        ticket: '12',
        branchId: 'side-branch',
        buildId: previewId,
        sha: git('rev-parse', 'side').toString().trim(),
        createdAt: now,
        answered: false,
        accessId: 'pv-test',
        accessExpiresAt: '2099-01-01T00:00:00Z',
      }),
    );
    const previewResponse = await app.request(`${url}?build=${previewId}`, { headers: asUser(ids.creator) });
    expect(previewResponse.status).toBe(200);
    const preview = await previewResponse.json();
    expect(preview.assets[0].sha256).toBe(sideLock.assets[0].sha256);
    const previewAsset = await app.request(preview.assets[0].url, { headers: asUser(ids.creator) });
    expect(Buffer.from(await previewAsset.arrayBuffer())).toEqual(branchModel);
    expect((await app.request(`${url}?build=${previewId}`, { headers: asUser(ids.other) })).status).toBe(404);
    expect((await app.request(`${url}?build=unknown`, { headers: asUser(ids.creator) })).status).toBe(404);
    expect((await app.request(`${url}?build=published-build`, { headers: asUser(ids.other) })).status).toBe(404);
    writeFileSync(join(game, 'scenery.json'), '{invalid');
    expect((await app.request(fallbackUrl, { headers: asUser(ids.creator) })).status).toBe(200);
    expect((await app.request(url, { headers: asUser(ids.creator) })).status).toBe(404);
    deps.db
      .insert(schema.jobs)
      .values({
        id: 'j_scope',
        gameId: ids.game,
        branchId: 'main',
        creatorId: ids.creator,
        kind: 'scope',
        complexity: 1,
        state: 'done',
        start: 'now',
        slot: 'edit',
        plan: '{}',
        reservation: '{}',
        hardCapMicroUsd: 1,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    deps.db
      .insert(schema.scopeSessions)
      .values({
        id: 's_88000000-0000-4000-8000-000000000001',
        gameId: ids.game,
        creatorId: ids.creator,
        jobId: 'j_scope',
        status: 'agreed',
        revision: 1,
        choices: '{}',
        scope: JSON.stringify({
          session_id: 's_88000000-0000-4000-8000-000000000001',
          revision: 1,
          title: 'Game',
          summary: 'A game',
          scope: { included: ['Forest trees'], excluded: ['Dragons'] },
          tickets: [{ key: 'one', title: 'Build', skills: [], dependsOn: [], acceptanceCriteria: ['Works'] }],
          complexity: 1,
          open_questions: [],
          ideas: [],
        }),
        scopeHash: 'hash',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const mediaId = 'm_88000000-0000-4000-8000-000000000001';
    insertChatRow(deps.sqlite, {
      id: mediaId,
      jobId: 'j_scope',
      actor: 'agent',
      kind: 'image',
      at: now,
      media: { hash: `sha256:${'a'.repeat(64)}` as BlobHash, width: 100, height: 100 },
    });
    insertChatRow(deps.sqlite, {
      jobId: 'j_scope',
      actor: 'agent',
      kind: 'command',
      at: now,
      command: {
        decision_id: 'decision',
        question: 'Choose a scene',
        options: [{ id: 'a', label: 'Forest', media_id: mediaId, aiGenerated: true }],
        status: 'answered',
        option_id: 'a',
      },
    });
    const stageUrl = `/api/v1/games/${ids.game}/editor/stage`;
    expect((await app.request(stageUrl)).status).toBe(401);
    expect((await app.request(stageUrl, { headers: asUser(ids.other) })).status).toBe(404);
    const stage = await app.request(stageUrl, { headers: asUser(ids.creator) });
    expect(await stage.json()).toMatchObject({ stage: { kind: 'image', url: expect.stringContaining('/sha256/') } });
    const otherBranch = await app.request(`${stageUrl}?branch=other`, { headers: asUser(ids.creator) });
    expect(await otherBranch.json()).toEqual({ stage: null });
    rmSync(join(game, 'assets.lock.json'));
    const scopeOnly = await app.request(fallbackUrl, { headers: asUser(ids.creator) });
    expect(scopeOnly.status).toBe(200);
    expect(await scopeOnly.json()).toMatchObject({
      mode: 'request',
      palette: { items: [{ prefab: 'scope:0', label: 'Forest trees', category: 'scenery' }] },
    });
  }, 60_000);
  it('serves only hash-verified files listed in the game lock', async () => {
    const { root, game, id, blobStore } = fixture();
    const source = await readScenerySource(root, 'games/fixture');
    expect(source.scene.items).toEqual([]);
    const options = { root: source.root, lock: source.lock, assetId: id, path: 'models/tree model.glb', blobStore };
    expect(Buffer.from(await readSceneryFile(options)).toString()).toBe('locked model');
    await expect(readSceneryFile({ ...options, path: '../assets.lock.json' })).rejects.toThrow('file not locked');
    await expect(readSceneryFile({ ...options, assetId: 'missing' })).rejects.toThrow('asset not locked');
    writeFileSync(join(game, 'models/tree model.glb'), 'changed');
    await expect(readSceneryFile(options)).rejects.toThrow('hash mismatch');
  });

  it('rejects game and locked file symlinks that escape their roots', async () => {
    const { root, game, id, blobStore } = fixture();
    const outside = mkdtempSync(join(tmpdir(), 'ogm-scenery-outside-'));
    roots.push(outside);
    symlinkSync(outside, join(root, 'escape'));
    await expect(readScenerySource(root, 'escape')).rejects.toThrow('outside allowed');
    const source = await readScenerySource(root, 'games/fixture');
    rmSync(join(game, 'models/tree model.glb'));
    writeFileSync(join(outside, 'tree model.glb'), 'locked model');
    symlinkSync(join(outside, 'tree model.glb'), join(game, 'models/tree model.glb'));
    await expect(
      readSceneryFile({ root: source.root, lock: source.lock, assetId: id, path: 'models/tree model.glb', blobStore }),
    ).rejects.toThrow('outside allowed');
  });

  it('reads verified library and blob files referenced by the lock', async () => {
    const { root, id, blobStore } = fixture();
    const source = await readScenerySource(root, 'games/fixture');
    const entry = source.lock.assets[0]!;
    const libraryId = 't1:example/tree@1.0';
    const library = join(root, 'library');
    const extracted = join(library, 'packs/example/1.0/extracted/models');
    mkdirSync(extracted, { recursive: true });
    writeFileSync(join(extracted, 'tree model.glb'), 'locked model');
    const lock = { ...source.lock, assets: [{ ...entry, id: libraryId, source: 'library' as const }] };
    expect(
      Buffer.from(
        await readSceneryFile({
          root: source.root,
          lock,
          assetId: libraryId,
          path: entry.path,
          assetsRoot: library,
          blobStore,
        }),
      ).toString(),
    ).toBe('locked model');
    const blob = {
      open: async () => ({ ref: { bytes: 12 }, stream: Readable.from([Buffer.from('locked model')]) }),
    } as unknown as BlobStore;
    const blobLock = { ...source.lock, assets: [{ ...entry, source: 'blob' as const }] };
    expect(
      Buffer.from(
        await readSceneryFile({ root: source.root, lock: blobLock, assetId: id, path: entry.path, blobStore: blob }),
      ).toString(),
    ).toBe('locked model');
  });

  it('finds a library asset using only its published collection manifest and locked file', async () => {
    const { root, blobStore } = fixture();
    const source = await readScenerySource(root, 'games/fixture');
    const entry = source.lock.assets[0]!;
    const libraryId = 't1:kenney-mini-dungeon/tree@2.0';
    const library = join(root, 'library');
    cpSync(LIBRARY_FIXTURE, library, { recursive: true });
    const index = await buildIndex(library);
    index.collections['t1:kenney-mini-dungeon@2.0']!.collection_info!.pack_manifest =
      'assets-local/inspiration/custom-location/pack.json';
    await writeIndex(library, index);
    rmSync(join(library, 'packs'), { recursive: true });
    const extracted = join(library, 'inspiration/custom-location/2.0/extracted/models');
    mkdirSync(extracted, { recursive: true });
    writeFileSync(join(extracted, 'tree model.glb'), 'locked model');
    const lock = { ...source.lock, assets: [{ ...entry, id: libraryId, source: 'library' as const }] };
    const bytes = await readSceneryFile({
      root: source.root,
      lock,
      assetId: libraryId,
      path: entry.path,
      assetsRoot: library,
      blobStore,
    });
    expect(Buffer.from(bytes).toString()).toBe('locked model');
  });
});
