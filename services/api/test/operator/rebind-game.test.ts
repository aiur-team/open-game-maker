import { createHash } from 'node:crypto';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { RepositoryRebindResultSchema, type RepositoryRebindPlan } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { artifactEpoch } from '../../src/artifacts/session-grants.js';
import { daemonRowForGame } from '../../src/jobs/daemons.js';
import { X } from '../admin-fixture.js';
import { manifest } from '../builds/fixtures.js';
import { asUser } from '../helpers.js';
import { fixture, now, previewedDaemon, slug } from './rebind-game-fixture.js';

describe('operator repository rebind', () => {
  it('previews without writes, moves once, keeps saved state and other games, and rolls back', async () => {
    const { app, deps, facts, plan, send, id, neighbour, source, branchId } = await fixture();
    const buildId = 'b_previous';
    const releaseId = 'rel_previous';
    const snapshotId = 'snap_previous';
    deps.db
      .insert(schema.builds)
      .values({
        id: buildId,
        gameId: id,
        branchId,
        gitSha: source.sha,
        sdkVersion: '1.0.0',
        saveSchemaVersion: 1,
        achievementCatalogHash: 'none',
        status: 'tested',
        artifact: 'present',
        artifactPath: source.directory,
        createdAt: now,
      })
      .run();
    deps.db
      .insert(schema.overrideSnapshots)
      .values({
        id: snapshotId,
        gameId: id,
        branchId,
        buildId,
        headRev: 0,
        sha256: 'none',
        entriesJson: '[]',
        entityOpsJson: '[]',
        createdAt: now,
      })
      .run();
    deps.db
      .insert(schema.releases)
      .values({
        id: releaseId,
        gameId: id,
        buildId,
        snapshotId,
        gitTag: 'v1.0.0',
        seq: 1,
        version: '1.0.0',
        kind: 'publish',
        changelogJson: '[]',
        publishedAt: now,
        publishedBy: X.owner.userId,
      })
      .run();
    deps.db.update(schema.games).set({ publishedReleaseId: releaseId }).where(eq(schema.games.id, id)).run();
    const state = Buffer.from('saved progress');
    const owner = X.owner.userId;
    const identity = { userId: owner, gameId: id, slotId: '1' as const };
    deps.db
      .insert(schema.saveSlots)
      .values({ ...identity, kind: 'manual', headRevision: 1 })
      .run();
    deps.db
      .insert(schema.saveRevisions)
      .values({
        ...identity,
        revision: 1,
        buildId,
        branchId,
        releaseId,
        saveSchemaVersion: 1,
        payload: state,
        sha256: createHash('sha256').update(state).digest('hex'),
        deviceId: 'fixture-device',
        clientSeq: 1,
        reason: 'manual',
        createdAt: now,
      })
      .run();

    const daemonsBefore = deps.db.select().from(schema.gameDaemons).all();
    const rowBefore = deps.db.select().from(schema.games).where(eq(schema.games.id, id)).get();
    const originalBuild = () => deps.db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get();
    const originalRelease = () => deps.db.select().from(schema.releases).where(eq(schema.releases.id, releaseId)).get();
    const buildBefore = originalBuild();
    const releaseBefore = originalRelease();
    const playerCard = async () => {
      const response = await app.request(`/api/v1/games/${id}`, { headers: asUser(X.player.userId) });
      expect(response.status).toBe(200);
      return await response.json();
    };
    expect(await playerCard()).toMatchObject({ id, slug, ownerId: owner, visibility: 'listed' });
    const save = () =>
      deps.db
        .select()
        .from(schema.saveRevisions)
        .where(and(eq(schema.saveRevisions.gameId, id), eq(schema.saveRevisions.userId, owner)))
        .get();
    const epoch = artifactEpoch(deps.db, 'game', id);
    const preview = await send(plan);
    expect(preview.status).toBe(200);
    const confirmed = RepositoryRebindResultSchema.parse(await preview.json());
    expect(confirmed).toMatchObject({ plan, applied: false });
    const expectedTarget = { daemonKey: confirmed.daemonKey, daemon: confirmed.daemon };
    expect(
      await send({ ...plan, apply: true }, { ...asUser(X.admin.userId), 'content-type': 'application/json' }),
    ).toHaveProperty('status', 401);
    expect(deps.db.select().from(schema.gameDaemons).all()).toEqual(daemonsBefore);
    expect(deps.db.select().from(schema.games).where(eq(schema.games.id, id)).get()).toEqual(rowBefore);
    expect(artifactEpoch(deps.db, 'game', id)).toBe(epoch);
    expect((await send({ ...plan, apply: true })).status).toBe(409);
    expect(
      (await send({ ...plan, expectedTarget: { ...expectedTarget, daemonKey: 'former-target' }, apply: true })).status,
    ).toBe(409);
    expect(deps.db.select().from(schema.gameDaemons).all()).toEqual(daemonsBefore);
    const apply = { ...plan, expectedTarget, apply: true };
    const both = await Promise.all([send(apply), send(apply)]);
    expect(both.map((result) => result.status).sort()).toEqual([200, 409]);
    const after = await facts();
    const { port, checkoutPath, unit, envFile } = after.daemon;
    expect(after).toMatchObject({
      game: { id, repo: plan.target.repo, repoVisibility: 'private' },
      daemon: plan.target.daemon,
    });
    expect(daemonRowForGame(deps.db, neighbour)).toMatchObject({ port: 4101, checkoutPath: source.directory });
    expect(artifactEpoch(deps.db, 'game', id)).not.toBe(epoch);
    expect(deps.db.select().from(schema.games).where(eq(schema.games.id, id)).get()).toMatchObject({
      id,
      slug,
      ownerId: owner,
      publishedReleaseId: releaseId,
      visibility: 'listed',
      title: 'Moving Game',
    });
    expect(save()).toMatchObject({ payload: state, releaseId, buildId });
    expect(await playerCard()).toMatchObject({ id, slug, ownerId: owner, visibility: 'listed' });
    expect(originalBuild()).toEqual(buildBefore);
    expect(originalRelease()).toEqual(releaseBefore);

    const reverse: RepositoryRebindPlan = {
      gameId: id,
      expected: { repo: plan.target.repo, repoVisibility: 'private', daemon: { port, checkoutPath, unit, envFile } },
      target: {
        repo: plan.expected.repo,
        repoVisibility: 'public',
        daemon: { checkoutPath: plan.expected.daemon.checkoutPath, port: plan.expected.daemon.port },
      },
    };
    const reverseTarget = await previewedDaemon(await send(reverse));
    expect((await send({ ...reverse, expectedTarget: reverseTarget, apply: true })).status).toBe(200);
    expect((await facts()).game).toEqual({
      id,
      repo: plan.expected.repo,
      repoVisibility: 'public',
      slug,
      title: 'Moving Game',
    });
    expect(daemonRowForGame(deps.db, neighbour)).toMatchObject({ port: 4101 });
    expect(save()).toMatchObject({ payload: state, releaseId, buildId });
    expect(originalBuild()).toEqual(buildBefore);
    expect(originalRelease()).toEqual(releaseBefore);
    expect(deps.db.select().from(schema.games).where(eq(schema.games.id, id)).get()).toEqual(rowBefore);
  });

  it('rejects missing identity, occupied ports, origin/manifest changes, and unfinished source work', async () => {
    const { deps, plan, send, target, id, branchId } = await fixture();
    const before = deps.db.select().from(schema.games).where(eq(schema.games.id, id)).get();
    const apply = (patch: Partial<RepositoryRebindPlan> = {}) => send({ ...plan, ...patch, apply: true });
    expect((await apply({ gameId: 'wrong-game' })).status).toBe(409);
    expect((await apply({ target: { ...plan.target, daemon: { ...plan.target.daemon, port: 4101 } } })).status).toBe(
      409,
    );
    target.git('remote', 'set-url', 'origin', 'https://github.com/example/other');
    expect((await apply()).status).toBe(422);
    target.git('remote', 'set-url', 'origin', 'https://github.com/example/standalone');
    writeFileSync(join(target.directory, 'gm.manifest.json'), '{}');
    expect((await apply()).status).toBe(422);
    writeFileSync(join(target.directory, 'gm.manifest.json'), JSON.stringify(manifest()));
    deps.db
      .insert(schema.builds)
      .values({
        id: 'b_pending',
        gameId: id,
        branchId,
        gitSha: target.sha,
        sdkVersion: '1.0.0',
        saveSchemaVersion: 1,
        achievementCatalogHash: 'none',
        status: 'building',
        artifact: 'present',
        artifactPath: target.directory,
        createdAt: now,
      })
      .run();
    expect((await apply()).status).toBe(409);
    deps.db.update(schema.builds).set({ status: 'tested' }).where(eq(schema.builds.id, 'b_pending')).run();
    deps.db
      .insert(schema.jobs)
      .values({
        id: 'j_active',
        gameId: id,
        branchId,
        creatorId: X.owner.userId,
        kind: 'feature',
        plan: '{}',
        state: 'running',
        reservation: '{}',
        hardCapMicroUsd: 0,
        complexity: 1,
        start: 'now',
        slot: 'edit',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    expect((await apply()).status).toBe(409);
    deps.db.update(schema.jobs).set({ state: 'done', terminalAt: now }).where(eq(schema.jobs.id, 'j_active')).run();
    deps.db
      .insert(schema.gameDrafts)
      .values({
        id: 'draft-active',
        gameId: id,
        creatorId: X.owner.userId,
        choices: '{}',
        status: 'open',
        createdAt: now,
        updatedAt: now,
        expiresAt: '2026-12-31T00:00:00Z',
      })
      .run();
    expect((await apply()).status).toBe(409);
    expect(deps.db.select().from(schema.games).where(eq(schema.games.id, id)).get()).toEqual(before);
  });

  it('rejects a game folder alias and records a verified absolute checkout path', async () => {
    const { root, plan, send, target, facts } = await fixture();
    const other = join(target.directory, 'games', 'another-game');
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, 'gm.manifest.json'), JSON.stringify(manifest()));
    symlinkSync(other, join(target.directory, 'games', slug), 'dir');
    const nested = { ...plan.target, repo: { ...plan.target.repo, path: `games/${slug}` } };
    expect((await send({ ...plan, target: nested, apply: true })).status).toBe(422);
    expect((await facts()).game.repo).toEqual(plan.expected.repo);

    const alias = join(root, 'target-link');
    symlinkSync(target.directory, alias, 'dir');
    const aliasedCheckout = { ...plan.target, daemon: { ...plan.target.daemon, checkoutPath: alias } };
    const preview = await send({ ...plan, target: aliasedCheckout });
    const confirmed = RepositoryRebindResultSchema.parse(await preview.json());
    expect(confirmed.plan.target.daemon.checkoutPath).toBe(target.directory);
    const expectedTarget = { daemonKey: confirmed.daemonKey, daemon: confirmed.daemon };
    expect((await send({ ...plan, target: aliasedCheckout, expectedTarget, apply: true })).status).toBe(200);
    expect((await facts()).daemon.checkoutPath).toBe(target.directory);
  });

  it('refuses an ambiguous registered target during both preview and apply', async () => {
    const { deps, plan, send, facts, target } = await fixture();
    const repo = `${plan.target.repo.owner}/${plan.target.repo.name}`;
    for (const [name, port] of [
      ['target-one', plan.target.daemon.port],
      ['target-two', 4202],
    ] as const) {
      deps.db
        .insert(schema.gameDaemons)
        .values({
          slug: name,
          repo,
          checkoutPath: target.directory,
          port,
          unit: `${name}.service`,
          envFile: join(target.directory, `${name}.env`),
          status: 'running',
          createdAt: now,
        })
        .run();
    }
    const before = deps.db.select().from(schema.gameDaemons).all();
    for (const apply of [false, true]) {
      expect((await send({ ...plan, apply })).status).toBe(409);
      expect((await facts()).game.repo).toEqual(plan.expected.repo);
      expect(deps.db.select().from(schema.gameDaemons).all()).toEqual(before);
    }
  });
});
