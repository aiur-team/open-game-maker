import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { createBranch } from '../src/branches/service.js';
import { appendBuildSwitch, appendTransaction, resolveBranch } from '../src/design/store.js';
import { forker, manifest, offeredWorld, viewer } from './forks-offer-fixtures.js';
import { asUser } from './helpers.js';
import { ids } from './release-fixtures.js';

async function copyWorld() {
  const context = await offeredWorld();
  const { deps, forkId } = context;
  const main = () => resolveBranch(deps.sqlite, forkId, 'main');
  const ask = (userId = forker.userId) =>
    context.app.request(`/api/v1/games/${forkId}/offerable`, { headers: asUser(userId) });
  const versions = async () => {
    const response = await ask();
    expect(response.status).toBe(200);
    return ((await response.json()) as { versions: { fromRev: number; blocked: string | null }[] }).versions;
  };
  const newBuild = async () => {
    const { id: branchId, latestBuildId, headRev } = main();
    const before = deps.db.select().from(schema.builds).where(eq(schema.builds.id, latestBuildId!)).get()!;
    const artifactPath = join(deps.config.gamesRoot, forkId, ids.build2);
    await mkdir(join(artifactPath, 'design'), { recursive: true });
    await writeFile(join(artifactPath, 'design', 'design.json'), JSON.stringify(context.doc));
    await writeFile(join(artifactPath, 'manifest.json'), JSON.stringify(manifest()));
    deps.db
      .insert(schema.builds)
      .values({ ...before, id: ids.build2, gitSha: 'e'.repeat(40), artifactPath })
      .run();
    const args = { from: before.id, to: ids.build2 };
    appendBuildSwitch(
      deps.sqlite,
      {
        ...{ gameId: forkId, branchId, baseRev: headRev, leaseToken: 0, actor: forker.userId, kind: 'system' },
        ...{ label: 'Switched to a new build', baseBuildId: ids.build2, patches: [], inverse: [] },
        commands: [{ op: 'invoke', command: 'build.switch', args }],
      },
      ids.build2,
    );
  };
  return { ...context, main, ask, versions, newBuild };
}

it('says that the original can take a copy’s changes, and leaves out a version without any', async () => {
  const world = await copyWorld();
  createBranch(world.deps.sqlite, { gameId: world.forkId, name: 'Night sky', userId: forker.userId });
  expect(await world.versions()).toEqual([{ id: world.main().id, name: 'main', fromRev: 1, blocked: null }]);
});

it('says before sending that a new build stands in the way, and then offers what was changed after it', async () => {
  const world = await copyWorld();
  await world.newBuild();
  expect(await world.versions()).toMatchObject([{ blocked: 'new_build' }]);
  expect((await world.offer({})).status).toBe(409);

  world.gravity(3, 2);
  expect(await world.versions()).toMatchObject([{ fromRev: 3, blocked: null }]);
  const response = await world.offer({ fromRev: 3 });
  expect(response.status).toBe(201);
  const offer = (await response.json()) as { id: string; leftOut: { changes: unknown[] } };
  expect(offer.leftOut.changes).toEqual([{ kind: 'earlier' }]);
  expect((await world.decide(offer.id, 'take')).status).toBe(201);
});

it('says before sending that the original can’t take a change', async () => {
  const world = await copyWorld();
  const { id: branchId, latestBuildId } = world.main();
  appendTransaction(world.deps.sqlite, {
    ...{ gameId: world.forkId, branchId, baseRev: 1, leaseToken: 0, actor: forker.userId, kind: 'system' },
    ...{ label: 'Replace all settings', baseBuildId: latestBuildId!, commands: [], inverse: [] },
    patches: [{ op: 'add', path: ['globals', 'settings'], value: { items: [1, 2] } }],
  });
  expect(await world.versions()).toMatchObject([{ blocked: 'unsupported' }]);
  const response = await world.offer({});
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'offer_merge_unavailable' });
  expect(await world.offersOf(ids.user)).toEqual([]);
});

it('says before sending that the copy has no finished build', async () => {
  const world = await copyWorld();
  world.deps.db.update(schema.builds).set({ status: 'failed' }).where(eq(schema.builds.gameId, world.forkId)).run();
  expect(await world.versions()).toMatchObject([{ blocked: 'no_build' }]);
});

it('answers only the copy’s own maker', async () => {
  const world = await copyWorld();
  for (const userId of [viewer.userId, ids.user]) expect((await world.ask(userId)).status).not.toBe(200);
});
