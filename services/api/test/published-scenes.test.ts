import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { SceneDoc } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { commitScene, emptyScene, sha256Canonical } from '@ogm/design-log';
import * as designLog from '@ogm/design-log';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { issueSessionGrant } from '../src/artifacts/session-grants.js';
import { inspectGrant } from '../src/artifacts/grants.js';
import { createApp } from '../src/app/app.js';
import { ensureMainBranch } from '../src/design/store.js';
import { agentSceneRoutes } from '../src/internal/agent-scenes.js';
import { ids, insertJob } from './budget/fixture.js';
import { asUser, demoteToPlayer, makeApp } from './helpers.js';
import { cave, checkout, cleanupSceneRoots, GROUND, json, setup } from './scenes-fixture.js';

afterEach(cleanupSceneRoots);

describe('published scene pool', () => {
  it('serves only a published scene snapshot to a player without edit access', async () => {
    const { root } = checkout();
    const deps = setup(root);
    const { app } = await makeApp(deps);
    const owner = asUser(ids.creator);
    const player = asUser(ids.other);
    const base = `/api/v1/games/${ids.game}`;
    const editor = `${base}/editor/scenes/goblin-cave`;
    const opened = (await (await app.request(editor, { headers: owner })).json()) as { rev: number; doc: SceneDoc };
    const edited = structuredClone(opened.doc);
    edited.layers.floor!.tiles!['2,2'] = { asset: GROUND };
    const result = (await (
      await app.request(`${editor}/revisions`, json({ baseRev: opened.rev, doc: edited }, owner))
    ).json()) as {
      rev: number;
      doc: SceneDoc;
    };
    const saved = { rev: result.rev, doc: result.doc };
    expect((await app.request(`${base}/scenes?build=build-1`, { headers: player })).status).toBe(404);

    const now = new Date();
    deps.db
      .insert(schema.user)
      .values({
        id: ids.other,
        email: `${ids.other}@example.test`,
        name: 'Player',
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
    demoteToPlayer(deps, `${ids.other}@example.test`);
    const branch = ensureMainBranch(deps.sqlite, ids.game, { id: 'branch-1', now });
    deps.db
      .insert(schema.builds)
      .values({
        id: 'build-1',
        gameId: ids.game,
        branchId: branch.id,
        gitSha: 'a'.repeat(40),
        sdkVersion: '1',
        saveSchemaVersion: 1,
        achievementCatalogHash: 'b'.repeat(64),
        status: 'tested',
        artifact: 'present',
        artifactPath: 'build-1',
        createdAt: now.toISOString(),
      })
      .run();
    deps.db.update(schema.branches).set({ latestBuildId: 'build-1' }).where(eq(schema.branches.id, branch.id)).run();
    const dist = join(deps.config.gamesRoot, ids.game, 'build-1');
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(dist, '.complete'), 'complete');
    const runtime = `${base}/scenes?build=build-1`;
    expect(await (await app.request(runtime, { headers: player })).json()).toEqual({ scenes: [] });
    symlinkSync('missing-pool', join(dist, 'scene-pool.v1.json'));
    expect((await app.request(runtime, { headers: player })).status).toBe(503);
    rmSync(join(dist, 'scene-pool.v1.json'));
    writeFileSync(join(dist, 'scene-pool.v1.json'), 'invalid');
    expect((await app.request(runtime, { headers: player })).status).toBe(503);
    writeFileSync(
      join(dist, 'scene-pool.v1.json'),
      JSON.stringify({ version: 1, scenes: [{ ...saved, doc: { ...saved.doc, game: 'other' } }] }),
    );
    expect((await app.request(runtime, { headers: player })).status).toBe(503);
    writeFileSync(join(dist, 'scene-pool.v1.json'), JSON.stringify({ version: 1, scenes: [saved] }));

    const ref = { scene: 'goblin-cave', rev: saved.rev, hash: sha256Canonical(saved.doc) };
    const hashing = vi.spyOn(designLog, 'sha256Canonical');
    const simultaneous = await Promise.all(Array.from({ length: 8 }, () => app.request(runtime, { headers: player })));
    expect(simultaneous.every((response) => response.status === 200)).toBe(true);
    expect(hashing).toHaveBeenCalledTimes(1);
    hashing.mockRestore();
    expect(await (await app.request(runtime, { headers: player })).json()).toEqual({ scenes: [ref] });
    const read = `${base}/scenes/${ref.scene}?build=build-1&rev=${ref.rev}&hash=${ref.hash}`;
    expect(await (await app.request(read, { headers: player })).json()).toEqual({ head: saved });
    expect(
      (
        await app.request(`${base}/scenes/${ref.scene}?build=build-1&rev=${ref.rev}&hash=${'0'.repeat(64)}`, {
          headers: player,
        })
      ).status,
    ).toBe(409);
    expect((await app.request(`${base}/scenes?build=other`, { headers: player })).status).toBe(404);
    deps.db
      .insert(schema.builds)
      .values({
        id: 'build-older',
        gameId: ids.game,
        branchId: branch.id,
        gitSha: 'c'.repeat(40),
        sdkVersion: '1',
        saveSchemaVersion: 1,
        achievementCatalogHash: 'b'.repeat(64),
        status: 'tested',
        artifact: 'present',
        artifactPath: 'build-older',
        createdAt: new Date(now.getTime() - 60_000).toISOString(),
      })
      .run();
    const oldDist = join(deps.config.gamesRoot, ids.game, 'build-older');
    mkdirSync(oldDist, { recursive: true });
    writeFileSync(join(oldDist, '.complete'), 'complete');
    writeFileSync(join(oldDist, 'scene-pool.v1.json'), JSON.stringify({ version: 1, scenes: [saved] }));
    expect((await app.request(`${base}/scenes?build=build-older`, { headers: player })).status).toBe(404);
    const qaId = 'qa-user';
    deps.db
      .insert(schema.user)
      .values({ id: qaId, email: 'qa@example.test', name: 'QA', emailVerified: true, createdAt: now, updatedAt: now })
      .run();
    deps.db
      .insert(schema.session)
      .values({
        id: 'qa-session',
        userId: qaId,
        token: 'qa-token',
        expiresAt: new Date(now.getTime() + 3_600_000),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    deps.registry.principalResolvers.unshift(async (c) =>
      c.req.header('x-qa-user') === qaId || c.req.header('authorization') === 'Bearer qa-token'
        ? { kind: 'user', userId: qaId, displayName: 'QA', platformRole: 'qa', capability: 'creator' }
        : null,
    );
    const ownerGrant = issueSessionGrant(deps, 'qa-session', qaId, ids.game, 'build-older', 'owner');
    expect((await inspectGrant(deps, ownerGrant, ids.game, 'build-older')).allowed).toBe(true);
    expect(
      (
        await app.request(`${base}/scenes?build=build-older`, {
          headers: { 'x-qa-user': qaId, 'x-ogm-scene-grant': ownerGrant },
        })
      ).status,
    ).toBe(404);
    expect((await app.request(`${editor}/revisions`, json({ baseRev: saved.rev, doc: edited }, player))).status).toBe(
      403,
    );

    const next = structuredClone(saved.doc);
    next.layers.floor!.tiles!['3,3'] = { asset: GROUND };
    expect((await app.request(`${editor}/revisions`, json({ baseRev: saved.rev, doc: next }, owner))).status).toBe(200);
    expect(await (await app.request(read, { headers: player })).json()).toEqual({ head: saved });
    deps.db
      .insert(schema.gameSlugs)
      .values({ slug: 'dusk-helm', gameId: ids.game, createdAt: now.toISOString() })
      .run();
    deps.db.update(schema.games).set({ slug: 'dusk-helm-renamed' }).where(eq(schema.games.id, ids.game)).run();
    const renamed = saved;
    const renamedRef = ref;
    expect(await (await app.request(runtime, { headers: player })).json()).toEqual({ scenes: [renamedRef] });
    const renamedRead = `${base}/scenes/${ref.scene}?build=build-1&rev=${ref.rev}&hash=${renamedRef.hash}`;
    expect(await (await app.request(renamedRead, { headers: player })).json()).toEqual({ head: renamed });

    deps.db
      .insert(schema.session)
      .values({
        id: 'scene-session',
        userId: ids.other,
        token: 'scene-token',
        expiresAt: new Date(now.getTime() + 3_600_000),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    deps.registry.principalResolvers.push(async (c) =>
      c.req.header('authorization') === 'Bearer scene-token'
        ? { kind: 'user', userId: ids.other, displayName: 'Player', platformRole: 'none', capability: 'player' }
        : null,
    );
    const access = await app.request(`${base}/scene-access?build=build-1`, {
      headers: { authorization: 'Bearer scene-token' },
    });
    expect(access.status).toBe(200);
    const { grant } = (await access.json()) as { grant: string };
    expect((await inspectGrant(deps, grant, ids.game, 'build-1')).kind).toBe('player');
    const qaAccess = await app.request(`${base}/scene-access?build=build-1`, {
      headers: { authorization: 'Bearer qa-token' },
    });
    expect(qaAccess.status).toBe(200);
    const { grant: qaPlayerGrant } = (await qaAccess.json()) as { grant: string };
    expect((await inspectGrant(deps, qaPlayerGrant, ids.game, 'build-1')).kind).toBe('player');
    deps.db
      .insert(schema.builds)
      .values({
        id: 'build-2',
        gameId: ids.game,
        branchId: branch.id,
        gitSha: 'd'.repeat(40),
        sdkVersion: '1',
        saveSchemaVersion: 1,
        achievementCatalogHash: 'b'.repeat(64),
        status: 'tested',
        artifact: 'present',
        artifactPath: 'build-2',
        createdAt: new Date(now.getTime() + 1000).toISOString(),
      })
      .run();
    deps.db.update(schema.branches).set({ latestBuildId: 'build-2' }).where(eq(schema.branches.id, branch.id)).run();
    expect((await app.request(renamedRead, { headers: player })).status).toBe(404);
    expect((await app.request(renamedRead, { headers: { ...player, 'x-ogm-scene-grant': 'invalid' } })).status).toBe(
      404,
    );
    expect(
      await (await app.request(renamedRead, { headers: { ...player, 'x-ogm-scene-grant': grant } })).json(),
    ).toEqual({ head: renamed });
    expect(
      await (
        await app.request(renamedRead, { headers: { 'x-qa-user': qaId, 'x-ogm-scene-grant': qaPlayerGrant } })
      ).json(),
    ).toEqual({ head: renamed });

    deps.config.artifactReleaseGate = true;
    deps.db
      .insert(schema.overrideSnapshots)
      .values({
        id: 'snapshot-1',
        gameId: ids.game,
        branchId: branch.id,
        buildId: 'build-1',
        headRev: 0,
        sha256: 'e'.repeat(64),
        entriesJson: '[]',
        entityOpsJson: '[]',
        createdAt: now.toISOString(),
      })
      .run();
    deps.db
      .insert(schema.releases)
      .values({
        id: 'release-1',
        gameId: ids.game,
        seq: 1,
        version: '1.0.0',
        buildId: 'build-1',
        snapshotId: 'snapshot-1',
        gitTag: 'game/v1',
        kind: 'publish',
        changelogJson: '{}',
        publishedBy: ids.creator,
        publishedAt: now.toISOString(),
      })
      .run();
    deps.db.update(schema.games).set({ publishedReleaseId: 'release-1' }).where(eq(schema.games.id, ids.game)).run();
    expect(await (await app.request(runtime, { headers: player })).json()).toEqual({ scenes: [renamedRef] });
    expect((await app.request(`${base}/scenes?build=build-2`, { headers: player })).status).toBe(404);

    // A rollback also revokes grants for builds superseded earlier in the same release sequence.
    const release = (seq: number, buildId: string, kind: 'publish' | 'rollback') => {
      deps.db
        .insert(schema.overrideSnapshots)
        .values({
          id: `snapshot-${seq}`,
          gameId: ids.game,
          branchId: branch.id,
          buildId,
          headRev: seq,
          sha256: 'e'.repeat(64),
          entriesJson: '[]',
          entityOpsJson: '[]',
          createdAt: now.toISOString(),
        })
        .run();
      deps.db
        .insert(schema.releases)
        .values({
          id: `release-${seq}`,
          gameId: ids.game,
          seq,
          version: `1.0.${seq}`,
          buildId,
          snapshotId: `snapshot-${seq}`,
          gitTag: `game/v${seq}`,
          kind,
          predecessorReleaseId: `release-${seq - 1}`,
          changelogJson: '{}',
          publishedBy: ids.creator,
          publishedAt: now.toISOString(),
        })
        .run();
      deps.db
        .update(schema.games)
        .set({ publishedReleaseId: `release-${seq}` })
        .where(eq(schema.games.id, ids.game))
        .run();
    };
    release(2, 'build-older', 'publish');
    release(3, 'build-1', 'publish');
    const priorGrant = (await (
      await app.request(`${base}/scene-access?build=build-1`, {
        headers: { authorization: 'Bearer scene-token' },
      })
    ).json()) as { grant: string };
    release(4, 'build-2', 'publish');
    const priorHeaders = { ...player, 'x-ogm-scene-grant': priorGrant.grant };
    expect((await app.request(renamedRead, { headers: priorHeaders })).status).toBe(200);
    release(5, 'build-older', 'rollback');
    expect((await app.request(renamedRead, { headers: priorHeaders })).status).toBe(404);

    // Republishing and then replacing the build starts a new grace period.
    release(6, 'build-1', 'publish');
    const renewed = (await (
      await app.request(`${base}/scene-access?build=build-1`, {
        headers: { authorization: 'Bearer scene-token' },
      })
    ).json()) as { grant: string };
    release(7, 'build-2', 'publish');
    expect(
      (await app.request(renamedRead, { headers: { ...player, 'x-ogm-scene-grant': renewed.grant } })).status,
    ).toBe(200);

    const parentId = 'parent-game';
    deps.db
      .insert(schema.games)
      .values({
        id: parentId,
        ownerId: ids.creator,
        slug: 'source-game',
        title: 'Source',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: now.toISOString(),
      })
      .run();
    const parentBranch = ensureMainBranch(deps.sqlite, parentId, { id: 'parent-branch', now });
    deps.db
      .insert(schema.builds)
      .values({
        id: 'parent-build',
        gameId: parentId,
        branchId: parentBranch.id,
        gitSha: 'f'.repeat(40),
        sdkVersion: '1',
        saveSchemaVersion: 1,
        achievementCatalogHash: 'b'.repeat(64),
        status: 'tested',
        artifact: 'present',
        artifactPath: dist,
        createdAt: now.toISOString(),
      })
      .run();
    deps.db
      .insert(schema.overrideSnapshots)
      .values({
        id: 'parent-snapshot',
        gameId: parentId,
        branchId: parentBranch.id,
        buildId: 'parent-build',
        headRev: 0,
        sha256: 'e'.repeat(64),
        entriesJson: '[]',
        entityOpsJson: '[]',
        createdAt: now.toISOString(),
      })
      .run();
    deps.db
      .insert(schema.releases)
      .values({
        id: 'parent-release',
        gameId: parentId,
        seq: 1,
        version: '1.0.0',
        buildId: 'parent-build',
        snapshotId: 'parent-snapshot',
        gitTag: 'source/v1',
        kind: 'publish',
        changelogJson: '{}',
        publishedBy: ids.creator,
        publishedAt: now.toISOString(),
      })
      .run();
    const forkId = 'fork-game';
    deps.db
      .insert(schema.games)
      .values({
        id: forkId,
        ownerId: ids.creator,
        slug: 'fork-game',
        title: 'Fork',
        visibility: 'private',
        repoVisibility: 'private',
        forkedFromGameId: parentId,
        forkedFromReleaseId: 'parent-release',
        createdAt: now.toISOString(),
      })
      .run();
    deps.db
      .insert(schema.gameAccess)
      .values({
        gameId: forkId,
        email: `${ids.other}@example.test`,
        access: 'play',
        updatedBy: ids.creator,
        updatedAt: now.toISOString(),
      })
      .run();
    const forkBranch = ensureMainBranch(deps.sqlite, forkId, { id: 'fork-branch', now });
    deps.db
      .insert(schema.builds)
      .values({
        id: 'fork-build',
        gameId: forkId,
        branchId: forkBranch.id,
        gitSha: '1'.repeat(40),
        sdkVersion: '1',
        saveSchemaVersion: 1,
        achievementCatalogHash: 'b'.repeat(64),
        status: 'tested',
        artifact: 'present',
        artifactPath: dist,
        createdAt: now.toISOString(),
      })
      .run();
    deps.db
      .insert(schema.overrideSnapshots)
      .values({
        id: 'fork-snapshot',
        gameId: forkId,
        branchId: forkBranch.id,
        buildId: 'fork-build',
        headRev: 0,
        sha256: 'e'.repeat(64),
        entriesJson: '[]',
        entityOpsJson: '[]',
        createdAt: now.toISOString(),
      })
      .run();
    deps.db
      .insert(schema.releases)
      .values({
        id: 'fork-release',
        gameId: forkId,
        seq: 1,
        version: '1.0.0',
        buildId: 'fork-build',
        snapshotId: 'fork-snapshot',
        gitTag: 'fork/v1',
        kind: 'publish',
        changelogJson: '{}',
        publishedBy: ids.creator,
        publishedAt: now.toISOString(),
      })
      .run();
    deps.db.update(schema.games).set({ publishedReleaseId: 'fork-release' }).where(eq(schema.games.id, forkId)).run();
    mkdirSync(join(deps.config.gamesRoot, forkId), { recursive: true });
    symlinkSync(dist, join(deps.config.gamesRoot, forkId, 'fork-build'), 'dir');
    const inherited = { ...saved, doc: { ...saved.doc, game: 'source-game' } };
    writeFileSync(join(dist, 'scene-pool.v1.json'), JSON.stringify({ version: 1, scenes: [inherited] }));
    const inheritedRef = { ...ref, hash: sha256Canonical(inherited.doc) };
    const forkRuntime = `/api/v1/games/${forkId}/scenes?build=fork-build`;
    expect(await (await app.request(forkRuntime, { headers: player })).json()).toEqual({ scenes: [inheritedRef] });
    expect(
      await (
        await app.request(
          `/api/v1/games/${forkId}/scenes/${ref.scene}?build=fork-build&rev=${ref.rev}&hash=${inheritedRef.hash}`,
          { headers: player },
        )
      ).json(),
    ).toEqual({ head: inherited });

    // A fork copies its source files without rewriting scene ownership in their revision history.
    const forkPath = join(root, 'games', 'fork-game');
    cpSync(join(root, 'games', 'dusk-helm'), forkPath, { recursive: true });
    const inheritedDoc = { ...cave(), game: 'source-game' };
    const inheritedCommit = commitScene({
      head: { rev: 0, doc: emptyScene('source-game', 'goblin-cave', 'smallscaleint') },
      log: [],
      doc: inheritedDoc,
      baseRev: 0,
      author: 'agent:1208',
      source: 'cli',
      label: 'convert',
      now,
    });
    if (!inheritedCommit.ok || !inheritedCommit.revision) throw new Error('fixture');
    writeFileSync(join(forkPath, 'scenes', 'goblin-cave.scene.json'), JSON.stringify(inheritedCommit.head));
    writeFileSync(join(forkPath, 'scenes', 'goblin-cave.revs.jsonl'), `${JSON.stringify(inheritedCommit.revision)}\n`);
    deps.db.update(schema.games).set({ githubPath: 'games/fork-game' }).where(eq(schema.games.id, forkId)).run();
    deps.db
      .insert(schema.gameDaemons)
      .values({
        slug: 'fork-game',
        repo: 'instance/games',
        checkoutPath: root,
        unit: 'fork.service',
        envFile: '/fork.env',
        port: 34569,
        status: 'idle',
        createdAt: now.toISOString(),
      })
      .run();
    const forkEditor = `/api/v1/games/${forkId}`;
    const forkRef = { scene: 'goblin-cave', rev: 1, hash: sha256Canonical(inheritedDoc) };
    const forkHeadPath = join(forkPath, 'scenes', 'goblin-cave.scene.json');
    writeFileSync(
      forkHeadPath,
      JSON.stringify({ ...inheritedCommit.head, doc: { ...inheritedDoc, game: 'unrelated' } }),
    );
    expect(await (await app.request(`${forkEditor}/scenes`, { headers: owner })).json()).toEqual({ scenes: [] });
    expect(
      (await app.request(`${forkEditor}/scenes/goblin-cave?rev=1&hash=${forkRef.hash}`, { headers: owner })).status,
    ).toBe(404);
    writeFileSync(forkHeadPath, JSON.stringify(inheritedCommit.head));
    expect(await (await app.request(`${forkEditor}/editor/scenes`, { headers: owner })).json()).toMatchObject({
      scenes: [{ id: 'goblin-cave', rev: 1 }],
    });
    expect(await (await app.request(`${forkEditor}/scenes`, { headers: owner })).json()).toEqual({ scenes: [forkRef] });
    expect(
      await (
        await app.request(`${forkEditor}/scenes/goblin-cave?rev=1&hash=${forkRef.hash}`, { headers: owner })
      ).json(),
    ).toEqual({ head: { rev: 1, doc: inheritedDoc } });
    expect((await app.request(`${forkEditor}/editor/scenes/goblin-cave`, { headers: owner })).status).toBe(200);

    // The fork's CLI names the fork, even though the inherited document keeps its source identity.
    insertJob(deps, { id: 'fork-agent-job', gameId: forkId, branchId: forkBranch.id });
    deps.registry.ticketJobResolver = async (repo, ticket) =>
      repo === 'instance/games' && ticket === '1301'
        ? {
            jobId: 'fork-agent-job',
            gameId: forkId,
            repo,
            kind: 'feature',
            game: { title: 'Fork', family: 'any', pov: 'iso', genre: 'adventure', multiplayer: false },
          }
        : null;
    const internal = createApp(deps);
    internal.route(
      '/internal',
      agentSceneRoutes({ identityForSecret: async () => ({ repo: 'instance/games', slug: 'fork-game' }) }),
    );
    const sceneUrl = 'http://127.0.0.1/internal/jobs/by-ticket/1301/scenes/goblin-cave/scoped';
    const forkHeaders = { authorization: 'Bearer fork', 'x-ogm-scene-game': 'fork-game' };
    expect(await (await internal.request(sceneUrl, { headers: forkHeaders })).json()).toMatchObject({
      head: { rev: 1, doc: { game: 'source-game' } },
    });
    expect(
      (await internal.request(sceneUrl, { headers: { ...forkHeaders, 'x-ogm-scene-game': 'source-game' } })).status,
    ).toBe(403);

    // The fork can include that same saved scene in a later build of its own.
    const forkArtifact = join(deps.config.gamesRoot, forkId, 'fork-build');
    rmSync(forkArtifact);
    mkdirSync(forkArtifact);
    writeFileSync(join(forkArtifact, '.complete'), 'complete');
    writeFileSync(join(forkArtifact, 'scene-pool.v1.json'), JSON.stringify({ version: 1, scenes: [inherited] }));
    deps.db.update(schema.builds).set({ artifactPath: forkArtifact }).where(eq(schema.builds.id, 'fork-build')).run();
    expect(await (await app.request(forkRuntime, { headers: player })).json()).toEqual({ scenes: [inheritedRef] });

    writeFileSync(
      join(forkArtifact, 'scene-pool.v1.json'),
      JSON.stringify({
        version: 1,
        scenes: [{ ...inherited, doc: { ...inherited.doc, game: 'unrelated' } }],
      }),
    );
    expect((await app.request(forkRuntime, { headers: player })).status).toBe(503);
  });
});
