import { schema } from '@ogm/db';
import { eq, like } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { createPublishJob } from '../src/operator/publish.js';
import { releaseCheckActor } from '../src/releases/release-check-store.js';
import { publish as publishAutomatically } from '../src/releases/service.js';
import { addPromotion, writePromotion } from '../src/review-rounds/promotion-store.js';
import { makeApp } from './helpers.js';
import { ids, insertBuild, publish, setup } from './release-fixtures.js';

// The build of an approved edit takes a while, and somebody may release another version meanwhile (#5361).

async function world(overBuild: string) {
  const { deps, source, runtime } = setup();
  const { app } = await makeApp(deps);
  deps.db.update(schema.games).set({ visibility: 'listed' }).run();
  const latest = (id: string) =>
    deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(id, ids.main);
  insertBuild(deps, source, { id: ids.build2 });
  latest(ids.build2);
  expect((await publish(app, ids.build2)).status).toBe(201);

  const mergeSha = 'e'.repeat(40);
  const edit = { gameId: ids.game, ticket: '12', roundId: 'r', sha: 's', createdAt: '', stepAt: '', mergeSha };
  const row = { ...edit, step: 'publishing' as const, overBuild };
  addPromotion(deps.db, row);
  const game = deps.db.select().from(schema.games).get()!;
  const job = createPublishJob(deps, game, mergeSha);
  insertBuild(deps, source);
  deps.db.update(schema.builds).set({ jobId: job, gitSha: mergeSha }).where(eq(schema.builds.id, ids.build)).run();
  latest(ids.build);
  const release = (by: { actor: string; evenHeld?: boolean; requireListed?: boolean }) =>
    publishAutomatically(deps, runtime, { gameId: ids.game, buildId: ids.build, ...by });
  return { deps, row, game, mergeSha, release };
}
const itself = { actor: releaseCheckActor, requireListed: true };

it('does not release the build of an approved edit by itself once another build went live', async () => {
  const { deps, row, release } = await world('b_before');
  await expect(release(itself)).rejects.toMatchObject({ code: 'build_superseded' });
  /* Its check may pass long after the edit went on. */
  writePromotion(deps.db, { ...row, step: 'live' });
  await expect(release(itself)).rejects.toMatchObject({ code: 'build_superseded' });
});

it('releases it when only a save came in between', async () => {
  const { release } = await world(ids.build2);
  expect(await release(itself)).toMatchObject({ buildId: ids.build });
});

it('releases a later version of it once it is live itself', async () => {
  const { deps, release } = await world('b_before');
  const { id } = (await release({ actor: ids.user })) as { id: string };
  expect(deps.db.select().from(schema.games).get()).toMatchObject({ publishedReleaseId: id });
  expect(await release(itself)).toMatchObject({ buildId: ids.build });
});

it.each([
  ['publishes it in the app', { actor: ids.user }],
  ['publishes it in the app while its check runs', { actor: ids.user, requireListed: true }],
  ['ends its hold', { ...itself, evenHeld: true }],
])('lets a person decide who %s', async (_, by) => {
  const { release } = await world('b_before');
  expect(await release(by)).toMatchObject({ buildId: ids.build });
});

it('says nothing about a publish of the same commit that somebody runs by hand', async () => {
  const { deps, row, game, mergeSha } = await world('b_before');
  const notes = () =>
    deps.db.select().from(schema.appMeta).where(like(schema.appMeta.key, 'release-over:%')).all().length;
  expect(notes()).toBe(1);
  writePromotion(deps.db, { ...row, retryAt: '2027-01-01T00:00:00.000Z' });
  createPublishJob(deps, game, mergeSha);
  expect(notes()).toBe(1);
});
