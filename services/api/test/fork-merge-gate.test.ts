import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app/app.js';
import { createChatJobDirectory } from '../src/build-chat/job-directory.js';
import { MemoryBaseDocSource } from '../src/design/base-doc.js';
import { switchBranchBuild } from '../src/design/reapply.js';
import { snapshotAt } from '../src/design/snapshot.js';
import { resolveBranch } from '../src/design/store.js';
import { promoteOffer } from '../src/forks/merge-gate.js';
import { agentDesignRoutes } from '../src/internal/agent-design.js';
import { ticketJobResolver } from '../src/internal/ticket-job.js';
import { storedDaemonFor } from '../src/jobs/controls.js';
import { forkDaemonTarget } from '../src/jobs/fork-daemon.js';
import { activeJobs, activeJobsForSlug, byTicket } from '../src/jobs/repo.js';
import { markTerminal } from '../src/jobs/spend-cap.js';
import { buildReferences } from '../src/releases/gc.js';
import { manifest, offeredWorld } from './forks-offer-fixtures.js';
import { landDesign, ownerAccount, runningBuild, takenOffer } from './fork-merge-fixtures.js';
import { asUser, installUsers, seedAccounts } from './helpers.js';
import { ids } from './release-fixtures.js';

it('records the offered revision and staging version when an offer is taken', async () => {
  const context = await offeredWorld();
  const offer = (await (await context.offer()).json()) as { id: string };
  const taken = await context.decide(offer.id, 'take');
  const { plan } = (await taken.json()) as { plan: { targetBranchId: string; sourceBuildId: string } };
  const source = context.deps.sqlite.prepare('SELECT source_git_sha FROM fork_offers WHERE id = ?').get(offer.id) as {
    source_git_sha: string;
  };
  expect(context.deps.sqlite.prepare('SELECT * FROM fork_merge_gates WHERE offer_id = ?').get(offer.id)).toMatchObject({
    offer_id: offer.id,
    game_id: ids.game,
    staging_branch_id: plan.targetBranchId,
    main_branch_id: ids.main,
    source_revision: 1,
    source_build_id: plan.sourceBuildId,
    source_git_sha: source.source_git_sha,
    target_revision: 0,
    code_state: 'pending',
    design_state: 'pending',
    status: 'working',
  });
});

it('does not let an administrator take an offer hidden from the target owner', async () => {
  const context = await offeredWorld();
  const offer = (await (await context.offer()).json()) as { id: string };
  seedAccounts(context.deps, [ownerAccount]);
  context.deps.db
    .insert(schema.gameAccess)
    .values({
      gameId: context.forkId,
      email: ownerAccount.email,
      access: 'hide',
      updatedBy: 'fork-owner',
      updatedAt: '2026-12-16T12:00:00.000Z',
    })
    .run();
  const admin = { ...ownerAccount, userId: 'u_admin', email: 'admin@example.test', platformRole: 'admin' as const };
  installUsers(context.deps, [admin]);
  const response = await context.decide(offer.id, 'take', asUser(admin.userId));
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'offer_source_changed' });
});

it('persists design completion against the pinned offer without changing main', async () => {
  const context = await takenOffer();
  expect((await landDesign(context)).status).toBe(200);
  const row = context.deps.sqlite
    .prepare('SELECT design_state, design_transaction_id, code_state, status FROM fork_merge_gates WHERE offer_id = ?')
    .get(context.offer.id);
  expect(row).toMatchObject({ design_state: 'succeeded', code_state: 'pending', status: 'working' });
  expect((row as { design_transaction_id: string }).design_transaction_id).toBeTruthy();
  expect(context.deps.sqlite.prepare('SELECT head_rev FROM branches WHERE id = ?').get(ids.main)).toEqual({
    head_rev: 0,
  });
  expect(buildReferences(context.deps, context.plan.sourceBuildId)).toContain('fork offer');
});

