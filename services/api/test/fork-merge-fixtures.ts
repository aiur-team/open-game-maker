import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect } from 'vitest';
import { stageArtifact } from '../src/builds/publish.js';
import { appendBuildSwitch } from '../src/design/store.js';
import { markTerminal } from '../src/jobs/spend-cap.js';
import { builtFiles } from './builds/fixtures.js';
import { manifest, offeredWorld, publishOfferedFork } from './forks-offer-fixtures.js';
import { asUser, seedAccounts } from './helpers.js';
import { ids } from './release-fixtures.js';

export const ownerAccount = {
  kind: 'user' as const,
  userId: ids.user,
  displayName: 'Creator',
  email: 'creator@example.test',
  platformRole: 'none' as const,
  capability: 'creator' as const,
};

export function hideFromOwner(context: Awaited<ReturnType<typeof takenOffer>>) {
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
}

export async function takenOffer(
  additionalRevision = false,
  visibility: { source?: 'private' | 'public'; target?: 'private' | 'public'; published?: boolean } = {},
) {
  const context = await offeredWorld();
  if (additionalRevision) context.gravity(2, 5);
  context.deps.db
    .update(schema.games)
    .set({ repoVisibility: visibility.target ?? 'private' })
    .where(eq(schema.games.id, ids.game))
    .run();
  context.deps.db
    .update(schema.games)
    .set({
      githubOwner: 'fixture',
      githubRepo: 'games',
      githubPath: 'games/source',
      repoVisibility: visibility.source ?? 'private',
    })
    .where(eq(schema.games.id, context.forkId))
    .run();
  if (visibility.source === 'public' && visibility.published !== false) await publishOfferedFork(context);
  const offer = (await (await context.offer()).json()) as { id: string };
  const taken = await context.decide(offer.id, 'take');
  expect(taken.status).toBe(201);
  const { plan } = (await taken.json()) as {
    plan: { id: string; targetBranchId: string; sourceBuildId: string; status: string };
  };
  const headers = { ...asUser(ids.user), 'content-type': 'application/json' };
  const path = `/api/v1/games/${ids.game}/branches/${plan.targetBranchId}/merges/${plan.id}`;
  return { ...context, offer, plan, headers, path };
}

export async function landDesign(context: Awaited<ReturnType<typeof takenOffer>>) {
  if (context.plan.status === 'resolving') {
    expect(
      (
        await context.app.request(`${context.path}/resolve-all`, {
          method: 'POST',
          headers: context.headers,
          body: JSON.stringify({ resolution: 'ours' }),
        })
      ).status,
    ).toBe(200);
  }
  expect(
    (await context.app.request(`${context.path}/preview`, { method: 'POST', headers: context.headers })).status,
  ).toBe(200);
  const lease = await context.app.request(`/api/v1/games/${ids.game}/branches/${context.plan.targetBranchId}/lease`, {
    method: 'POST',
    headers: context.headers,
    body: JSON.stringify({ sessionId: 'fork-design-test' }),
  });
  const { token } = (await lease.json()) as { token: number };
  return context.app.request(`${context.path}/land`, {
    method: 'POST',
    headers: context.headers,
    body: JSON.stringify({ sessionId: 'fork-design-test', token }),
  });
}

