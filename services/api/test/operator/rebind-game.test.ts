import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RepositoryRebindResultSchema, type RepositoryRebindPlan } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import { artifactEpoch } from '../../src/artifacts/session-grants.js';
import { ensureMainBranch } from '../../src/design/store.js';
import { daemonRowForGame } from '../../src/jobs/daemons.js';
import { releaseRuntimeFor, setReleaseRuntime } from '../../src/releases/routes.js';
import { seededApp, X } from '../admin-fixture.js';
import { builtFiles, manifest } from '../builds/fixtures.js';
import { asUser, INTERNAL_TOKEN } from '../helpers.js';

const slug = 'moving-game';
const endpoint = `/internal/operator/games/${slug}`;
const internal = { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' };
const now = '2026-12-11T00:00:00Z';
const roots: string[] = [];

async function previewedDaemon(response: Response) {
  expect(response.status).toBe(200);
  const { daemonKey, daemon } = RepositoryRebindResultSchema.parse(await response.json());
  return { daemonKey, daemon };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ogm-rebind-')));
  roots.push(root);
  const sourceRepo = { owner: 'example', name: 'open-games', path: `games/${slug}` };
  const targetRepo = { owner: 'example', name: 'standalone', path: '' };
  function checkout(name: string, path: string, repo: string) {
    const directory = join(root, name);
    mkdirSync(join(directory, path), { recursive: true });
    writeFileSync(join(directory, path, 'gm.manifest.json'), JSON.stringify({ ...manifest(), id: slug }));
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-C', directory, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', ...args],
        { encoding: 'utf8' },
      ).trim();
    git('init', '-q', '-b', 'main');
    git('remote', 'add', 'origin', `https://github.com/example/${repo}.git`);
    git('add', '.');
    git('commit', '-qm', 'Fixture game');
    return { directory, git, sha: git('rev-parse', 'HEAD') };
  }
  const source = checkout('source', sourceRepo.path, sourceRepo.name);
  const target = checkout('target', targetRepo.path, targetRepo.name);
  const { app, deps } = await seededApp();
  const sourceDaemon = { port: 4101, checkoutPath: source.directory };
  const register = async (gameSlug: string) => {
    const response = await app.request('/internal/operator/games', {
      method: 'POST',
      headers: internal,
      body: JSON.stringify({
        slug: gameSlug,
        title: 'Moving Game',
        repo: { ...sourceRepo, path: `games/${gameSlug}` },
        daemon: sourceDaemon,
        ownerId: X.owner.userId,
        repoVisibility: 'public',
        visibility: 'listed',
      }),
    });
    expect(response.status).toBe(201);
    return (await response.json()) as { id: string };
  };
  // The game being moved owns the daemon row. The other game must retain that exact row and port.
  const { id } = await register(slug);
  const { id: neighbour } = await register('another-game');
  ensureMainBranch(deps.sqlite, id, { now: new Date(now) });
  const facts = async () =>
    (await (await app.request(endpoint, { headers: internal })).json()) as {
      game: { id: string; repo: typeof sourceRepo; repoVisibility: 'public' | 'private' };
      daemon: { port: number; checkoutPath: string; unit: string; envFile: string };
      branch: { id: string };
    };
  const current = await facts();
  const { checkoutPath, port, unit, envFile } = current.daemon;
  const plan: RepositoryRebindPlan = {
    gameId: id,
    expected: {
      repo: current.game.repo,
      repoVisibility: current.game.repoVisibility,
      daemon: { checkoutPath, port, unit, envFile },
    },
    target: { repo: targetRepo, repoVisibility: 'private', daemon: { port: 4201, checkoutPath: target.directory } },
  };
  const send = (payload: unknown, headers: Record<string, string> = internal) =>
    app.request(`${endpoint}/rebind`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  return { app, deps, root, source, target, facts, plan, send, id, neighbour, branchId: current.branch.id };
}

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

  it('accepts a checked build from the new registered checkout', async () => {
    const { app, deps, plan, send, root, target, id, facts } = await fixture();
    deps.config.artifactReleaseGate = true;
    setReleaseRuntime(deps, {
      ...releaseRuntimeFor(deps),
      checkRights: async () => [],
      commit: {
        async execute(op) {
          if (op.kind === 'release') return { ok: true, sha: op.sha };
          throw new Error(`unexpected operation ${op.kind}`);
        },
      },
    });
    const expectedTarget = await previewedDaemon(await send(plan));
    expect((await send({ ...plan, expectedTarget, apply: true })).status).toBe(200);
    const directory = builtFiles(join(root, 'artifact'));
    writeFileSync(join(directory, 'manifest.json'), target.git('show', `${target.sha}:gm.manifest.json`));
    const artifact = execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', directory, '.']);
    const receipt = await app.request(`${endpoint}/publish-checks`, {
      method: 'POST',
      headers: internal,
      body: JSON.stringify({
        gitSha: target.sha,
        artifactSha256: createHash('sha256').update(artifact).digest('hex'),
        surface: 'game',
        sizes: [],
        checks: [
          { name: 'pnpm run build', result: 'passed' },
          { name: 'pnpm run test', result: 'passed' },
        ],
      }),
    });
    expect(receipt.status).toBe(201);
    const checkId = ((await receipt.json()) as { id: string }).id;
    const response = await app.request(`${endpoint}/builds`, {
      method: 'POST',
      headers: { ...internal, 'content-type': 'application/gzip', 'x-gm-sha': target.sha, 'x-gm-check-id': checkId },
      body: artifact,
    });
    expect(response.status).toBe(201);
    expect(await facts()).toMatchObject({ game: { id, repo: plan.target.repo }, build: { gitSha: target.sha } });
  });
});