it('keeps an offered design edit when the staged build switches', async () => {
  const context = await takenOffer();
  expect((await landDesign(context)).status).toBe(200);
  const source = new MemoryBaseDocSource();
  const controls = [
    {
      id: 'world.gravity',
      label: 'Gravity',
      scope: 'global' as const,
      path: '/globals/world.gravity',
      widget: { kind: 'slider' as const, min: 0, max: 10 },
      default: 9.8,
    },
  ];
  const buildManifest = { ...manifest(), controls };
  const buildId = 'build_01K8Z6Y7X8P9Q0R1S2T3V4W5XF';
  source.set(ids.game, ids.build, context.doc, buildManifest);
  source.set(ids.game, buildId, context.doc, buildManifest);
  const branch = resolveBranch(context.deps.sqlite, ids.game, context.plan.targetBranchId);
  await switchBranchBuild(context.deps.sqlite, source, branch, buildId, { actor: 'system:builder', token: 0 });
  expect((await snapshotAt(context.deps.sqlite, source, branch.id)).doc.globals['world.gravity']).toBe(4);
});

it('records an abandoned design merge as a failed gate', async () => {
  const context = await takenOffer();
  const response = await context.app.request(`${context.path}/abandon`, { method: 'POST', headers: context.headers });
  expect(response.status).toBe(200);
  expect(
    context.deps.sqlite
      .prepare('SELECT design_state, status, failure_reason FROM fork_merge_gates WHERE offer_id = ?')
      .get(context.offer.id),
  ).toEqual({ design_state: 'failed', status: 'failed', failure_reason: 'design_abandoned' });
  const remote = vi.fn();
  expect(await promoteOffer(context.deps, context.offer.id, remote)).toMatchObject({ status: 'failed' });
  expect(remote).not.toHaveBeenCalled();
});

it('records a failed code build and leaves main untouched', async () => {
  const context = await takenOffer();
  const { jobId, lifecycle } = runningBuild(context);
  markTerminal(lifecycle, jobId, 'failed', { deferRelease: true });
  expect(
    context.deps.sqlite
      .prepare('SELECT code_state, status, failure_reason FROM fork_merge_gates WHERE offer_id = ?')
      .get(context.offer.id),
  ).toEqual({ code_state: 'failed', status: 'failed', failure_reason: 'build_failed' });
  const remote = vi.fn();
  expect(await promoteOffer(context.deps, context.offer.id, remote)).toMatchObject({ status: 'failed' });
  expect(remote).not.toHaveBeenCalled();
  expect(context.deps.sqlite.prepare('SELECT head_rev FROM branches WHERE id = ?').get(ids.main)).toEqual({
    head_rev: 0,
  });
});

it('records a checked build only for the offered staging branch', async () => {
  const context = await takenOffer();
  const { jobId, lifecycle, at } = runningBuild(context);
  const buildId = 'build_fork_gate_test';
  context.deps.db
    .insert(schema.builds)
    .values({
      id: buildId,
      gameId: ids.game,
      branchId: context.plan.targetBranchId,
      jobId,
      gitSha: 'a'.repeat(40),
      sdkVersion: '1.0.0',
      saveSchemaVersion: 0,
      achievementCatalogHash: 'hash',
      status: 'tested',
      artifact: 'present',
      artifactPath: '/test/build',
      createdAt: at,
    })
    .run();
  context.deps.sqlite
    .prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?')
    .run(buildId, context.plan.targetBranchId);
  markTerminal(lifecycle, jobId, 'done', { deferRelease: true });
  expect(
    context.deps.sqlite
      .prepare('SELECT code_state, code_build_id, staging_git_sha, status FROM fork_merge_gates WHERE offer_id = ?')
      .get(context.offer.id),
  ).toEqual({ code_state: 'succeeded', code_build_id: buildId, staging_git_sha: 'a'.repeat(40), status: 'working' });
});

