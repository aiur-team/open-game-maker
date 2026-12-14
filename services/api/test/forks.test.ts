import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { BoundaryVerdict, CommitOp, CommitResult, DesignDoc } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import { registerCatalog } from '../src/achievements/catalog.js';
import { appendTransaction, resolveBranch } from '../src/design/store.js';
import { CommitUnavailable } from '../src/releases/commit-client.js';
import { publish } from '../src/releases/service.js';
import { asUser, installUsers, makeApp, type TestUser } from './helpers.js';
import { designDoc, ids, insertBuild, insertManualTransaction, now, setup } from './release-fixtures.js';

const releaseId = 'rel_source';
const snapshotId = 'snap_source';
const foldSha = 'c'.repeat(40);
const commitSha = 'd'.repeat(40);
const assetHash = `sha256:${'e'.repeat(64)}`;
const definitions = [
  {
    key: 'first-dungeon',
    title: 'Into the Dark',
    description: 'Finish the first dungeon',
    icon: 'assets/dungeon.png',
    hidden: false,
  },
];

async function world() {
  const context = setup();
  const { deps, runtime } = context;
  deps.db
    .update(schema.games)
    .set({ title: 'Spooky Castle', visibility: 'listed', repoVisibility: 'public' })
    .where(eq(schema.games.id, ids.game))
    .run();
  // A creator's linked GitHub account is irrelevant now: the instance App owns the repository.
  deps.db
    .insert(schema.githubConnections)
    .values({ userId: ids.user, login: 'octocat', installationId: '123', connectedAt: now })
    .run();

  insertBuild(deps, context.source);
  const artifactPath = join(deps.config.gamesRoot, ids.game, ids.build);
  const doc: DesignDoc = {
    ...designDoc(),
    globals: { ...designDoc().globals, 'uploads.cover': assetHash },
  };
  await mkdir(join(artifactPath, 'design'), { recursive: true });
  await writeFile(join(artifactPath, 'design', 'design.json'), JSON.stringify(doc));
  await writeFile(join(artifactPath, '.complete'), `${now}\n`);
  deps.db.update(schema.builds).set({ artifactPath }).where(eq(schema.builds.id, ids.build)).run();
  deps.db
    .insert(schema.overrideSnapshots)
    .values({
      id: snapshotId,
      gameId: ids.game,
      branchId: ids.main,
      buildId: ids.build,
      headRev: 0,
      sha256: 'f'.repeat(64),
      entriesJson: '[]',
      entityOpsJson: '[]',
      foldSha,
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.releases)
    .values({
      id: releaseId,
      gameId: ids.game,
      seq: 1,
      version: '1.0.0',
      buildId: ids.build,
      snapshotId,
      gitTag: 'gm/source/v1.0.0',
      kind: 'publish',
      changelogJson: JSON.stringify({ summary: 'First release', items: [] }),
      publishedBy: ids.user,
      publishedAt: now,
    })
    .run();
  registerCatalog(deps.db, ids.game, releaseId, definitions, now);
  registerCatalog(
    deps.db,
    ids.game,
    'rel_later',
    [{ ...definitions[0]!, title: 'Changed after the release' }],
    '2026-11-02T01:00:00.000Z',
  );
  runtime.checkRights = vi.fn(async () => []);
  const { app } = await makeApp(deps);
  return { ...context, app, artifactPath, doc };
}

async function fork(
  app: Awaited<ReturnType<typeof makeApp>>['app'],
  body: { releaseId?: string; visibility?: string; name?: string } = {},
  userId = ids.user,
) {
  return app.request(`/api/v1/games/${ids.game}/fork`, {
    method: 'POST',
    headers: { ...asUser(userId), 'content-type': 'application/json' },
    body: JSON.stringify({ releaseId, visibility: 'public', name: 'Spooky fork', ...body }),
  });
}

function seedRuntimeRows(context: Awaited<ReturnType<typeof world>>): void {
  const { deps } = context;
  insertManualTransaction(deps, { id: ids.tx1, rev: 1, label: 'Source draft only' });
  deps.db
    .insert(schema.saveSlots)
    .values({ userId: 'u-player', gameId: ids.game, slotId: 'auto', kind: 'auto', headRevision: 1 })
    .run();
  deps.db
    .insert(schema.saveRevisions)
    .values({
      userId: 'u-player',
      gameId: ids.game,
      slotId: 'auto',
      revision: 1,
      branchId: ids.main,
      buildId: ids.build,
      releaseId,
      saveSchemaVersion: 1,
      payload: Buffer.from('{}'),
      sha256: 'a'.repeat(64),
      deviceId: 'device-1',
      clientSeq: 1,
      reason: 'manual',
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.achievementAwards)
    .values({
      userId: 'u-player',
      gameId: ids.game,
      key: definitions[0]!.key,
      releaseId,
      source: 'client',
      awardedAt: now,
    })
    .run();
  deps.db
    .insert(schema.achievementProgress)
    .values({ userId: 'u-player', gameId: ids.game, key: definitions[0]!.key, value: 1 })
    .run();
  deps.db
    .insert(schema.creatorAnalyticsEvents)
    .values({
      id: 'event-source',
      ts: now,
      gameId: ids.game,
      branchId: ids.main,
      releaseId,
      env: 'published',
      pseudoUserId: 'pseudo',
      sessionId: 'session',
      name: 'session_start',
      propsJson: '{}',
    })
    .run();
  deps.db
    .insert(schema.creatorAnalyticsDaily)
    .values({ gameId: ids.game, day: '2026-11-02', releaseId, metric: 'plays', scope: '', value: 1 })
    .run();
}

describe('game forks', () => {
  it('rejects a listed-game fork when the creator is explicitly hidden', async () => {
    const context = await world();
    const creator: TestUser = {
      kind: 'user',
      userId: 'u_hidden_creator',
      displayName: 'Creator',
      email: 'creator@example.test',
      platformRole: 'none',
      capability: 'creator',
    };
    installUsers(context.deps, [creator]);
    context.deps.db
      .insert(schema.user)
      .values({
        id: creator.userId,
        email: creator.email,
        name: creator.displayName,
        emailVerified: true,
        createdAt: new Date(now),
        updatedAt: new Date(now),
      })
      .run();
    context.deps.db
      .insert(schema.gameAccess)
      .values({ gameId: ids.game, email: creator.email, access: 'hide', updatedBy: ids.user, updatedAt: now })
      .run();
    const response = await fork(context.app, {}, creator.userId);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: 'game_hidden' });
    expect(context.runtime.checkRights).not.toHaveBeenCalled();
  });
  it('refuses a fork of a delisted game to anyone but its owner and admin', async () => {
    const context = await world();
    const maker: TestUser = {
      kind: 'user',
      userId: 'u_other_maker',
      displayName: 'Maker',
      email: 'maker@example.test',
      platformRole: 'none',
      capability: 'creator',
    };
    installUsers(context.deps, [maker]);
    context.deps.db.update(schema.games).set({ delistedAt: now }).where(eq(schema.games.id, ids.game)).run();
    const response = await fork(context.app, {}, maker.userId);
    expect(response.status).toBe(404);
    expect(context.runtime.checkRights).not.toHaveBeenCalled();
  });

  it('publishes the complete tested build of a fork', async () => {
    const context = await world();
    await writeFile(join(context.artifactPath, 'index.html'), '<h1>Fork</h1>');
    const response = await fork(context.app);
    expect(response.status).toBe(201);
    const body = (await response.json()) as { game: { id: string }; build: { id: string } };
    context.source.set(body.game.id, body.build.id, context.doc);
    const release = await publish(context.deps, context.runtime, {
      gameId: body.game.id,
      buildId: body.build.id,
      actor: ids.user,
    });
    expect(release.buildId).toBe(body.build.id);
  });
  it('forks the exact release and copies no runtime or working data', async () => {
    const context = await world();
    seedRuntimeRows(context);
    const response = await fork(context.app);

    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      game: { id: string; name: string; ownerId: string; visibility: string; forkedFrom: unknown };
      build: { id: string; gameId: string; branchId: string; gitSha: string; status: string };
      release: null;
    };
    expect(body).toMatchObject({
      game: {
        name: 'Spooky fork',
        ownerId: ids.user,
        visibility: 'public',
        forkedFrom: { gameId: ids.game, releaseId },
      },
      build: { gameId: body.game.id, gitSha: commitSha, status: 'tested' },
      release: null,
    });
    expect(context.operations).toEqual([
      {
        kind: 'create_game',
        gameId: body.game.id,
        slug: 'spooky-fork',
        templateRef: 'game-2d@1',
        visibility: 'public',
        from: { gameId: ids.game, sha: foldSha },
      },
    ]);

    const game = context.deps.db.select().from(schema.games).where(eq(schema.games.id, body.game.id)).get();
    const branch = context.deps.db.select().from(schema.branches).where(eq(schema.branches.gameId, body.game.id)).get();
    const build = context.deps.db.select().from(schema.builds).where(eq(schema.builds.id, body.build.id)).get();
    expect(game).toMatchObject({
      visibility: 'private',
      repoVisibility: 'public',
      slug: 'spooky-fork',
      githubOwner: 'instance',
      githubRepo: 'games',
      githubPath: 'games/spooky-fork',
      repoUrl: 'https://github.com/instance/games',
      forkedFromGameId: ids.game,
      forkedFromReleaseId: releaseId,
    });
    expect(branch).toMatchObject({ name: 'main', headRev: 0, latestBuildId: body.build.id });
    expect(build).toMatchObject({
      branchId: branch!.id,
      artifactPath: context.artifactPath,
      sdkVersion: '1.0.0',
      saveSchemaVersion: 1,
    });
    expect(await realpath(join(context.deps.config.gamesRoot, body.game.id, body.build.id))).toBe(
      await realpath(context.artifactPath),
    );
    expect(
      context.deps.db
        .select()
        .from(schema.achievementDefs)
        .where(eq(schema.achievementDefs.gameId, body.game.id))
        .all(),
    ).toEqual([expect.objectContaining({ title: definitions[0]!.title, firstReleaseId: releaseId })]);

    for (const table of [
      'design_transactions',
      'save_slots',
      'save_revisions',
      'achievement_awards',
      'achievement_progress',
      'creator_analytics_events',
      'creator_analytics_daily',
    ]) {
      expect(
        context.deps.sqlite
          .prepare<[string], { count: number }>(`SELECT count(*) AS count FROM ${table} WHERE game_id = ?`)
          .get(body.game.id),
      ).toEqual({ count: 0 });
    }
    const design = await context.app.request(`/api/v1/games/${body.game.id}/branches/main/design?rev=0`, {
      headers: asUser(ids.user),
    });
    expect(design.status).toBe(200);
    expect((await design.json()) as { doc: DesignDoc }).toMatchObject({ doc: context.doc });
  });

  it('refuses public rights violations before any commit or row, while allowing private forks', async () => {
    const context = await world();
    const reason = { code: 'rights' as const, path: 'assets/door.fbx', detail: 'Synty redistribution: none' };
    context.runtime.checkRights = vi.fn(async (_path, visibility) => (visibility === 'public' ? [reason] : []));

    const refused = await fork(context.app);
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ rights: [reason] });
    expect(context.operations).toEqual([]);
    expect(context.deps.db.select().from(schema.games).all()).toHaveLength(1);

    const allowed = await fork(context.app, { visibility: 'private', name: undefined });
    expect(allowed.status).toBe(201);
    expect(await allowed.json()).toMatchObject({ game: { name: 'Spooky Castle (fork)', visibility: 'private' } });
  });

  it('returns a commit refusal verbatim and persists nothing', async () => {
    const context = await world();
    const verdict: BoundaryVerdict = {
      allowed: false,
      reasons: [{ code: 'denylist', detail: 'fork refused' }],
    };
    context.runtime.commit = { execute: vi.fn(async (): Promise<CommitResult> => ({ ok: false, verdict })) };

    const response = await fork(context.app, { visibility: 'private' });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ verdict });
    expect(context.deps.db.select().from(schema.games).all()).toHaveLength(1);
  });

  it('retries one unavailable commit with the same new game id', async () => {
    const context = await world();
    const seen: CommitOp[] = [];
    context.runtime.commit = {
      execute: vi.fn(async (operation): Promise<CommitResult> => {
        seen.push(operation);
        if (seen.length === 1) throw new CommitUnavailable('temporary');
        return { ok: true, sha: commitSha };
      }),
    };

    expect((await fork(context.app, { visibility: 'private' })).status).toBe(201);
    expect(seen).toHaveLength(2);
    expect(seen[0]).toEqual(seen[1]);
  });

  it('rejects invalid visibility and names longer than 60 characters before committing', async () => {
    const context = await world();

    expect((await fork(context.app, { visibility: 'listed' })).status).toBe(422);
    expect((await fork(context.app, { name: 'x'.repeat(61) })).status).toBe(422);
    expect(context.operations).toEqual([]);
  });

  it('rejects a foreign release, a player, and a disabled source game', async () => {
    const context = await world();
    context.deps.db
      .insert(schema.games)
      .values({
        id: 'g_other',
        ownerId: ids.user,
        title: 'Other',
        visibility: 'listed',
        repoVisibility: 'private',
        createdAt: now,
      })
      .run();
    context.deps.db
      .insert(schema.releases)
      .values({
        id: 'rel_other',
        gameId: 'g_other',
        seq: 1,
        version: '1.0.0',
        buildId: ids.build,
        snapshotId,
        gitTag: 'gm/other/v1.0.0',
        kind: 'publish',
        changelogJson: '{}',
        publishedBy: ids.user,
        publishedAt: now,
      })
      .run();
    expect((await fork(context.app, { releaseId: 'rel_other' })).status).toBe(404);

    const player: TestUser = {
      kind: 'user',
      userId: 'u_player',
      displayName: 'Player',
      email: 'player@example.test',
      platformRole: 'none',
      capability: 'player',
    };
    installUsers(context.deps, [player]);
    expect((await fork(context.app, {}, player.userId)).status).toBe(403);
    expect((await fork(context.app, { releaseId: 'missing' }, player.userId)).status).toBe(403);

    context.deps.db.update(schema.games).set({ forkable: false }).where(eq(schema.games.id, ids.game)).run();
    expect((await fork(context.app)).status).toBe(403);
    expect(context.operations).toEqual([]);
  });

  describe('variants', () => {
    const makers: TestUser[] = ['a', 'b'].map((key) => ({
      kind: 'user',
      userId: `u_maker_${key}`,
      displayName: `Maker ${key}`,
      email: `maker-${key}@example.test`,
      platformRole: 'none',
      capability: 'creator',
    }));
    const [forker, viewer] = makers as [TestUser, TestUser];

    async function variants(app: Awaited<ReturnType<typeof makeApp>>['app'], gameId: string, userId: string) {
      const response = await app.request(`/api/v1/games/${gameId}/variants`, { headers: asUser(userId) });
      expect(response.status).toBe(200);
      return (await response.json()) as {
        forkedFrom: { id: string; title: string } | null;
        forkReleaseId: string | null;
        variants: Array<{ id: string; title: string; published: boolean }>;
      };
    }

    async function forkedWorld() {
      const context = await world();
      installUsers(context.deps, makers);
      context.deps.db
        .update(schema.games)
        .set({ publishedReleaseId: releaseId })
        .where(eq(schema.games.id, ids.game))
        .run();
      const response = await fork(context.app, { visibility: 'private', name: 'Spooky night' }, forker.userId);
      expect(response.status).toBe(201);
      const forkId = ((await response.json()) as { game: { id: string } }).game.id;
      return { ...context, forkId };
    }

    it('shows a copy to its maker at once and to everyone else only once it is published', async () => {
      const context = await forkedWorld();

      expect((await variants(context.app, ids.game, forker.userId)).variants).toEqual([
        expect.objectContaining({ id: context.forkId, title: 'Spooky night', published: false }),
      ]);
      expect((await variants(context.app, ids.game, viewer.userId)).variants).toEqual([]);

      // Published but private: nobody else can play it, so it stays hidden.
      context.deps.db
        .update(schema.games)
        .set({ publishedReleaseId: 'rel_fork' })
        .where(eq(schema.games.id, context.forkId))
        .run();
      expect((await variants(context.app, ids.game, viewer.userId)).variants).toEqual([]);

      // Listed but never published stays hidden too: a variant is visible once it is published.
      context.deps.db
        .update(schema.games)
        .set({ publishedReleaseId: null })
        .where(eq(schema.games.id, context.forkId))
        .run();
      context.deps.db
        .update(schema.games)
        .set({ visibility: 'listed' })
        .where(eq(schema.games.id, context.forkId))
        .run();
      expect((await variants(context.app, ids.game, viewer.userId)).variants).toEqual([]);

      context.deps.db
        .update(schema.games)
        .set({ publishedReleaseId: 'rel_fork' })
        .where(eq(schema.games.id, context.forkId))
        .run();
      expect((await variants(context.app, ids.game, viewer.userId)).variants).toEqual([
        expect.objectContaining({ id: context.forkId, published: true }),
      ]);
    });

    it('names the original from the copy', async () => {
      const context = await forkedWorld();
      expect(await variants(context.app, context.forkId, forker.userId)).toMatchObject({
        forkedFrom: { id: ids.game, title: 'Spooky Castle' },
        variants: [],
      });
    });

    it('offers the published release to copy only while the original allows copies', async () => {
      const context = await forkedWorld();
      expect((await variants(context.app, ids.game, viewer.userId)).forkReleaseId).toBe(releaseId);

      context.deps.db.update(schema.games).set({ forkable: false }).where(eq(schema.games.id, ids.game)).run();
      expect((await variants(context.app, ids.game, viewer.userId)).forkReleaseId).toBeNull();
    });

    it('offers no copy of a release whose build is gone', async () => {
      const context = await forkedWorld();
      context.deps.db.update(schema.builds).set({ artifact: 'gc' }).where(eq(schema.builds.id, ids.build)).run();
      expect((await variants(context.app, ids.game, viewer.userId)).forkReleaseId).toBeNull();
    });

    // core#2340: the copy's maker offers a change back; the original's owner takes it into a new version or declines.
    describe('offered back', () => {
      const owner = asUser(ids.user);
      const json = { 'content-type': 'application/json' };

      async function offeredWorld() {
        const context = await forkedWorld();
        const { deps } = context;
        // The original has no checkout here, so a new version needs no git fork point.
        deps.db.update(schema.games).set({ githubPath: null }).where(eq(schema.games.id, ids.game)).run();
        deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(ids.build, ids.main);
        await writeFile(join(context.artifactPath, 'manifest.json'), JSON.stringify(manifest()));
        const copyMain = resolveBranch(deps.sqlite, context.forkId, 'main');
        const gravity = (rev: number, value: number, gameId = context.forkId, branchId = copyMain.id) =>
          appendTransaction(deps.sqlite, {
            gameId,
            branchId,
            baseRev: rev - 1,
            leaseToken: 0,
            actor: ids.user,
            kind: 'system',
            label: `Gravity ${value}`,
            baseBuildId: resolveBranch(deps.sqlite, gameId, branchId).latestBuildId!,
            commands: [],
            patches: [{ op: 'replace', path: ['globals', 'world.gravity'], value }],
            inverse: [{ op: 'replace', path: ['globals', 'world.gravity'], value: 9.8 }],
          });
        gravity(1, 4);
        const offer = (body: object = { title: 'Lighter gravity' }, userId = forker.userId) =>
          context.app.request(`/api/v1/games/${context.forkId}/offers`, {
            method: 'POST',
            headers: { ...asUser(userId), ...json },
            body: JSON.stringify(body),
          });
        const decide = (offerId: string, verb: 'take' | 'decline', headers = owner) =>
          context.app.request(`/api/v1/games/${ids.game}/offers/${offerId}/${verb}`, { method: 'POST', headers });
        const offersOf = async (userId: string) => {
          const response = await context.app.request(`/api/v1/games/${ids.game}/variants`, { headers: asUser(userId) });
          return ((await response.json()) as { offers: Array<{ id: string; title: string }> }).offers;
        };
        return { ...context, gravity, offer, decide, offersOf };
      }

      function manifest() {
        return {
          id: 'fixture',
          sdk: '^1.0.0',
          title: 'Fixture',
          inputs: { actions: {} },
          presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
          view: 'topdown',
          dimension: '2d',
          capabilities: [],
          palette: { categories: [], items: [] },
          tools: [],
          gizmos: {},
          saves: false,
          controls: [],
          overrides: { aliases: {}, retired: [] },
        };
      }

      it("shows a maker's offer on the original's Variants, and taking it plans it into a new version", async () => {
        const context = await offeredWorld();
        expect((await variants(context.app, context.forkId, forker.userId)) as object).toMatchObject({
          canOffer: true,
        });
        expect((await variants(context.app, ids.game, forker.userId)) as object).toMatchObject({ canOffer: false });
        // Only the copy's maker offers from it; the original's owner cannot even see this private copy.
        expect((await context.offer({ title: 'Lighter gravity' }, ids.user)).status).toBe(404);

        const created = await context.offer();
        expect(created.status).toBe(201);
        const offer = (await created.json()) as { id: string };
        expect(offer).toMatchObject({
          title: 'Lighter gravity',
          from: { id: context.forkId, title: 'Spooky night' },
          status: 'offered',
        });
        // Offering the same change again returns the same offer.
        expect(await (await context.offer()).json()).toMatchObject({ id: offer.id });
        expect(await context.offersOf(ids.user)).toEqual([expect.objectContaining({ id: offer.id })]);
        expect(await context.offersOf(forker.userId)).toEqual([]);
        expect(await context.offersOf(viewer.userId)).toEqual([]);

        expect((await context.decide(offer.id, 'take', asUser(forker.userId))).status).toBe(403);
        const taken = await context.decide(offer.id, 'take');
        expect(taken.status).toBe(201);
        const { plan } = (await taken.json()) as {
          plan: { id: string; targetBranchId: string; sourceGameId: string; status: string; auto: unknown[] };
        };
        expect(plan).toMatchObject({
          sourceGameId: context.forkId,
          status: 'planned',
          auto: [{ op: 'replace', path: ['globals', 'world.gravity'], value: 4 }],
          conflicts: [],
        });
        const version = resolveBranch(context.deps.sqlite, ids.game, plan.targetBranchId);
        expect(version).toMatchObject({ name: 'Lighter gravity', status: 'active' });
        expect(resolveBranch(context.deps.sqlite, ids.game, 'main').headRev).toBe(0);

        // The merge screen's routes read the plan and preview it against the new version, never main.
        const path = `/api/v1/games/${ids.game}/branches/${version.id}/merges/${plan.id}`;
        expect((await context.app.request(path, { headers: owner })).status).toBe(200);
        const previewed = await context.app.request(`${path}/preview`, { method: 'POST', headers: owner });
        expect(previewed.status).toBe(200);
        expect(await previewed.json()).toMatchObject({ doc: { globals: { 'world.gravity': 4 } } });
        const lease = await context.app.request(`/api/v1/games/${ids.game}/branches/${version.id}/lease`, {
          method: 'POST',
          headers: { ...owner, ...json },
          body: JSON.stringify({ sessionId: 'merge-screen' }),
        });
        const { token } = (await lease.json()) as { token: number };
        const landed = await context.app.request(`${path}/land`, {
          method: 'POST',
          headers: { ...owner, ...json },
          body: JSON.stringify({ sessionId: 'merge-screen', token }),
        });
        expect(landed.status).toBe(200);
        expect(resolveBranch(context.deps.sqlite, ids.game, version.id).headRev).toBe(1);
        expect(resolveBranch(context.deps.sqlite, ids.game, 'main').headRev).toBe(0);

        expect(await context.offersOf(ids.user)).toEqual([]);
        expect((await context.decide(offer.id, 'take')).status).toBe(409);
      });

      it('raises a conflict card where the original changed the same thing since the copy', async () => {
        const context = await offeredWorld();
        context.gravity(1, 12, ids.game, ids.main);
        const offer = (await (await context.offer()).json()) as { id: string };
        const taken = await context.decide(offer.id, 'take');
        expect(taken.status).toBe(201);
        expect(await taken.json()).toMatchObject({
          plan: {
            status: 'resolving',
            auto: [],
            conflicts: [
              {
                kind: 'both_changed',
                path: '/globals/world.gravity',
                ours: { after: 4 },
                theirs: { after: 12 },
              },
            ],
          },
        });
      });

      it('declines an offer, which then leaves the list and cannot be taken', async () => {
        const context = await offeredWorld();
        const offer = (await (await context.offer()).json()) as { id: string };
        const declined = await context.decide(offer.id, 'decline');
        expect(declined.status).toBe(200);
        expect(await declined.json()).toMatchObject({ status: 'declined' });
        expect(await context.offersOf(ids.user)).toEqual([]);
        expect((await context.decide(offer.id, 'take')).status).toBe(409);
        expect(
          context.deps.db.select().from(schema.branches).where(eq(schema.branches.gameId, ids.game)).all(),
        ).toHaveLength(1);
      });

      it("refuses an offer whose assets the original's audience may not have, when offered and when taken", async () => {
        const context = await offeredWorld();
        const reason = { code: 'rights' as const, path: 'assets/door.fbx', detail: 'Synty redistribution: none' };
        let refuse = true;
        context.runtime.checkRights = vi.fn(async (_path, visibility) =>
          refuse && visibility === 'public' ? [reason] : [],
        );

        const refused = await context.offer();
        expect(refused.status).toBe(422);
        expect(await refused.json()).toEqual({ rights: [reason] });
        expect(context.deps.db.select().from(schema.variantOffers).all()).toEqual([]);

        refuse = false;
        const offer = (await (await context.offer()).json()) as { id: string };
        refuse = true;
        const notTaken = await context.decide(offer.id, 'take');
        expect(notTaken.status).toBe(422);
        expect(await notTaken.json()).toEqual({ rights: [reason] });
        expect(
          context.deps.db.select().from(schema.branches).where(eq(schema.branches.gameId, ids.game)).all(),
        ).toHaveLength(1);
        expect(await context.offersOf(ids.user)).toEqual([expect.objectContaining({ id: offer.id })]);
      });

      it('refuses an offer with no change in it', async () => {
        const context = await offeredWorld();
        expect((await context.offer({ fromRev: 2 })).status).toBe(422);
        expect((await context.offer({ fromRev: 1, toRev: 5 })).status).toBe(422);
      });
    });
  });
});