export function runningBuild(context: Awaited<ReturnType<typeof takenOffer>>) {
  const jobId = 'j_fork_gate_test';
  const at = '2026-12-16T12:00:00.000Z';
  context.deps.db
    .insert(schema.jobs)
    .values({
      id: jobId,
      gameId: ids.game,
      branchId: context.plan.targetBranchId,
      creatorId: ids.user,
      kind: 'feature',
      complexity: 1,
      state: 'running',
      start: 'now',
      slot: 'edit',
      plan: JSON.stringify({
        title: 'Merge',
        summary: 'Merge',
        scope: { included: [], excluded: [] },
        tickets: [{ key: 'merge', skills: [], dependsOn: [], acceptanceCriteria: [] }],
      }),
      reservation: JSON.stringify({ amountMicroUsd: 1, sizeClass: 'small', confidence: 'low' }),
      hardCapMicroUsd: 1,
      createdAt: at,
      updatedAt: at,
    })
    .run();
  context.deps.sqlite.prepare('UPDATE fork_merge_gates SET job_id = ? WHERE offer_id = ?').run(jobId, context.offer.id);
  const lifecycle = {
    db: context.deps.db,
    sqlite: context.deps.sqlite,
    events: context.deps.events,
    defaults: { dailyAllowanceMicroUsd: 5_000_000, resetZone: 'America/Los_Angeles' },
  };
  return { jobId, lifecycle, at };
}

export async function checkedBuild(context: Awaited<ReturnType<typeof takenOffer>>) {
  expect((await landDesign(context)).status).toBe(200);
  const { jobId, lifecycle, at } = runningBuild(context);
  const buildId = 'build_fork_gate_checked';
  const sha = 'a'.repeat(40);
  context.deps.db
    .insert(schema.builds)
    .values({
      id: buildId,
      gameId: ids.game,
      branchId: context.plan.targetBranchId,
      jobId,
      gitSha: sha,
      sdkVersion: '1.0.0',
      saveSchemaVersion: 0,
      achievementCatalogHash: 'hash',
      status: 'tested',
      artifact: 'present',
      artifactPath: '/test/build',
      createdAt: at,
    })
    .run();
  appendBuildSwitch(
    context.deps.sqlite,
    {
      gameId: ids.game,
      branchId: context.plan.targetBranchId,
      baseRev: 1,
      leaseToken: 0,
      actor: 'system:builder',
      kind: 'system',
      label: 'Checked build',
      baseBuildId: buildId,
      commands: [{ op: 'invoke', command: 'build.switch', args: { from: ids.build, to: buildId } }],
      patches: [],
      inverse: [],
    },
    buildId,
  );
  context.deps.db
    .insert(schema.reapplyReports)
    .values({
      gameId: ids.game,
      branchId: context.plan.targetBranchId,
      fromBuildId: ids.build,
      toBuildId: buildId,
      reportJson: JSON.stringify({ needsChoice: [], conflicts: [] }),
      computedAt: at,
    })
    .run();
  context.deps.db
    .update(schema.games)
    .set({ githubOwner: 'fixture', githubRepo: 'games', githubPath: 'games/target' })
    .where(eq(schema.games.id, ids.game))
    .run();
  context.deps.db
    .update(schema.games)
    .set({ githubOwner: 'fixture', githubRepo: 'games', githubPath: 'games/source' })
    .where(eq(schema.games.id, context.forkId))
    .run();
  context.deps.sqlite
    .prepare(
      `UPDATE fork_merge_gates SET target_git_sha = ?, target_owner = 'fixture', target_repo = 'games', target_path = 'games/target', source_owner = 'fixture', source_repo = 'games', source_path = 'games/source' WHERE offer_id = ?`,
    )
    .run('b'.repeat(40), context.offer.id);
  markTerminal(lifecycle, jobId, 'done', { deferRelease: true });
  return { buildId, sha };
}

export async function stageCheckedFixture(context: Awaited<ReturnType<typeof takenOffer>>, jobId: string) {
  const controls = [
    {
      id: 'world.gravity',
      label: 'Gravity',
      scope: 'global',
      path: '/globals/world.gravity',
      widget: { kind: 'slider', min: 0, max: 10 },
      default: 9.8,
    },
  ];
  const buildManifest = { ...manifest(), controls };
  await writeFile(join(context.artifactPath, 'manifest.json'), JSON.stringify(buildManifest));
  const files = builtFiles();
  await writeFile(join(files, 'manifest.json'), JSON.stringify(buildManifest));
  const archive = execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', files, '.']);
  await stageArtifact(context.deps, jobId, 'a'.repeat(40), archive, 'checked-build');
}