it('routes a staged job only to its dedicated daemon, including recovery and idle accounting', async () => {
  const context = await takenOffer();
  const { jobId, at } = runningBuild(context);
  const game = context.deps.db.select().from(schema.games).where(eq(schema.games.id, ids.game)).get()!;
  const stageSlug = `forkgate-${context.plan.targetBranchId.slice(2).toLowerCase()}`;
  context.deps.db
    .update(schema.games)
    .set({ githubOwner: 'fixture', githubRepo: 'games', githubPath: 'games/target' })
    .where(eq(schema.games.id, ids.game))
    .run();
  context.deps.sqlite
    .prepare(
      "UPDATE fork_merge_gates SET target_owner = 'fixture', target_repo = 'games', target_path = 'games/target' WHERE offer_id = ?",
    )
    .run(context.offer.id);
  context.deps.db
    .update(schema.jobs)
    .set({ aiurRepo: 'fixture/games', aiurIssueNumber: 123 })
    .where(eq(schema.jobs.id, jobId))
    .run();
  const daemon = (slug: string, port: number) => ({
    slug,
    port,
    repo: 'fixture/games',
    checkoutPath: `/daemons/${slug}`,
    unit: `ogm-aiur@${slug}.service`,
    envFile: `/daemons/${slug}.env`,
    status: 'running' as const,
    maxConcurrentAgents: 1,
    createdAt: at,
  });
  context.deps.db.insert(schema.gameDaemons).values(daemon(game.slug!, 4101)).run();
  expect(byTicket(context.deps.db, game.slug!, '123')).toBeNull();
  context.deps.db.insert(schema.gameDaemons).values(daemon(stageSlug, 4102)).run();
  expect(forkDaemonTarget(context.deps.db, stageSlug)).toEqual({
    branchId: context.plan.targetBranchId,
    gameSlug: 'target',
    repo: 'fixture/games',
  });
  context.deps.sqlite.prepare('UPDATE fork_merge_gates SET job_id = NULL WHERE offer_id = ?').run(context.offer.id);
  expect(forkDaemonTarget(context.deps.db, stageSlug)).toBeUndefined();
  context.deps.sqlite.prepare('UPDATE fork_merge_gates SET job_id = ? WHERE offer_id = ?').run(jobId, context.offer.id);
  expect(byTicket(context.deps.db, stageSlug, '123')).toEqual({ id: jobId, state: 'running' });
  expect(activeJobs(context.deps.db, stageSlug)).toEqual([{ jobId, ticket: '123' }]);
  expect(activeJobsForSlug(context.deps.db, stageSlug)).toEqual([{ kind: 'feature' }]);
  expect(await createChatJobDirectory(context.deps.db).get(jobId)).toMatchObject({
    aiur: { daemonSlug: stageSlug, ticket: '123' },
  });
  expect(activeJobs(context.deps.db, game.slug!)).toEqual([]);
  expect(activeJobsForSlug(context.deps.db, game.slug!)).toEqual([]);
  const mainClient = vi.fn(async () => ({}) as never);
  const stagingClient = vi.fn(async () => ({}) as never);
  context.deps.aiurClientForGame = mainClient;
  context.deps.aiurClientForJob = stagingClient;
  await storedDaemonFor(context.deps, ids.game, jobId);
  expect(stagingClient).toHaveBeenCalledWith(jobId);
  expect(mainClient).not.toHaveBeenCalled();
  context.deps.registry.ticketJobResolver = ticketJobResolver(context.deps.db);
  const app = createApp(context.deps);
  app.route(
    '/internal',
    agentDesignRoutes({
      identityForSecret: async (secret) =>
        secret === 'stage' ? { repo: 'fixture/games', slug: stageSlug } : { repo: 'fixture/games', slug: game.slug! },
    }),
  );
  const design = (secret: string) =>
    app.request('/internal/jobs/by-ticket/123/design', {
      headers: { authorization: `Bearer ${secret}` },
    });
  expect((await design('stage')).status).toBe(200);
  expect((await design('main')).status).toBe(404);
  context.deps.db.update(schema.games).set({ githubPath: 'games/moved' }).where(eq(schema.games.id, ids.game)).run();
  expect(forkDaemonTarget(context.deps.db, stageSlug)).toBeUndefined();
  expect(byTicket(context.deps.db, stageSlug, '123')).toBeNull();
});

