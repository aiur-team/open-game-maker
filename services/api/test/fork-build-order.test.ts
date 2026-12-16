import { join } from 'node:path';
import { openDb, schema } from '@ogm/db';
import { expect, it } from 'vitest';
import { publishStaged, sweepBuilds } from '../src/builds/publish.js';
import { FsBaseDocSource } from '../src/design/base-doc.js';
import { setup as setupDesign } from '../src/design/routes.js';
import { snapshotAt } from '../src/design/snapshot.js';
import { resolveBranch } from '../src/design/store.js';
import { setReleaseRuntime } from '../src/releases/routes.js';
import { landDesign, runningBuild, stageCheckedFixture, takenOffer } from './fork-merge-fixtures.js';
import { ids } from './release-fixtures.js';

it.each(['code first', 'design first'])('preserves the design when the %s result arrives first', async (order) => {
  const context = await takenOffer();
  const { jobId } = runningBuild(context);
  if (order === 'design first') expect((await landDesign(context)).status).toBe(200);
  await stageCheckedFixture(context, jobId);
  if (order === 'code first') {
    expect(await publishStaged(context.deps, jobId)).toBeNull();
    expect(resolveBranch(context.deps.sqlite, ids.game, context.plan.targetBranchId).headRev).toBe(0);
    expect((await landDesign(context)).status).toBe(200);
  }
  expect(await publishStaged(context.deps, jobId)).toMatchObject({ state: 'done' });
  const gate = context.deps.sqlite
    .prepare('SELECT design_state, code_state FROM fork_merge_gates WHERE offer_id = ?')
    .get(context.offer.id);
  expect(gate).toEqual({ design_state: 'succeeded', code_state: 'succeeded' });
  const source = new FsBaseDocSource(context.deps.config.gamesRoot);
  expect(
    (await snapshotAt(context.deps.sqlite, source, context.plan.targetBranchId)).doc.globals['world.gravity'],
  ).toBe(4);
  expect(resolveBranch(context.deps.sqlite, ids.game, ids.main).headRev).toBe(0);
});

it('fails the waiting build if the design merge is abandoned', async () => {
  const context = await takenOffer();
  const { jobId } = runningBuild(context);
  await stageCheckedFixture(context, jobId);
  expect(await publishStaged(context.deps, jobId)).toBeNull();
  expect(
    (await context.app.request(`${context.path}/abandon`, { method: 'POST', headers: context.headers })).status,
  ).toBe(200);
  expect(await publishStaged(context.deps, jobId)).toBeNull();
  expect(context.deps.sqlite.prepare('SELECT state FROM jobs WHERE id = ?').get(jobId)).toEqual({ state: 'failed' });
  expect(resolveBranch(context.deps.sqlite, ids.game, ids.main).headRev).toBe(0);
});

it('resumes a checked build from disk after a restart', async () => {
  const context = await takenOffer();
  const { jobId, at } = runningBuild(context);
  await stageCheckedFixture(context, jobId);
  expect(await publishStaged(context.deps, jobId)).toBeNull();
  expect((await landDesign(context)).status).toBe(200);
  context.deps.db
    .insert(schema.jobProjections)
    .values({
      jobId,
      daemonSlug: 'forkgate-fixture',
      ticket: 'fixture',
      stage: 'final_tests',
      stageText: 'Final tests',
      lifecycle: 'completed',
      updatedAt: at,
    })
    .run();
  const databasePath = join(context.deps.config.gamesRoot, 'pending-restart.sqlite');
  await context.deps.sqlite.backup(databasePath);
  context.deps.sqlite.close();
  const reopened = openDb(databasePath);
  const deps = { ...context.deps, ...reopened };
  setupDesign(deps);
  setReleaseRuntime(deps, context.runtime);
  try {
    await sweepBuilds(deps, 60_000);
    expect(deps.sqlite.prepare('SELECT state FROM jobs WHERE id = ?').get(jobId)).toEqual({ state: 'done' });
    expect(
      deps.sqlite
        .prepare('SELECT design_state, code_state FROM fork_merge_gates WHERE offer_id = ?')
        .get(context.offer.id),
    ).toEqual({ design_state: 'succeeded', code_state: 'succeeded' });
    const source = new FsBaseDocSource(deps.config.gamesRoot);
    expect((await snapshotAt(deps.sqlite, source, context.plan.targetBranchId)).doc.globals['world.gravity']).toBe(4);
  } finally {
    reopened.sqlite.close();
  }
});
