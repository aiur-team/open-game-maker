import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

const userId = 'u_50000000-0000-4000-8000-000000000001';
const gameId = 'g_50000000-0000-4000-8000-000000000001';
const summary = 'Integrate upstream update 1111111 → 2222222';
const instruction = 'Review the upstream change and obtain fresh rights approval before copying source.';

it('rejects job creation from a stale account before admitting the request', async () => {
  const deps = makeDeps();
  deps.db
    .insert(schema.games)
    .values({
      id: gameId,
      ownerId: userId,
      title: 'Imported game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: '2026-11-01T16:00:00.000Z',
    })
    .run();
  installUsers(deps, [
    { kind: 'user', userId, platformRole: 'none', capability: 'creator', email: 'creator@example.test' },
  ]);
  const { app } = await makeApp(deps);
  const create = (expectedUserId: string) =>
    app.request('/api/v1/jobs', {
      method: 'POST',
      headers: { ...asUser(userId), 'content-type': 'application/json', 'x-ogm-expected-user-id': expectedUserId },
      body: JSON.stringify({
        gameId,
        branchId: 'main',
        kind: 'feature',
        complexity: 1,
        plan: {
          title: 'Integrate update',
          summary,
          scope: { included: [instruction], excluded: [] },
          tickets: [{ key: 'edit', skills: [], dependsOn: [], acceptanceCriteria: [instruction] }],
        },
        start: 'now',
        idempotencyKey: `edit:external-update:${gameId}:${'1'.repeat(40)}:${'2'.repeat(40)}:1`,
      }),
    });
  const stale = await create('u_50000000-0000-4000-8000-000000000002');
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ error: 'account_changed' });
  expect(deps.db.select().from(schema.jobs).all()).toEqual([]);
  expect(deps.db.select().from(schema.buildChatMessages).all()).toEqual([]);
  const accepted = await create(userId);
  expect(accepted.status).toBe(202);
  const repeated = await create(userId);
  expect(repeated.status).toBe(202);
  expect(await repeated.json()).toMatchObject({ jobId: (await accepted.json()).jobId, reused: true });
  const jobs = deps.db.select().from(schema.jobs).all();
  expect(jobs).toHaveLength(1);
  expect(JSON.parse(jobs[0]!.plan)).toMatchObject({
    summary,
    scope: { included: [instruction] },
    tickets: [{ acceptanceCriteria: [instruction] }],
  });
  expect(
    deps.db
      .select()
      .from(schema.buildChatMessages)
      .all()
      .map(({ text }) => text),
  ).toEqual([summary]);
});