it('blocks the ordinary main build switch while an offered build is still staged', async () => {
  const context = await takenOffer();
  const { jobId, at } = runningBuild(context);
  const buildId = 'build_01K8Z6Y7X8P9Q0R1S2T3V4W5XF';
  context.deps.db
    .insert(schema.builds)
    .values({
      id: buildId,
      gameId: ids.game,
      branchId: context.plan.targetBranchId,
      jobId,
      gitSha: 'a'.repeat(40),
      sdkVersion: '1.0.0',
      saveSchemaVersion: 0,
      achievementCatalogHash: 'hash',
      status: 'tested',
      artifact: 'present',
      artifactPath: '/test/build',
      createdAt: at,
    })
    .run();
  const lease = await context.app.request(`/api/v1/games/${ids.game}/branches/${ids.main}/lease`, {
    method: 'POST',
    headers: context.headers,
    body: JSON.stringify({ sessionId: 'switch-test' }),
  });
  const { token } = (await lease.json()) as { token: number };
  const result = await context.app.request(`/api/v1/games/${ids.game}/branches/${ids.main}/switch`, {
    method: 'POST',
    headers: context.headers,
    body: JSON.stringify({ sessionId: 'switch-test', token, buildId }),
  });
  expect(result.status).toBe(409);
  expect(await result.json()).toEqual({ error: 'fork_merge_pending' });
  expect(context.deps.sqlite.prepare('SELECT head_rev FROM branches WHERE id = ?').get(ids.main)).toEqual({
    head_rev: 0,
  });
});

it('does not plan a direct merge of an offered staging version into main', async () => {
  const context = await offeredWorld();
  const offer = (await (await context.offer()).json()) as { id: string };
  const taken = await context.decide(offer.id, 'take');
  expect(taken.status).toBe(201);
  const { plan } = (await taken.json()) as { plan: { targetBranchId: string } };

  const response = await context.app.request(`/api/v1/games/${ids.game}/branches/${ids.main}/merges`, {
    method: 'POST',
    headers: { ...asUser(ids.user), 'content-type': 'application/json' },
    body: JSON.stringify({ sourceBranchId: plan.targetBranchId }),
  });
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'fork_merge_pending' });
});

it('refuses to land an earlier plan after its source becomes an offered staging version', async () => {
  const context = await offeredWorld();
  const offer = (await (await context.offer()).json()) as { id: string };
  const taken = await context.decide(offer.id, 'take');
  const { plan: offered } = (await taken.json()) as { plan: { targetBranchId: string } };
  const headers = { ...asUser(ids.user), 'content-type': 'application/json' };
  context.deps.db.update(schema.forkOffers).set({ status: 'offered' }).where(eq(schema.forkOffers.id, offer.id)).run();
  const created = await context.app.request(`/api/v1/games/${ids.game}/branches/${ids.main}/merges`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ sourceBranchId: offered.targetBranchId }),
  });
  expect(created.status).toBe(201);
  const plan = (await created.json()) as { id: string };
  const path = `/api/v1/games/${ids.game}/branches/${ids.main}/merges/${plan.id}`;
  expect((await context.app.request(`${path}/preview`, { method: 'POST', headers })).status).toBe(200);
  const lease = await context.app.request(`/api/v1/games/${ids.game}/branches/${ids.main}/lease`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ sessionId: 'fork-gate-test' }),
  });
  const { token } = (await lease.json()) as { token: number };
  context.deps.db.update(schema.forkOffers).set({ status: 'taken' }).where(eq(schema.forkOffers.id, offer.id)).run();
  const response = await context.app.request(`${path}/land`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ sessionId: 'fork-gate-test', token }),
  });
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'fork_merge_pending' });
  expect(context.deps.sqlite.prepare('SELECT head_rev FROM branches WHERE id = ?').get(ids.main)).toEqual({
    head_rev: 0,
  });
});
