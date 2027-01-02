import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import { createFirstPlayableNotifier } from '../../src/builds/first-playable-notifications.js';
import { listNotifications } from '../../src/notify/store.js';
import { addFurtherOwner } from '../helpers.js';
import { ids, now } from '../release-fixtures.js';
import { world } from './fixtures.js';

const further = {
  kind: 'user',
  userId: 'u_00000000-0000-4000-8000-000000000071',
  platformRole: 'none',
  capability: 'creator',
  email: 'further@example.test',
} as const;

it('notifies the owner once after a planner child produces a tested build, retrying failed delivery', async () => {
  const { deps } = world();
  const owner = 'u_00000000-0000-4000-8000-000000000001';
  deps.sqlite.prepare('UPDATE games SET owner_id = ? WHERE id = ?').run(owner, ids.game);
  deps.sqlite
    .prepare(
      `INSERT INTO jobs
    (id, game_id, branch_id, creator_id, kind, complexity, state, start, slot, plan, reservation,
     hard_cap_micro_usd, created_at, updated_at)
    SELECT ?, game_id, branch_id, creator_id, 'new_game', complexity, 'done', start, slot, plan,
      reservation, hard_cap_micro_usd, created_at, updated_at FROM jobs WHERE id = ?`,
    )
    .run('j_parent', ids.job);
  deps.sqlite.prepare('UPDATE jobs SET idempotency_key = ? WHERE id = ?').run('planner:j_parent:build', ids.job);
  deps.db
    .insert(schema.builds)
    .values({
      id: ids.build,
      gameId: ids.game,
      branchId: ids.main,
      jobId: ids.job,
      gitSha: 'a'.repeat(40),
      sdkVersion: '1',
      saveSchemaVersion: 0,
      achievementCatalogHash: 'b'.repeat(64),
      status: 'building',
      artifact: 'present',
      artifactPath: '/fixture',
      createdAt: now,
    })
    .run();
  const deliver = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
  const notify = createFirstPlayableNotifier(deps, deliver);
  await notify();
  expect(deliver).not.toHaveBeenCalled();
  deps.sqlite.prepare("UPDATE builds SET status = 'tested' WHERE id = ?").run(ids.build);
  await notify();
  expect(deliver).not.toHaveBeenCalled(); // The build has not landed yet.
  deps.sqlite.prepare("UPDATE jobs SET state = 'done' WHERE id = ?").run(ids.job);
  deps.sqlite.prepare('UPDATE jobs SET idempotency_key = ? WHERE id = ?').run('planner:jXparent:build', ids.job);
  await notify();
  expect(deliver).not.toHaveBeenCalled();
  deps.sqlite.prepare('UPDATE jobs SET idempotency_key = ? WHERE id = ?').run('planner:j_parent:build', ids.job);
  await notify();
  expect(deliver).not.toHaveBeenCalled(); // A different planner child is not the playable milestone.
  deps.sqlite
    .prepare("UPDATE jobs SET plan = json_set(plan, '$._firstPlayable', json('true')) WHERE id = ?")
    .run(ids.job);
  await notify();
  expect(deliver).toHaveBeenCalledTimes(1);
  await notify();
  await notify();
  expect(deliver).toHaveBeenCalledTimes(2);
  expect(listNotifications(deps.sqlite, owner, {})).toEqual([
    expect.objectContaining({ title: 'Your game is playable', url: `/play/${ids.game}` }),
  ]);
});

it('tells every owner once (#5063)', async () => {
  const { deps } = world();
  addFurtherOwner(deps, ids.game, further);
  const owner = 'u_00000000-0000-4000-8000-000000000001';
  deps.sqlite.prepare('UPDATE games SET owner_id = ? WHERE id = ?').run(owner, ids.game);
  deps.sqlite
    .prepare(
      `INSERT INTO jobs (id, game_id, branch_id, creator_id, kind, complexity, state, start, slot, plan, reservation,
         hard_cap_micro_usd, created_at, updated_at)
       SELECT 'j_parent', game_id, branch_id, creator_id, 'new_game', complexity, 'done', start, slot, plan, reservation,
         hard_cap_micro_usd, created_at, updated_at FROM jobs WHERE id = ?`,
    )
    .run(ids.job);
  deps.sqlite
    .prepare(
      `UPDATE jobs SET idempotency_key = 'planner:j_parent:build', state = 'done',
         plan = json_set(plan, '$._firstPlayable', json('true')) WHERE id = ?`,
    )
    .run(ids.job);
  const build = { id: ids.build, gameId: ids.game, branchId: ids.main, jobId: ids.job, gitSha: 'a'.repeat(40) };
  const made = { sdkVersion: '1', saveSchemaVersion: 0, achievementCatalogHash: 'b'.repeat(64), createdAt: now };
  deps.db
    .insert(schema.builds)
    .values({ ...build, ...made, status: 'tested', artifact: 'present', artifactPath: '/fixture' })
    .run();
  const deliver = vi.fn().mockResolvedValue(undefined);
  const notify = createFirstPlayableNotifier(deps, deliver);
  await notify();
  await notify();
  expect(deliver.mock.calls.map(([{ userId }]) => userId as string).sort()).toEqual([owner, further.userId]);
});

it("counts the plan's next tested build once the first-playable child failed (#5138)", async () => {
  const { deps } = world();
  const owner = 'u_00000000-0000-4000-8000-000000000001';
  deps.sqlite.prepare('UPDATE games SET owner_id = ? WHERE id = ?').run(owner, ids.game);
  const copy = (id: string, kind: string, state: string) =>
    deps.sqlite
      .prepare(
        `INSERT INTO jobs
    (id, game_id, branch_id, creator_id, kind, complexity, state, start, slot, plan, reservation,
     hard_cap_micro_usd, created_at, updated_at)
    SELECT ?, game_id, branch_id, creator_id, ?, complexity, ?, start, slot, plan,
      reservation, hard_cap_micro_usd, created_at, updated_at FROM jobs WHERE id = ?`,
      )
      .run(id, kind, state, ids.job);
  copy('j_parent', 'new_game', 'done');
  copy('j_first', 'feature', 'running');
  deps.sqlite
    .prepare(
      "UPDATE jobs SET idempotency_key = 'planner:j_parent:first', plan = json_set(plan, '$._firstPlayable', json('true')) WHERE id = 'j_first'",
    )
    .run();
  deps.sqlite
    .prepare("UPDATE jobs SET idempotency_key = 'planner:j_parent:next', state = 'done' WHERE id = ?")
    .run(ids.job);
  deps.db
    .insert(schema.builds)
    .values({
      id: ids.build,
      gameId: ids.game,
      branchId: ids.main,
      jobId: ids.job,
      gitSha: 'a'.repeat(40),
      sdkVersion: '1',
      saveSchemaVersion: 0,
      achievementCatalogHash: 'b'.repeat(64),
      status: 'tested',
      artifact: 'present',
      artifactPath: '/fixture',
      createdAt: now,
    })
    .run();
  const deliver = vi.fn().mockResolvedValue(undefined);
  const notify = createFirstPlayableNotifier(deps, deliver);
  await notify();
  expect(deliver).not.toHaveBeenCalled(); // The first playable is still being made.
  deps.sqlite.prepare("UPDATE jobs SET state = 'failed' WHERE id = 'j_first'").run();
  await notify();
  await notify();
  expect(deliver).toHaveBeenCalledOnce();
  expect(listNotifications(deps.sqlite, owner, {})).toEqual([
    expect.objectContaining({ title: 'Your game is playable', url: `/play/${ids.game}` }),
  ]);
});
